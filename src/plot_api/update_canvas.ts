import Lib from '../lib';
import Registry from '../registry';
import AxesModule from '../plots/cartesian/axes';
import PlotSchema from './plot_schema';
import subroutines from './subroutines';
import helpers from './helpers';
import * as canvasLayer from '../plots/cartesian/canvas_layer';
import handleXYDefaults from '../traces/scatter/xy_defaults';
import handleXYZDefaults from '../traces/heatmap/xyz_defaults';
import Colorscale from '../components/colorscale';
import colorscaleCalc from '../components/colorscale/calc';
import annotationsAutorange from '../components/annotations/calc_autorange';
import updateEdges from './canvas_heatmap_edges';
import { rebuildTexture, recolorTexture, textureRange } from '../plots/cartesian/canvas_layer/draw_heatmap';
import { isEmptyZ } from '../traces/heatmapcanvas/calc';
import { canUseLazy, lazyCalc } from '../traces/scattercanvas/lazy';
import { BADNUM } from '../constants/numerical';
import type { GraphDiv } from '../types/core/graph-div.internal';
import type { CalcData } from '../types/core/data.internal';

const Axes: any = AxesModule;
const colorscale: any = Colorscale;

/** The keys that set the geometry of a trace. They may switch between forms. */
const GEOMETRY_KEYS: Record<string, true> = { x: true, y: true, z: true };

type LayoutArrayKey = 'shapes' | 'annotations';

/** The data arrays that one trace receives. */
interface TracePlan {
    index: number;
    changes: { key: string; value: unknown }[];
    /**
     * True for a heatmap whose new z can go straight into its texture,
     * without heatmap calc.
     */
    heatmapRows?: boolean;
}

/** The heatmap keys that the z fast path takes: z and arrays shaped like z. */
const HEATMAP_ROW_KEYS: Record<string, true> = { z: true, text: true, hovertext: true, customdata: true };

/** The trace keys that only change the colors of a heatmap. */
const COLOR_KEYS: Record<string, true> = {
    zmin: true,
    zmax: true,
    zmid: true,
    zauto: true,
    colorscale: true,
    reversescale: true
};

const LAYOUT_ARRAYS: LayoutArrayKey[] = ['shapes', 'annotations'];

/**
 * Tell if a full trace is a canvas trace that the fast paths can update.
 *
 * @param gd - the graph div
 * @param index - the trace index
 * @returns the full trace, or null if the fast paths cannot update it
 */
export function getCanvasTrace(gd: GraphDiv, index: number): any {
    const fullTrace: any = (gd._fullData || [])[index];
    if (!fullTrace || fullTrace.index !== index || fullTrace.visible !== true) return null;
    if (fullTrace._input !== (gd.data || [])[index]) return null;
    const categories = fullTrace._module && fullTrace._module.categories;
    if (!categories || categories.indexOf('canvas') === -1) return null;
    // a shared color axis needs the color range of every trace on it
    if (fullTrace.coloraxis) return null;
    return fullTrace;
}

/** Tell if a full trace is a canvas heatmap. */
export function isHeatmapTrace(fullTrace: any): boolean {
    return fullTrace._module.categories.indexOf('2dMap') !== -1;
}

function isDataAttr(fullTrace: any, key: string): boolean {
    const valObject = PlotSchema.getTraceValObject(fullTrace, key.split('.'));
    return !!valObject && (valObject.valType === 'data_array' || valObject.arrayOk === true);
}

/**
 * Check the update against what the fast path can do, and collect the
 * changes per trace.
 *
 * @returns the list of {index, changes}, or null if the update needs the
 *   full plotly pipeline
 */
function planTraceUpdate(gd: GraphDiv, traceUpdate: Record<string, any>, traces: number[]): TracePlan[] | null {
    const keys = Object.keys(traceUpdate);
    if (!keys.length) return [];

    const plan: TracePlan[] = [];
    for (let n = 0; n < traces.length; n++) {
        const index = traces[n];
        const fullTrace = getCanvasTrace(gd, index);
        if (!fullTrace) return null;

        const changes: TracePlan['changes'] = [];
        for (let k = 0; k < keys.length; k++) {
            const key = keys[k];
            const values = traceUpdate[key];
            if (!Array.isArray(values) || !values.length) return null;
            if (!isDataAttr(fullTrace, key)) return null;

            const value = values[n % values.length];
            if (!Lib.isArrayOrTypedArray(value)) return null;

            // a scalar <-> array switch changes the defaults (colorscales,
            // sizes), so only the full pipeline gets it right
            const previous = Lib.nestedProperty(fullTrace, key).get();
            if (!GEOMETRY_KEYS[key] && !Lib.isArrayOrTypedArray(previous)) return null;

            changes.push({ key, value });
        }
        plan.push({ index, changes, heatmapRows: canReplaceRows(gd, fullTrace, changes) });
    }
    return plan;
}

/**
 * Tell if new heatmap data can go straight into the texture: the trace
 * keeps its user rows in the texture, and the update holds z-shaped
 * arrays only.
 */
function canReplaceRows(gd: GraphDiv, fullTrace: any, changes: TracePlan['changes']): boolean {
    if (!isHeatmapTrace(fullTrace)) return false;
    const state = fullTrace._canvasHeatmap;
    const cd = (gd.calcdata as any)[fullTrace.index];
    if (!state || !state.userRows || !cd || state.cd0 !== cd[0]) return false;
    for (let k = 0; k < changes.length; k++) {
        if (!HEATMAP_ROW_KEYS[changes[k].key]) return false;
        if (changes[k].key === 'z' && Lib.isArray1D(changes[k].value)) return false;
    }
    return true;
}

/**
 * Put new z rows into the texture of a heatmap, without heatmap calc:
 * cell edges, autorange extremes, texture, and zauto from the row ranges.
 */
function replaceRows(gd: GraphDiv, trace: any): void {
    const cd0 = (gd.calcdata as any)[trace.index][0];
    const xa = Axes.getFromId(gd, trace.xaxis);
    const ya = Axes.getFromId(gd, trace.yaxis);
    const rows = trace.z.length;
    const width = Lib.maxRowLength(trace.z);

    trace._extremes = {};
    updateEdges(trace, cd0, 'x', trace.transpose ? rows : width, xa);
    updateEdges(trace, cd0, 'y', trace.transpose ? width : rows, ya);
    cd0._canvasZStale = true;

    const capacity = Math.max(rows, trace._canvasHeatmap.capacity);
    const state = rebuildTexture(trace, cd0, xa, ya, capacity);

    if (colorscale.extractOpts(trace).auto === false) return;
    const range = textureRange(state);
    if (!isFinite(range[0]) || !isFinite(range[1])) return;
    const before = colorRange(trace);
    colorscaleCalc(gd, trace, { vals: [range], cLetter: 'z' });
    if (colorRange(trace) !== before) recolorTexture(trace, state);
}

/** The value of a restyle-style update for the n-th trace. */
function pick(value: any, key: string, n: number): any {
    if (!Array.isArray(value)) return value;
    // one colorscale as [[0, color], [1, color]] applies to every trace
    if (key === 'colorscale' && Array.isArray(value[0]) && !Array.isArray(value[0][0])) return value;
    return value[n % value.length];
}

/**
 * Change the color range or colorscale of canvas heatmaps: recolor their
 * textures from the stored values, redraw the colorbars, and repaint.
 *
 * @returns false if a trace needs the full pipeline instead
 */
function updateColors(gd: GraphDiv, traceUpdate: Record<string, any>, indices: number[]): boolean {
    const keys = Object.keys(traceUpdate);
    const calcdata: any[] = gd.calcdata || [];
    const traces: any[] = [];

    for (let n = 0; n < indices.length; n++) {
        const trace = getCanvasTrace(gd, indices[n]);
        if (!trace || !isHeatmapTrace(trace)) return false;
        const state = trace._canvasHeatmap;
        if (!state || !calcdata[trace.index] || state.cd0 !== calcdata[trace.index][0]) return false;
        // zauto needs the data range, which only the user rows keep
        const auto = 'zauto' in traceUpdate ? pick(traceUpdate.zauto, 'zauto', n) : trace.zauto;
        if (auto !== false && !('zmin' in traceUpdate && 'zmax' in traceUpdate) && !state.userRows) return false;
        traces.push(trace);
    }

    for (let n = 0; n < traces.length; n++) {
        const trace = traces[n];
        const traceIn = trace._input;
        const state = trace._canvasHeatmap;

        for (let k = 0; k < keys.length; k++) {
            const key = keys[k];
            const value = pick(traceUpdate[key], key, n);
            traceIn[key] = value;
            if (key === 'colorscale') {
                const out: any = {};
                Lib.coerce(traceIn, out, trace._module.attributes, 'colorscale');
                trace.colorscale = out.colorscale;
            } else {
                trace[key] = value;
            }
        }

        // the edits that restyle implies
        if (('zmin' in traceUpdate || 'zmax' in traceUpdate) && !('zauto' in traceUpdate)) {
            traceIn.zauto = trace.zauto = false;
        }
        if ('colorscale' in traceUpdate) traceIn.autocolorscale = trace.autocolorscale = false;

        const range = state.userRows ? textureRange(state) : [state.zmin, state.zmax];
        colorscaleCalc(gd, trace, { vals: [range], cLetter: 'z' });
        recolorTexture(trace, state);
    }
    return true;
}

function planLayoutUpdate(layoutUpdate: Record<string, any>): LayoutArrayKey[] | null {
    const keys = Object.keys(layoutUpdate) as LayoutArrayKey[];
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (LAYOUT_ARRAYS.indexOf(key) === -1) return null;

        const items = layoutUpdate[key];
        if (!Array.isArray(items)) return null;

        // shapes in the legend need a legend redraw
        if (key === 'shapes') {
            for (let j = 0; j < items.length; j++) {
                if (items[j] && items[j].showlegend) return null;
            }
        }
    }
    return keys;
}

function applyTraceUpdate(gd: GraphDiv, plan: TracePlan[]): boolean {
    const fullLayout = gd._fullLayout;
    const data: any[] = gd.data || [];
    const fullData: any[] = gd._fullData || [];

    for (let n = 0; n < plan.length; n++) {
        const index = plan[n].index;
        const changes = plan[n].changes;
        const traceIn = data[index];
        const fullTrace = fullData[index];
        let touchesXY = false;

        for (let k = 0; k < changes.length; k++) {
            const { key, value } = changes[k];
            Lib.nestedProperty(traceIn, key).set(value);
            Lib.nestedProperty(fullTrace, key).set(value);
            if (GEOMETRY_KEYS[key]) touchesXY = true;
        }

        if (touchesXY) {
            const attributes = fullTrace._module.attributes;
            const coerce = (attr: string, dflt?: unknown) => Lib.coerce(traceIn, fullTrace, attributes, attr, dflt);
            if (isHeatmapTrace(fullTrace)) {
                // an empty z is valid: the trace stays visible with no cells,
                // as its defaults keep it (see heatmapcanvas/defaults.ts)
                if (!handleXYZDefaults(traceIn, fullTrace, coerce, fullLayout) && !isEmptyZ(fullTrace)) return false;
            } else {
                // empty arrays are valid: the trace stays visible with no points,
                // as its defaults keep it (see scattercanvas/defaults.ts)
                const len = handleXYDefaults(traceIn, fullTrace, fullLayout, coerce);
                if (!len && fullTrace._length !== 0) return false;
            }
        }
    }
    return true;
}

function applyLayoutUpdate(gd: GraphDiv, layoutKeys: LayoutArrayKey[], layoutUpdate: Record<string, any>): void {
    const fullLayout: any = gd._fullLayout;
    const layout: any = gd.layout;
    const axList: any[] = Axes.list(gd);

    for (let i = 0; i < layoutKeys.length; i++) {
        const key = layoutKeys[i];
        const prevIn: any[] = Array.isArray(layout[key]) ? layout[key] : [];
        const prevOut: any[] = Array.isArray(fullLayout[key]) ? fullLayout[key] : [];
        layout[key] = layoutUpdate[key];

        // the axes of each old item, so that a reused item can join them again
        const stash = key === 'shapes' ? '_shapeIndices' : '_annIndices';
        const oldIndices: number[][] = new Array(axList.length);
        for (let j = 0; j < axList.length; j++) {
            oldIndices[j] = axList[j][stash] || [];
            axList[j][stash] = [];
        }

        // An item equal to an old item keeps the old full item: its defaults
        // are the same. Try the old item at the same index first, then any
        // old item with the same content, so that items that shift in the
        // array are kept too. Their autorange and drawing still run.
        const used = new Set<number>();
        let byContent: Map<string, number[]> | null = null;
        const contentKey = (item: any) => {
            try {
                return JSON.stringify(item);
            } catch (e) {
                return undefined;
            }
        };
        const isOld = (j: number) => {
            const old = prevOut[j];
            return old && old._index === j && old._input === prevIn[j];
        };
        fullLayout._reuseItem = (name: string, index: number, itemIn: any) => {
            if (name !== key || !Lib.isPlainObject(itemIn) || !prevIn.length) return;
            let from = -1;
            if (index < prevIn.length && !used.has(index) && isOld(index) && sameInput(itemIn, prevIn[index])) {
                from = index;
            } else {
                if (!byContent) {
                    byContent = new Map();
                    for (let j = 0; j < prevIn.length; j++) {
                        if (!isOld(j)) continue;
                        const k = contentKey(prevIn[j]);
                        if (k === undefined) continue;
                        const list = byContent.get(k);
                        if (list) list.push(j);
                        else byContent.set(k, [j]);
                    }
                }
                const k = contentKey(itemIn);
                const list = k === undefined ? undefined : byContent.get(k);
                if (list) {
                    for (const j of list) {
                        if (!used.has(j) && sameInput(itemIn, prevIn[j])) {
                            from = j;
                            break;
                        }
                    }
                }
            }
            if (from === -1) return;
            used.add(from);
            const old = prevOut[from];
            old._index = index;
            old._input = itemIn;
            for (let j = 0; j < axList.length; j++) {
                if (oldIndices[j].indexOf(from) !== -1) axList[j][stash].push(index);
            }
            return old;
        };
        try {
            Registry.getComponentMethod(key, 'supplyLayoutDefaults')(layout, fullLayout, gd._fullData);
        } finally {
            delete fullLayout._reuseItem;
        }
    }
}

/**
 * Tell if two input items are equal: the same keys with the same values,
 * compared deeply.
 */
function sameInput(a: any, b: any): boolean {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
        return a !== a && b !== b; // two NaN values
    }
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!sameInput(a[i], b[i])) return false;
        return true;
    }
    if (!Lib.isPlainObject(a) || !Lib.isPlainObject(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const k of keys) {
        if (!Object.prototype.hasOwnProperty.call(b, k) || !sameInput(a[k], b[k])) return false;
    }
    return true;
}

/** The color range of a trace, to tell when its colorbar must redraw. */
export function colorRange(fullTrace: any): string {
    if (!isHeatmapTrace(fullTrace)) return '';
    const opts = colorscale.extractOpts(fullTrace);
    return opts.min + '|' + opts.max;
}

/**
 * Recalculate the traces of the plan.
 *
 * @returns true if a color range changed, so the colorbars must redraw
 */
function recalcTraces(gd: GraphDiv, plan: TracePlan[]): boolean {
    const calcdata: CalcData[][] = gd.calcdata || [];
    const fullData: any[] = gd._fullData || [];
    const updated: CalcData[][] = [];
    let colorsChanged = false;
    for (let n = 0; n < plan.length; n++) {
        const index = plan[n].index;
        const trace = fullData[index];
        const rangeBefore = colorRange(trace);

        if (plan[n].heatmapRows) {
            replaceRows(gd, trace);
            if (colorRange(trace) !== rangeBefore) colorsChanged = true;
            continue;
        }

        trace._extremes = {};

        // lines-only traces skip the per-point calcdata; hover builds it on demand
        if (canUseLazy(trace)) {
            calcdata[index] = lazyCalc(gd, trace);
            continue;
        }

        let cd: CalcData[] = trace._module.calc(gd, trace);
        if (!Array.isArray(cd) || !cd[0]) cd = [{ x: BADNUM, y: BADNUM }];
        if (!cd[0].t) cd[0].t = {};
        cd[0].trace = trace;
        calcdata[index] = cd;
        updated.push(cd);
        if (colorRange(trace) !== rangeBefore) colorsChanged = true;
    }

    // heatmaps on the z fast path and lazy lines need no error bar or hover calc
    if (!updated.length) return colorsChanged;

    // error bars add to trace._extremes, so give them the updated traces only
    Registry.getComponentMethod('errorbars', 'calc')({ calcdata: updated, _fullLayout: gd._fullLayout });
    Registry.getComponentMethod('fx', 'calc')(gd);
    return colorsChanged;
}

/**
 * Autorange the axes again and redraw the axes whose range changed.
 * Axes with a fixed range keep it, so a zoomed plot stays zoomed.
 */
export function updateRanges(gd: GraphDiv): void {
    // in Plotly.batchCanvas, autorange and the axis redraw run once, at the end
    if (gd._canvasBatch) {
        if (!gd._canvasBatchRanges) gd._canvasBatchRanges = snapshotRanges(gd);
        return;
    }
    applyRanges(gd, snapshotRanges(gd));
}

/**
 * Run the autorange and the axis redraw that a batch deferred.
 *
 * @param gd - the graph div
 */
export function flushRanges(gd: GraphDiv): void {
    const before = gd._canvasBatchRanges;
    if (!before) return;
    gd._canvasBatchRanges = undefined;
    applyRanges(gd, before);
}

function snapshotRanges(gd: GraphDiv): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const ax of Axes.list(gd, '', true) as any[]) out[ax._id] = ax.range.slice();
    return out;
}

function applyRanges(gd: GraphDiv, before: Record<string, number[]>): void {
    const axList: any[] = Axes.list(gd, '', true);
    subroutines.doAutoRangeAndConstraints(gd);

    const changed: string[] = [];
    for (const ax of axList) {
        const old = before[ax._id];
        if (!old || ax.range[0] !== old[0] || ax.range[1] !== old[1]) changed.push(ax._id);
    }

    if (changed.length) {
        // lets Plots.autoMargin skip doAutoMargin when an axis pushes the same margin
        gd._canvasAxisDraw = true;
        try {
            Axes.draw(gd, changed, { skipTitle: true });
            Axes.redrawComponents(gd, changed);
        } finally {
            gd._canvasAxisDraw = false;
        }
    }
}

/**
 * Update the data of canvas traces, and the layout shapes and
 * annotations, then repaint the canvas. This skips the general plotly
 * pipeline: no defaults for the whole figure, no calc of other traces,
 * no SVG redraw. Axes redraw only when autorange changes their range.
 *
 * For canvas heatmaps it also takes color changes only (`zmin`, `zmax`,
 * `zmid`, `zauto`, `colorscale`, `reversescale`): it recolors the stored
 * values and redraws the colorbar. New `z` arrays go straight into the
 * texture, without heatmap calc.
 *
 * The arguments follow `Plotly.update`. If the update holds anything the
 * fast path cannot apply, the call hands the whole update to
 * `Plotly.update`.
 *
 * @param gd - the graph div, or its id
 * @param traceUpdate - data arrays per attribute, one value per trace,
 *   as in `Plotly.restyle`, for example `{y: [y0, y1]}`
 * @param layoutUpdate - new `shapes` and/or `annotations` arrays
 * @param traces - the trace indices to update; all traces if omitted
 * @returns a promise that resolves to the graph div
 */
export default function updateCanvas(
    gdOrId: GraphDiv | string,
    traceUpdate?: Record<string, any>,
    layoutUpdate?: Record<string, any>,
    traces?: number | number[]
): Promise<GraphDiv> {
    const gd: GraphDiv = Lib.getGraphDiv(gdOrId);
    helpers.clearPromiseQueue(gd);

    const traceObj: Record<string, any> = Lib.isPlainObject(traceUpdate) ? traceUpdate! : {};
    const layoutObj: Record<string, any> = Lib.isPlainObject(layoutUpdate) ? layoutUpdate! : {};

    const fallback = (): Promise<GraphDiv> => (Registry as any).call('update', gd, traceObj, layoutObj, traces);

    if (!gd._fullLayout || !gd._fullData || !gd.calcdata || !canvasLayer.hasCanvas(gd)) return fallback();
    if (gd._transitioning || gd._dragging) return fallback();

    const nTraces = (gd.data || []).length;
    let indices: number[];
    if (traces === undefined || traces === null) indices = Array.from({ length: nTraces }, (_, i) => i);
    else indices = Array.isArray(traces) ? traces : [traces];
    indices = indices.map((i) => (i < 0 ? nTraces + i : i));

    // color-only updates recolor the heatmap textures and touch nothing else
    const traceKeys = Object.keys(traceObj);
    if (traceKeys.length && traceKeys.every((k) => COLOR_KEYS[k]) && !Object.keys(layoutObj).length) {
        if (!updateColors(gd, traceObj, indices)) return fallback();
        Registry.getComponentMethod('colorbar', 'draw')(gd);
        canvasLayer.repaintOrDefer(gd);
        return Promise.resolve(gd);
    }

    const plan = planTraceUpdate(gd, traceObj, indices);
    const layoutKeys = planLayoutUpdate(layoutObj);
    if (!plan || !layoutKeys) return fallback();

    if (!applyTraceUpdate(gd, plan)) return fallback();
    applyLayoutUpdate(gd, layoutKeys, layoutObj);

    const colorsChanged = recalcTraces(gd, plan);
    if (colorsChanged) Registry.getComponentMethod('colorbar', 'draw')(gd);
    if (layoutKeys.indexOf('shapes') !== -1) Registry.getComponentMethod('shapes', 'calcAutorange')(gd);

    // annotations measure themselves when they draw, and autorange needs that.
    // The new items took the extremes of the old items at the same index, so
    // compute them again.
    if (layoutKeys.indexOf('annotations') !== -1) {
        Registry.getComponentMethod('annotations', 'draw')(gd);
        (annotationsAutorange as any).fromDrawn(gd);
    }
    if (layoutKeys.indexOf('shapes') !== -1) Registry.getComponentMethod('shapes', 'draw')(gd);

    updateRanges(gd);
    canvasLayer.repaintOrDefer(gd);

    return Promise.resolve(gd);
}
