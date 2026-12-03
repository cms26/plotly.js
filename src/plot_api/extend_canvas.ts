import Lib from '../lib';
import { isEmptyZ } from '../traces/heatmapcanvas/calc';
import Registry from '../registry';
import AxesModule from '../plots/cartesian/axes';
import PlotSchema from './plot_schema';
import helpers from './helpers';
import Colorscale from '../components/colorscale';
import colorscaleCalc from '../components/colorscale/calc';
import updateEdges from './canvas_heatmap_edges';
import * as canvasLayer from '../plots/cartesian/canvas_layer';
import {
    getTexture,
    appendRows,
    rebuildTexture,
    recolorTexture,
    textureRange
} from '../plots/cartesian/canvas_layer/draw_heatmap';
import updateCanvas, { getCanvasTrace, isHeatmapTrace, colorRange, updateRanges } from './update_canvas';
import type { GraphDiv } from '../types/core/graph-div.internal';

const Axes: any = AxesModule;
const colorscale: any = Colorscale;

/** The heatmap keys that run along the rows of `z`, besides the row coordinate. */
const HEATMAP_ROW_KEYS = ['text', 'hovertext', 'customdata'];

type MaxPoints = number | number[] | undefined;

interface HeatmapPlan {
    trace: any;
    index: number;
    inserts: Record<string, any[]>;
    max: number;
}

function maxFor(maxPoints: MaxPoints, n: number): number | null {
    if (maxPoints === undefined || maxPoints === null) return 0;
    const v = Array.isArray(maxPoints) ? maxPoints[n] : maxPoints;
    if (v === undefined || v === null) return 0;
    // the fast path keeps the last rows only, as a positive maxPoints does
    return typeof v === 'number' && v > 0 ? Math.floor(v) : null;
}

/**
 * Concatenate and keep the last `max` items, as `Plotly.extendTraces` does.
 * Typed arrays stay typed.
 */
function concatTrim(old: any, insert: any, max: number): any {
    const total = old.length + insert.length;
    const keep = max ? Math.min(max, total) : total;
    const drop = total - keep;

    if (Lib.isTypedArray(old)) {
        const out = new old.constructor(keep);
        let k = 0;
        for (let i = drop; i < old.length; i++) out[k++] = old[i];
        for (let i = Math.max(0, drop - old.length); i < insert.length; i++) out[k++] = insert[i];
        return out;
    }

    const out = old.concat(Array.from(insert));
    return drop ? out.slice(drop) : out;
}

function isDataAttr(fullTrace: any, key: string): boolean {
    const valObject = PlotSchema.getTraceValObject(fullTrace, key.split('.'));
    return !!valObject && (valObject.valType === 'data_array' || valObject.arrayOk === true);
}

/**
 * Check that the rows of a heatmap can be appended on the fast path.
 *
 * @returns the plan, or null if the update needs `Plotly.extendTraces`
 */
function planHeatmap(
    gd: GraphDiv,
    trace: any,
    update: Record<string, any[]>,
    n: number,
    max: number
): HeatmapPlan | null {
    const rowKey = trace.transpose ? 'x' : 'y';
    const colKey = trace.transpose ? 'y' : 'x';
    const input = trace._input;

    if (!update.z || (!isEmptyZ(trace) && Lib.isArray1D(trace.z)) || trace.connectgaps) return null;
    if (trace.xperiod || trace.yperiod) return null;
    if (update[colKey]) return null;
    // a row coordinate array must grow with the rows
    if (Lib.isArrayOrTypedArray(input[rowKey]) !== !!update[rowKey]) return null;

    const inserts: Record<string, any[]> = {};
    const keys = Object.keys(update);
    for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        if (key !== 'z' && key !== rowKey && HEATMAP_ROW_KEYS.indexOf(key) === -1) return null;
        const insert = update[key][n];
        if (!Lib.isArrayOrTypedArray(insert)) return null;
        if (key !== 'z' && key !== rowKey && !Lib.isArrayOrTypedArray(input[key])) return null;
        inserts[key] = insert;
    }

    const rows = inserts.z;
    for (let i = 0; i < rows.length; i++) {
        if (!Lib.isArrayOrTypedArray(rows[i])) return null;
    }
    if (rowKey in inserts && inserts[rowKey].length !== rows.length) return null;

    return { trace, index: trace.index, inserts, max };
}

/**
 * Append the rows of one heatmap: the data, the row edges, the texture rows
 * and, with zauto, the color range.
 *
 * @returns true if the color range changed
 */
function applyHeatmap(gd: GraphDiv, plan: HeatmapPlan): boolean {
    const trace = plan.trace;
    const input = trace._input;
    const cd0 = (gd.calcdata as any)[plan.index][0];
    const xa = Axes.getFromId(gd, trace.xaxis);
    const ya = Axes.getFromId(gd, trace.yaxis);
    const rowKey = trace.transpose ? 'x' : 'y';
    const rowAx = trace.transpose ? xa : ya;

    // An empty waterfall has no column edges for a texture to take rows:
    // take its first rows with a heatmap calc of this trace, and a new texture
    if (isEmptyZ(trace)) {
        for (const key in plan.inserts) {
            const arr = concatTrim(input[key], plan.inserts[key], plan.max);
            input[key] = arr;
            trace[key] = arr;
        }
        const before = colorRange(trace);
        trace._extremes = {};
        const cd = trace._module.calc(gd, trace);
        if (!cd[0].t) cd[0].t = {};
        cd[0].trace = trace;
        (gd.calcdata as any)[plan.index] = cd;
        rebuildTexture(trace, cd[0], xa, ya, plan.max || trace.z.length * 2);
        return colorRange(trace) !== before;
    }

    // the texture must match the data before the rows go in
    const state = getTexture(trace, cd0, xa, ya);

    const oldRows = trace.z.length;
    const newRows = plan.inserts.z;
    for (const key in plan.inserts) {
        const arr = concatTrim(input[key], plan.inserts[key], plan.max);
        input[key] = arr;
        trace[key] = arr;
    }
    const kept = trace.z.length;
    const drop = oldRows + newRows.length - kept;

    // row edges and autorange extremes
    updateEdges(trace, cd0, rowKey, kept, rowAx);
    cd0._canvasZStale = true;

    // the texture: new rows only, unless it must grow or the data changed shape
    const oldCapacity = state.capacity;
    const appended = newRows.length < kept && appendRows(state, newRows, drop);
    if (!appended) {
        // grow by half at least, so that a maxPoints that rises a little on
        // each call, as with a time window, does not rebuild on each call
        const grown = kept > oldCapacity ? Math.ceil(oldCapacity * 1.5) : 0;
        rebuildTexture(trace, cd0, xa, ya, Math.max(plan.max || kept * 2, grown));
    }
    const tex = trace._canvasHeatmap;

    // zauto follows the rows on screen, from the per-row ranges
    const opts = colorscale.extractOpts(trace);
    if (opts.auto === false) return false;
    const range = textureRange(tex);
    if (!isFinite(range[0]) || !isFinite(range[1])) return false;

    const before = colorRange(trace);
    colorscaleCalc(gd, trace, { vals: [range], cLetter: 'z' });
    if (colorRange(trace) === before) return false;

    recolorTexture(trace, tex);
    return true;
}

/**
 * Append data to canvas traces and repaint the canvas. For a
 * `heatmapcanvas`, this colors the new `z` rows only, so a waterfall or
 * spectrogram frame costs one row, not the whole matrix. For a
 * `scattercanvas`, this appends points and recalculates that trace only.
 *
 * The arguments follow `Plotly.extendTraces`. If the update holds anything
 * the fast path cannot apply, the call hands it to `Plotly.extendTraces`.
 *
 * @param gd - the graph div, or its id
 * @param update - the arrays to append per attribute, one per trace, for
 *   example `{z: [[newRow]], y: [[newTime]]}`
 * @param indices - the trace indices
 * @param maxPoints - keep at most this many points or rows per trace
 * @returns a promise that resolves to the graph div
 */
export default function extendCanvas(
    gdOrId: GraphDiv | string,
    update: Record<string, any[]>,
    indices: number | number[],
    maxPoints?: MaxPoints
): Promise<GraphDiv> {
    const gd: GraphDiv = Lib.getGraphDiv(gdOrId);
    const fallback = (): Promise<GraphDiv> => (Registry as any).call('extendTraces', gd, update, indices, maxPoints);

    if (!gd._fullLayout || !gd._fullData || !gd.calcdata || !canvasLayer.hasCanvas(gd)) return fallback();
    if (gd._transitioning || gd._dragging) return fallback();
    if (!Lib.isPlainObject(update) || indices === undefined || indices === null) return fallback();

    const nTraces = (gd.data || []).length;
    const list = (Array.isArray(indices) ? indices : [indices]).map((i) => (i < 0 ? nTraces + i : i));
    const keys = Object.keys(update);
    if (!keys.length) return fallback();
    for (let k = 0; k < keys.length; k++) {
        if (!Array.isArray(update[keys[k]]) || update[keys[k]].length !== list.length) return fallback();
    }

    const heatmaps: HeatmapPlan[] = [];
    const scatterUpdate: Record<string, any[]> = {};
    const scatterIndices: number[] = [];

    for (let n = 0; n < list.length; n++) {
        const trace = getCanvasTrace(gd, list[n]);
        const max = maxFor(maxPoints, n);
        if (!trace || max === null) return fallback();

        if (isHeatmapTrace(trace)) {
            const plan = planHeatmap(gd, trace, update, n, max);
            if (!plan) return fallback();
            heatmaps.push(plan);
            continue;
        }

        for (let k = 0; k < keys.length; k++) {
            const key = keys[k];
            const old = Lib.nestedProperty(trace._input, key).get();
            const insert = update[key][n];
            if (!isDataAttr(trace, key)) return fallback();
            if (!Lib.isArrayOrTypedArray(old) || !Lib.isArrayOrTypedArray(insert)) return fallback();
            (scatterUpdate[key] = scatterUpdate[key] || []).push(concatTrim(old, insert, max));
        }
        scatterIndices.push(list[n]);
    }

    helpers.clearPromiseQueue(gd);

    let colorsChanged = false;
    for (let i = 0; i < heatmaps.length; i++) {
        if (applyHeatmap(gd, heatmaps[i])) colorsChanged = true;
    }
    if (colorsChanged) Registry.getComponentMethod('colorbar', 'draw')(gd);

    // scatter traces take the updateCanvas path, which also autoranges and repaints
    if (scatterIndices.length) return updateCanvas(gd, scatterUpdate, {}, scatterIndices);

    updateRanges(gd);
    canvasLayer.repaintOrDefer(gd);
    return Promise.resolve(gd);
}
