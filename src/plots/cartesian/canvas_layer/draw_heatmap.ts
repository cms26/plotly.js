import Lib from '../../../lib';
import Color from '../../../components/color';
import Colorscale from '../../../components/colorscale';
import { LINE_SPACING } from '../../../constants/alignment';
import clean2dArray from '../../../traces/heatmap/clean_2d_array';
import heatmapPlot from '../../../traces/heatmap/plot';
import type { GraphDiv } from '../../../types/core/graph-div.internal';
import * as text from './text';

/** The number of colors in the lookup table between zmin and zmax. */
const LUT_SIZE = 2048;

/** Gaps and edges closer than this, in px, count as uniform. */
const UNIFORM_TOLERANCE = 0.25;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

const colorscale: any = Colorscale;
const computeLabels: (gd: GraphDiv, trace: any, cd0: any, xa: any, ya: any) => any = (heatmapPlot as any).computeLabels;

type Canvas2D = HTMLCanvasElement;

/**
 * The colored texture of one heatmap trace: one texel per z cell. The rows
 * form a ring buffer, so appending rows writes the new rows only.
 */
export interface HeatmapTexture {
    /** The calcdata item the texture matches. */
    cd0: any;
    canvas: Canvas2D;
    ctx: CanvasRenderingContext2D;
    /** The texels per row. */
    width: number;
    /** The rows that the canvas can hold. */
    capacity: number;
    /** The texture row of logical row 0. */
    start: number;
    /** The logical rows in use. */
    rows: number;
    /**
     * True if the rows are the rows of the user `z`, in their order. Only then
     * can rows be appended. Otherwise the rows are the rows of `cd0.z`.
     */
    userRows: boolean;
    /** True if the user rows go along x (`transpose: true`). */
    transposed: boolean;
    lutKey: string;
    lut: Uint32Array;
    zmin: number;
    zmax: number;
    /**
     * The z value of each texel, NaN for empty cells, in texture row order.
     * Recoloring reads it, so it skips the per-cell number cleaning.
     */
    values: Float32Array;
    /** The min and max z of each logical row, kept for zauto with user rows. */
    rowMin: number[];
    rowMax: number[];
    /** A scratch canvas for heatmaps with non-uniform cells along both axes. */
    scratch?: Canvas2D;
    /**
     * Column mip levels for textures wider than the screen. Level k holds
     * 2^(k+1) columns per texel, each the max of the two below it, so
     * peaks survive. Rows match the texture rows.
     */
    mips?: MipLevel[];
}

/** One column mip level of a heatmap texture. */
interface MipLevel {
    /** The texture columns per texel. */
    factor: number;
    width: number;
    canvas: Canvas2D;
    ctx: CanvasRenderingContext2D;
    values: Float32Array;
    /** Texture rows whose values changed since the last paint of the level. */
    dirty: Uint8Array;
    dirtyCount: number;
    /** Every row needs a paint, as after a color change. */
    allDirty: boolean;
}

/** The narrowest mip level. Below it, a screen has more pixels than columns anyway. */
const MIP_LAST_WIDTH = 16;

function pack(r: number, g: number, b: number, a: number): number {
    return LITTLE_ENDIAN ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

function lutKeyOf(trace: any): string {
    const opts = colorscale.extractOpts(trace);
    return [opts.min, opts.max, opts.reversescale, JSON.stringify(opts.colorscale)].join('|');
}

/**
 * Build the color lookup table of a trace: LUT_SIZE packed RGBA colors,
 * evenly spaced between zmin and zmax.
 */
function makeLut(trace: any): { lut: Uint32Array; zmin: number; zmax: number } {
    const opts = colorscale.extractOpts(trace);
    const zmin: number = opts.min;
    const zmax: number = opts.max;
    const sclFunc = colorscale.makeColorScaleFuncFromTrace(trace, { noNumericCheck: true, returnArray: true });
    const lut = new Uint32Array(LUT_SIZE);
    for (let i = 0; i < LUT_SIZE; i++) {
        const c = sclFunc(zmin + ((zmax - zmin) * i) / (LUT_SIZE - 1));
        lut[i] = pack(Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), Math.round(c[3] * 255));
    }
    return { lut, zmin, zmax };
}

/**
 * Color stored values into packed pixels. NaN values stay transparent. Kept
 * as a small monomorphic loop, because it runs over every cell.
 */
function colorValues(values: Float32Array, pixels: Uint32Array, lut: Uint32Array, zmin: number, zmax: number): void {
    const scale = (LUT_SIZE - 1) / (zmax - zmin || 1);
    // f = (v - zmin) * scale + 0.5, so truncating f rounds to the nearest color
    const offset = 0.5 - zmin * scale;
    const last = LUT_SIZE - 1;
    const n = Math.min(values.length, pixels.length);
    for (let i = 0; i < n; i++) {
        const f = values[i] * scale + offset;
        // NaN fails both tests and leaves the pixel transparent
        if (f < last) {
            if (f > 0) pixels[i] = lut[f | 0];
            else if (f <= 0) pixels[i] = lut[0];
        } else if (f >= last) {
            pixels[i] = lut[last];
        }
    }
}

function toNumber(v: unknown): number {
    if (typeof v === 'number') return v;
    const n = Lib.cleanNumber(v);
    return typeof n === 'number' ? n : NaN;
}

/**
 * Tell if the texture can hold the user z rows in their order. Rows that
 * plotly reorders, interpolates or converts stay in calcdata order.
 */
function canUseUserRows(trace: any, xa: any, ya: any): boolean {
    if (Lib.isArray1D(trace.z) || trace.connectgaps) return false;
    if (xa.rangebreaks || ya.rangebreaks) return false;
    const reordered = (ax: any) => ax.type === 'category' || ax.type === 'multicategory';
    return !reordered(xa) && !reordered(ya);
}

/**
 * Color rows into the texture. Writes `count` source rows, starting at
 * source row `from`, to logical rows that start at `logicalStart`.
 */
function writeRows(state: HeatmapTexture, source: any[], from: number, count: number, logicalStart: number): void {
    if (count <= 0 || state.width <= 0) return;

    const width = state.width;
    const values = state.values;
    const lut = state.lut;
    const scale = (LUT_SIZE - 1) / (state.zmax - state.zmin || 1);
    // f = (v - zmin) * scale + 0.5, so truncating f rounds to the nearest color
    const offset0 = 0.5 - state.zmin * scale;
    const last = LUT_SIZE - 1;

    let done = 0;
    while (done < count) {
        const texRow = (state.start + logicalStart + done) % state.capacity;
        const chunk = Math.min(count - done, state.capacity - texRow);
        const image = state.ctx.createImageData(width, chunk);
        const pixels = new Uint32Array(image.data.buffer);

        for (let r = 0; r < chunk; r++) {
            const row = source[from + done + r];
            const offset = r * width;
            const valueOffset = (texRow + r) * width;
            values.fill(NaN, valueOffset, valueOffset + width);
            if (!row) continue;
            const len = Math.min(row.length, width);
            for (let c = 0; c < len; c++) {
                const v = toNumber(row[c]);
                if (v !== v) continue; // NaN: an empty cell stays transparent
                values[valueOffset + c] = v;
                const f = v * scale + offset0;
                pixels[offset + c] = lut[f <= 0 ? 0 : f < last ? f | 0 : last];
            }
        }

        state.ctx.putImageData(image, 0, texRow);
        updateMipRows(state, texRow, chunk);
        done += chunk;
    }
}

function rowRange(row: any): [number, number] {
    let min = Infinity;
    let max = -Infinity;
    if (row) {
        for (let c = 0; c < row.length; c++) {
            const v = toNumber(row[c]);
            if (v < min) min = v;
            if (v > max) max = v;
        }
    }
    return [min, max];
}

function makeCanvas(width: number, height: number): Canvas2D {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    return canvas;
}

function maxOf(a: number, b: number): number {
    if (a !== a) return b;
    if (b !== b) return a;
    return a > b ? a : b;
}

/**
 * Fill the values of mip rows [row0, row0 + count) of `level` from the
 * level below. The colors of these rows wait for the next paint that uses
 * the level (see paintMipLevel).
 */
function reduceRows(srcValues: Float32Array, srcWidth: number, level: MipLevel, row0: number, count: number): void {
    const w = level.width;
    const out = level.values;
    for (let r = row0; r < row0 + count; r++) {
        const src = r * srcWidth;
        const dst = r * w;
        for (let j = 0; j < w; j++) {
            const a = srcValues[src + 2 * j];
            const b = 2 * j + 1 < srcWidth ? srcValues[src + 2 * j + 1] : NaN;
            out[dst + j] = maxOf(a, b);
        }
        if (!level.allDirty && !level.dirty[r]) {
            level.dirty[r] = 1;
            level.dirtyCount++;
        }
    }
}

/** Color the rows of a mip level that changed since its last paint. */
function paintMipLevel(state: HeatmapTexture, level: MipLevel): void {
    const w = level.width;
    const paintRows = (row0: number, count: number) => {
        const image = level.ctx.createImageData(w, count);
        colorValues(
            level.values.subarray(row0 * w, (row0 + count) * w),
            new Uint32Array(image.data.buffer),
            state.lut,
            state.zmin,
            state.zmax
        );
        level.ctx.putImageData(image, 0, row0);
    };
    if (level.allDirty) {
        paintRows(0, state.capacity);
    } else if (level.dirtyCount) {
        const dirty = level.dirty;
        for (let r = 0; r < state.capacity; r++) {
            if (!dirty[r]) continue;
            let end = r;
            while (end < state.capacity && dirty[end]) dirty[end++] = 0;
            paintRows(r, end - r);
            r = end;
        }
    }
    level.allDirty = false;
    level.dirty.fill(0);
    level.dirtyCount = 0;
}

/**
 * Build the column mip levels of a texture, down to MIP_LAST_WIDTH.
 */
function buildMips(state: HeatmapTexture): void {
    state.mips = [];
    let srcValues = state.values;
    let srcWidth = state.width;
    let factor = 1;
    while (srcWidth > MIP_LAST_WIDTH) {
        const width = Math.ceil(srcWidth / 2);
        factor *= 2;
        const canvas = makeCanvas(width, state.capacity);
        const level: MipLevel = {
            factor,
            width,
            canvas,
            ctx: canvas.getContext('2d') as CanvasRenderingContext2D,
            values: new Float32Array(width * state.capacity),
            dirty: new Uint8Array(state.capacity),
            dirtyCount: 0,
            allDirty: true
        };
        reduceRows(srcValues, srcWidth, level, 0, state.capacity);
        state.mips.push(level);
        srcValues = level.values;
        srcWidth = width;
    }
}

/** Bring the mip rows of texture rows [texRow, texRow + count) up to date. */
function updateMipRows(state: HeatmapTexture, texRow: number, count: number): void {
    if (!state.mips) return;
    let srcValues = state.values;
    let srcWidth = state.width;
    for (const level of state.mips) {
        reduceRows(srcValues, srcWidth, level, texRow, count);
        srcValues = level.values;
        srcWidth = level.width;
    }
}

/** Mark every mip level for a recolor, after a color change. */
function recolorMips(state: HeatmapTexture): void {
    if (!state.mips) return;
    for (const level of state.mips) level.allDirty = true;
}

/**
 * Build the texture again from the trace data, with room for `capacity`
 * rows.
 */
export function rebuildTexture(trace: any, cd0: any, xa: any, ya: any, capacity?: number): HeatmapTexture {
    const userRows = canUseUserRows(trace, xa, ya);
    const source: any[] = userRows ? trace.z : cd0.z;
    const rows = source.length;
    const width = Lib.maxRowLength(source);
    const cap = Math.max(rows, capacity || 0, 1);

    const prev: HeatmapTexture | undefined = trace._canvasHeatmap;
    let canvas: Canvas2D;
    if (prev && prev.canvas.width === Math.max(1, width) && prev.canvas.height === cap) {
        canvas = prev.canvas;
    } else {
        canvas = makeCanvas(width, cap);
    }
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const lutInfo = makeLut(trace);
    const state: HeatmapTexture = {
        cd0,
        canvas,
        ctx,
        width,
        capacity: cap,
        start: 0,
        rows,
        userRows,
        transposed: userRows && !!trace.transpose,
        lutKey: lutKeyOf(trace),
        lut: lutInfo.lut,
        zmin: lutInfo.zmin,
        zmax: lutInfo.zmax,
        values: prev && prev.values.length === cap * width ? prev.values : new Float32Array(cap * Math.max(1, width)),
        rowMin: [],
        rowMax: [],
        scratch: prev && prev.scratch,
        mips: undefined
    };

    state.values.fill(NaN);
    writeRows(state, source, 0, rows, 0);

    if (userRows) {
        for (let i = 0; i < rows; i++) {
            const r = rowRange(source[i]);
            state.rowMin.push(r[0]);
            state.rowMax.push(r[1]);
        }
    }

    trace._canvasHeatmap = state;
    return state;
}

/**
 * Get the texture of a trace, building it again if the data or colors
 * changed since the last paint.
 */
export function getTexture(trace: any, cd0: any, xa: any, ya: any): HeatmapTexture {
    const state: HeatmapTexture | undefined = trace._canvasHeatmap;
    if (state && state.cd0 === cd0 && state.lutKey === lutKeyOf(trace)) return state;
    return rebuildTexture(trace, cd0, xa, ya);
}

/**
 * Recolor every row of a texture, after a change of zmin, zmax or the
 * colorscale. Reads the stored values, so it does not clean the z data
 * again, and writes the whole texture in one putImageData.
 */
export function recolorTexture(trace: any, state: HeatmapTexture): void {
    const lutInfo = makeLut(trace);
    state.lut = lutInfo.lut;
    state.zmin = lutInfo.zmin;
    state.zmax = lutInfo.zmax;
    state.lutKey = lutKeyOf(trace);
    if (!state.width) return;

    const image = state.ctx.createImageData(state.width, state.capacity);
    const pixels = new Uint32Array(image.data.buffer);
    colorValues(state.values, pixels, state.lut, state.zmin, state.zmax);
    state.ctx.putImageData(image, 0, 0);
    recolorMips(state);
}

/**
 * Append user rows to the texture and drop rows from the front.
 *
 * @returns false if the texture must be built again instead
 */
export function appendRows(state: HeatmapTexture, newRows: any[], drop: number): boolean {
    if (!state.userRows) return false;
    for (let i = 0; i < newRows.length; i++) {
        if (newRows[i] && newRows[i].length > state.width) return false;
    }
    if (drop > state.rows) return false;

    state.start = (state.start + drop) % state.capacity;
    state.rows -= drop;
    state.rowMin.splice(0, drop);
    state.rowMax.splice(0, drop);

    if (state.rows + newRows.length > state.capacity) return false;

    // clear the rows that the ring reuses, so short rows stay transparent
    for (let i = 0; i < newRows.length; i++) {
        const texRow = (state.start + state.rows + i) % state.capacity;
        state.ctx.clearRect(0, texRow, state.width, 1);
    }
    writeRows(state, newRows, 0, newRows.length, state.rows);
    state.rows += newRows.length;

    for (let i = 0; i < newRows.length; i++) {
        const r = rowRange(newRows[i]);
        state.rowMin.push(r[0]);
        state.rowMax.push(r[1]);
    }
    return true;
}

/**
 * Get the z range of the rows in the texture, for zauto.
 */
export function textureRange(state: HeatmapTexture): [number, number] {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < state.rows; i++) {
        if (state.rowMin[i] < min) min = state.rowMin[i];
        if (state.rowMax[i] > max) max = state.rowMax[i];
    }
    return [min, max];
}

/**
 * Bring `cd0.z`, `cd0.text` and `cd0.hovertext` up to date after appended
 * rows. Hover and cell labels call it. Appends leave `cd0.z` stale, so a
 * frame does not pay for data that nobody reads.
 */
export function refreshCalcdata(cd0: any, xa: any, ya: any): void {
    if (!cd0 || !cd0._canvasZStale) return;
    const trace = cd0.trace;
    cd0.z = clean2dArray(trace.z, trace, xa, ya);
    cd0.text = trace._text || trace.text;
    cd0.hovertext = trace._hovertext || trace.hovertext;
    cd0._canvasZStale = false;
}

/**
 * Make a read-only stand-in for `cd0.z` that reads the user z rows. Hover
 * reads one cell, so it does not need `cd0.z` rebuilt after each append.
 * Rows are along y, as in `cd0.z`, also for transposed traces.
 *
 * @param trace - the full trace
 * @param state - the texture of the trace, with user rows
 * @returns an object that answers `z.length`, `z[ny].length` and `z[ny][nx]`
 */
export function makeZView(trace: any, state: HeatmapTexture): any {
    const userZ: any[] = trace.z;
    const transposed = state.transposed;
    const yRows = transposed ? state.width : userZ.length;
    const xCols = transposed ? userZ.length : state.width;

    const cell = (ny: number, nx: number): number | undefined => {
        const r = transposed ? nx : ny;
        const c = transposed ? ny : nx;
        const row = userZ[r];
        if (!row || c < 0 || c >= row.length) return undefined;
        const v = toNumber(row[c]);
        return v === v ? v : undefined;
    };

    const index = (p: string | symbol): number => (typeof p === 'string' && /^\d+$/.test(p) ? +p : -1);

    return new Proxy([] as any[], {
        get(target, p) {
            if (p === 'length') return yRows;
            const ny = index(p);
            if (ny < 0) return (target as any)[p];
            if (ny >= yRows) return undefined;
            return new Proxy([] as any[], {
                get(rowTarget, q) {
                    if (q === 'length') return xCols;
                    const nx = index(q);
                    return nx < 0 ? (rowTarget as any)[q] : cell(ny, nx);
                }
            });
        }
    });
}

function isUniform(px: number[]): boolean {
    const n = px.length - 1;
    if (n < 1) return true;
    const step = (px[n] - px[0]) / n;
    for (let i = 0; i < n; i++) {
        if (Math.abs(px[i + 1] - px[i] - step) > UNIFORM_TOLERANCE) return false;
    }
    return true;
}

function toPixels(ax: any, edges: number[], count: number): number[] {
    const out = new Array(count + 1);
    for (let i = 0; i <= count; i++) out[i] = ax._offset + ax.c2p(edges[i]);
    return out;
}

/** The texture rows of logical rows [i0, i1), as at most two segments. */
function segments(state: HeatmapTexture, i0: number, i1: number): { tex: number; logical: number; len: number }[] {
    const out = [];
    let logical = i0;
    while (logical < i1) {
        const tex = (state.start + logical) % state.capacity;
        const len = Math.min(i1 - logical, state.capacity - tex);
        out.push({ tex, logical, len });
        logical += len;
    }
    return out;
}

/** The index range [i0, i1) of the cells that overlap [lo, hi] in px. */
function visibleRange(px: number[], lo: number, hi: number): [number, number] {
    const n = px.length - 1;
    const step = (px[n] - px[0]) / n;
    if (!step) return [0, n];
    let a = (lo - px[0]) / step;
    let b = (hi - px[0]) / step;
    if (a > b) [a, b] = [b, a];
    return [Math.max(0, Math.floor(a) - 1), Math.min(n, Math.ceil(b) + 1)];
}

function drawLabels(ctx: CanvasRenderingContext2D, gd: GraphDiv, trace: any, cd0: any, xa: any, ya: any): void {
    if (!trace.texttemplate) return;
    refreshCalcdata(cd0, xa, ya);

    const labels = computeLabels(gd, trace, cd0, xa, ya);
    if (!labels) return;

    const font = trace.textfont;
    const fontSize = labels.fontSize;
    const sclFunc = colorscale.makeColorScaleFuncFromTrace(trace, { noNumericCheck: true, returnArray: true });
    const plotBg = (gd._fullLayout as any).plot_bgcolor;
    const blockFont = {
        family: font.family,
        size: fontSize,
        weight: font.weight,
        style: font.style,
        variant: font.variant
    };

    for (let k = 0; k < labels.textData.length; k++) {
        const d = labels.textData[k];
        let color = font.color;
        if (!color || color === 'auto') {
            color = Color.contrast(d.z === undefined ? plotBg : 'rgba(' + sclFunc(d.z).map(Math.round).join() + ')');
        }
        const block = text.measure(d.t, blockFont);
        // the SVG label puts its first baseline here, centered on the cell
        const y = d.y - fontSize * ((d.l * LINE_SPACING) / 2 - 1);
        text.fillBlock(ctx, block, xa._offset + d.x, ya._offset + y, 'center', color);
    }
}

/**
 * Draw rows with uneven edges as few runs as possible. A run is a set of
 * consecutive texture rows whose edges are all within `tol` of a straight
 * line, so one scaled drawImage draws them all. Rows that come from a time
 * axis with jitter, or from a change of row rate, make long runs.
 *
 * @param rowPx - the row edges in CSS pixels, rowCount + 1 of them
 * @param start - the texture row of logical row 0
 * @param capacity - the texture rows: a run stops where the ring wraps
 * @param tol - the largest edge error, in CSS pixels
 * @param rowLo - the first visible pixel along the rows
 * @param rowHi - the last visible pixel along the rows
 * @param snap - snaps an edge to a device pixel
 * @param draw - draws texture rows from texRow, n of them, between
 *   pixels a and b. flip is true if the rows go towards lower pixels.
 */
export function drawRowRuns(
    rowPx: ArrayLike<number>,
    rowCount: number,
    start: number,
    capacity: number,
    tol: number,
    rowLo: number,
    rowHi: number,
    snap: (v: number) => number,
    draw: (texRow: number, n: number, a: number, b: number, flip: boolean) => void
): void {
    let i = 0;
    while (i < rowCount) {
        if (Math.max(rowPx[i], rowPx[i + 1]) < rowLo || Math.min(rowPx[i], rowPx[i + 1]) > rowHi) {
            i++;
            continue;
        }
        // the slopes that keep each inner edge within tol of the line from
        // edge i to the last edge of the run
        const p0 = rowPx[i];
        let slopeLo = -Infinity;
        let slopeHi = Infinity;
        let j = i + 1;
        while (j < rowCount && (start + j) % capacity !== 0) {
            const m = j - i;
            slopeLo = Math.max(slopeLo, (rowPx[j] - tol - p0) / m);
            slopeHi = Math.min(slopeHi, (rowPx[j] + tol - p0) / m);
            const slope = (rowPx[j + 1] - p0) / (m + 1);
            if (slope < slopeLo || slope > slopeHi) break;
            j++;
        }
        const flip = rowPx[j] < rowPx[i];
        const a = snap(Math.min(rowPx[i], rowPx[j]));
        const b = snap(Math.max(rowPx[i], rowPx[j]));
        if (b > a) draw((start + i) % capacity, j - i, a, b, flip);
        i = j;
    }
}

/**
 * Pick the mip level to draw from. With more columns than device pixels,
 * plain scaling skips columns and can drop a one-column peak. Then use the
 * finest level whose texels are at least one device pixel wide.
 *
 * @param state - the texture state
 * @param cw - the column width in CSS pixels
 * @param ratio - device pixels per CSS pixel
 * @returns the level, or null to draw from the full texture
 */
function pickMipLevel(state: HeatmapTexture, cw: number, ratio: number): MipLevel | null {
    // columns per device pixel; at most 1 means no column gets skipped
    const colsPerPixel = 1 / (Math.abs(cw) * ratio);
    if (!(colsPerPixel > 1)) return null;
    if (!state.mips) buildMips(state);
    let level: MipLevel | null = null;
    for (const m of state.mips!) {
        level = m;
        if (m.factor >= colsPerPixel) break;
    }
    if (level) paintMipLevel(state, level);
    return level;
}

/**
 * Paint one heatmap trace from its texture. Uniform cells take one
 * scaled drawImage. Non-uniform cells or gaps take one drawImage per row or
 * per column, and both at once go through a scratch canvas.
 *
 * @param ctx - the 2D context, scaled to CSS pixels
 * @param gd - the graph div
 * @param plotinfo - the subplot of the trace
 * @param cd - the calcdata of the trace
 */
export function drawHeatmap(ctx: CanvasRenderingContext2D, gd: GraphDiv, plotinfo: any, cd: any[]): void {
    const cd0 = cd[0];
    const trace = cd0.trace;
    const xa = plotinfo.xaxis;
    const ya = plotinfo.yaxis;

    const state = getTexture(trace, cd0, xa, ya);
    if (!state.rows || !state.width) return;

    // rows go along y, unless the user rows are transposed
    const rowAx = state.transposed ? xa : ya;
    const colAx = state.transposed ? ya : xa;
    const rowEdges = state.transposed ? cd0.x : cd0.y;
    const colEdges = state.transposed ? cd0.y : cd0.x;
    const rowCount = Math.min(state.rows, rowEdges.length - 1);
    const colCount = Math.min(state.width, colEdges.length - 1);
    if (rowCount < 1 || colCount < 1) return;

    const rowPx = toPixels(rowAx, rowEdges, rowCount);
    const colPx = toPixels(colAx, colEdges, colCount);
    const rowGap = (state.transposed ? trace.xgap : trace.ygap) || 0;
    const colGap = (state.transposed ? trace.ygap : trace.xgap) || 0;
    const rowUniform = !rowGap && isUniform(rowPx);
    const colUniform = !colGap && isUniform(colPx);

    // places texture (u = column, v = row) on the figure
    const place = (cu: number, cv: number, eu: number, ev: number) => {
        if (state.transposed) ctx.transform(0, cu, cv, 0, ev, eu);
        else ctx.transform(cu, 0, 0, cv, eu, ev);
    };

    const rowLo = rowAx._offset;
    const rowHi = rowAx._offset + rowAx._length;
    const colLo = colAx._offset;
    const colHi = colAx._offset + colAx._length;
    const tex = state.canvas;

    ctx.save();
    ctx.beginPath();
    ctx.rect(xa._offset, ya._offset, xa._length, ya._length);
    ctx.clip();
    ctx.globalAlpha = trace.opacity === undefined ? 1 : trace.opacity;
    ctx.imageSmoothingEnabled = !!trace.zsmooth;

    const ratio = (ctx.canvas as any)._plotlyPixelRatio || 1;
    // snaps a cell edge to a device pixel, so that cells drawn one by one
    // tile without anti-aliased seams between them
    const snap = (v: number) => Math.round(v * ratio) / ratio;

    // the last mip texel can reach past the last column: clip it
    const clipToExtent = () => {
        ctx.beginPath();
        const c0 = Math.min(colPx[0], colPx[colCount]);
        const r0 = Math.min(rowPx[0], rowPx[rowCount]);
        const cs = Math.abs(colPx[colCount] - colPx[0]);
        const rs = Math.abs(rowPx[rowCount] - rowPx[0]);
        if (state.transposed) ctx.rect(r0, c0, rs, cs);
        else ctx.rect(c0, r0, cs, rs);
        ctx.clip();
    };

    if (rowUniform && colUniform) {
        const rh = (rowPx[rowCount] - rowPx[0]) / rowCount;
        const cw = (colPx[colCount] - colPx[0]) / colCount;
        const [i0, i1] = visibleRange(rowPx, rowLo, rowHi);
        const [j0, j1] = visibleRange(colPx, colLo, colHi);
        const level = pickMipLevel(state, cw, ratio);

        ctx.save();
        if (level) {
            clipToExtent();
            const f = level.factor;
            const k0 = Math.floor(j0 / f);
            const k1 = Math.min(level.width, Math.ceil(j1 / f));
            place(cw * f, rh, colPx[0], rowPx[0]);
            for (const seg of segments(state, i0, Math.min(i1, rowCount))) {
                ctx.drawImage(level.canvas, k0, seg.tex, k1 - k0, seg.len, k0, seg.logical, k1 - k0, seg.len);
            }
        } else {
            place(cw, rh, colPx[0], rowPx[0]);
            for (const seg of segments(state, i0, Math.min(i1, rowCount))) {
                ctx.drawImage(tex, j0, seg.tex, j1 - j0, seg.len, j0, seg.logical, j1 - j0, seg.len);
            }
        }
        ctx.restore();
    } else if (colUniform) {
        const cw = (colPx[colCount] - colPx[0]) / colCount;
        const level = pickMipLevel(state, cw, ratio);
        const src = level ? level.canvas : tex;
        const f = level ? level.factor : 1;
        const srcWidth = level ? level.width : colCount;
        ctx.save();
        if (level) clipToExtent();
        place(cw * f, 1, colPx[0], 0);
        if (rowGap) {
            for (let i = 0; i < rowCount; i++) {
                const a = snap(Math.min(rowPx[i], rowPx[i + 1]) + Math.floor(rowGap / 2));
                const b = snap(Math.max(rowPx[i], rowPx[i + 1]) - Math.ceil(rowGap / 2));
                const size = b - a;
                if (size <= 0 || a > rowHi || b < rowLo) continue;
                const texRow = (state.start + i) % state.capacity;
                ctx.drawImage(src, 0, texRow, srcWidth, 1, 0, a, srcWidth, size);
            }
        } else {
            drawRowRuns(
                rowPx,
                rowCount,
                state.start,
                state.capacity,
                0.5 / ratio,
                rowLo,
                rowHi,
                snap,
                (texRow, n, a, b, flip) => {
                    if (flip) {
                        ctx.save();
                        ctx.translate(0, a + b);
                        ctx.scale(1, -1);
                    }
                    ctx.drawImage(src, 0, texRow, srcWidth, n, 0, a, srcWidth, b - a);
                    if (flip) ctx.restore();
                }
            );
        }
        ctx.restore();
    } else if (rowUniform) {
        const rh = (rowPx[rowCount] - rowPx[0]) / rowCount;
        ctx.save();
        place(1, rh, 0, rowPx[0]);
        const segs = segments(state, 0, rowCount);
        for (let j = 0; j < colCount; j++) {
            const a = snap(Math.min(colPx[j], colPx[j + 1]) + Math.floor(colGap / 2));
            const b = snap(Math.max(colPx[j], colPx[j + 1]) - Math.ceil(colGap / 2));
            const size = b - a;
            if (size <= 0 || a > colHi || b < colLo) continue;
            for (const seg of segs) {
                ctx.drawImage(tex, j, seg.tex, 1, seg.len, a, seg.logical, size, seg.len);
            }
        }
        ctx.restore();
    } else {
        // pass 1: columns into a scratch canvas with px along u, texels along v
        const uMin = Math.min(colPx[0], colPx[colCount]);
        const span = Math.ceil(Math.abs(colPx[colCount] - colPx[0])) + 1;
        if (!state.scratch) state.scratch = makeCanvas(span, rowCount);
        const scratch = state.scratch;
        if (scratch.width !== span) scratch.width = span;
        if (scratch.height !== rowCount) scratch.height = rowCount;
        const sctx = scratch.getContext('2d') as CanvasRenderingContext2D;
        sctx.clearRect(0, 0, scratch.width, scratch.height);
        sctx.imageSmoothingEnabled = false;
        const segs = segments(state, 0, rowCount);
        for (let j = 0; j < colCount; j++) {
            const a = Math.min(colPx[j], colPx[j + 1]) + Math.floor(colGap / 2) - uMin;
            const size = Math.abs(colPx[j + 1] - colPx[j]) - colGap;
            if (size <= 0) continue;
            for (const seg of segs) {
                sctx.drawImage(tex, j, seg.tex, 1, seg.len, a, seg.logical, size, seg.len);
            }
        }

        // pass 2: rows of the scratch canvas onto the figure
        ctx.save();
        place(1, 1, 0, 0);
        for (let i = 0; i < rowCount; i++) {
            const a = snap(Math.min(rowPx[i], rowPx[i + 1]) + Math.floor(rowGap / 2));
            const b = snap(Math.max(rowPx[i], rowPx[i + 1]) - Math.ceil(rowGap / 2));
            const size = b - a;
            if (size <= 0 || a > rowHi || b < rowLo) continue;
            ctx.drawImage(scratch, 0, i, span, 1, uMin, a, span, size);
        }
        ctx.restore();
    }

    drawLabels(ctx, gd, trace, cd0, xa, ya);
    ctx.restore();
}
