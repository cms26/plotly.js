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
}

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
        plan.push({ index, changes });
    }
    return plan;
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
            const valid = isHeatmapTrace(fullTrace)
                ? handleXYZDefaults(traceIn, fullTrace, coerce, fullLayout)
                : handleXYDefaults(traceIn, fullTrace, fullLayout, coerce);
            if (!valid) return false;
        }
    }
    return true;
}

function applyLayoutUpdate(gd: GraphDiv, layoutKeys: LayoutArrayKey[], layoutUpdate: Record<string, any>): void {
    const fullLayout = gd._fullLayout;
    const layout: any = gd.layout;
    const axList: any[] = Axes.list(gd);

    for (let i = 0; i < layoutKeys.length; i++) {
        const key = layoutKeys[i];
        layout[key] = layoutUpdate[key];

        const stash = key === 'shapes' ? '_shapeIndices' : '_annIndices';
        for (let j = 0; j < axList.length; j++) axList[j][stash] = [];

        Registry.getComponentMethod(key, 'supplyLayoutDefaults')(layout, fullLayout, gd._fullData);
    }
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

        trace._extremes = {};
        let cd: CalcData[] = trace._module.calc(gd, trace);
        if (!Array.isArray(cd) || !cd[0]) cd = [{ x: BADNUM, y: BADNUM }];
        if (!cd[0].t) cd[0].t = {};
        cd[0].trace = trace;
        calcdata[index] = cd;
        updated.push(cd);
        if (colorRange(trace) !== rangeBefore) colorsChanged = true;
    }

    if (!updated.length) return false;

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
    const axList: any[] = Axes.list(gd, '', true);
    const before: number[][] = new Array(axList.length);
    for (let i = 0; i < axList.length; i++) before[i] = axList[i].range.slice();

    subroutines.doAutoRangeAndConstraints(gd);

    const changed: string[] = [];
    for (let i = 0; i < axList.length; i++) {
        const range = axList[i].range;
        if (range[0] !== before[i][0] || range[1] !== before[i][1]) changed.push(axList[i]._id);
    }

    if (changed.length) {
        Axes.draw(gd, changed, { skipTitle: true });
        Axes.redrawComponents(gd, changed);
    }
}

/**
 * Update the data of canvas traces, and the layout shapes and
 * annotations, then repaint the canvas. This skips the general plotly
 * pipeline: no defaults for the whole figure, no calc of other traces,
 * no SVG redraw. Axes redraw only when autorange changes their range.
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

    const plan = planTraceUpdate(gd, traceObj, indices);
    const layoutKeys = planLayoutUpdate(layoutObj);
    if (!plan || !layoutKeys) return fallback();

    if (!applyTraceUpdate(gd, plan)) return fallback();
    applyLayoutUpdate(gd, layoutKeys, layoutObj);

    const colorsChanged = recalcTraces(gd, plan);
    if (colorsChanged) Registry.getComponentMethod('colorbar', 'draw')(gd);
    if (layoutKeys.indexOf('shapes') !== -1) Registry.getComponentMethod('shapes', 'calcAutorange')(gd);

    // annotations measure themselves when they draw, and autorange needs that
    if (layoutKeys.indexOf('annotations') !== -1) Registry.getComponentMethod('annotations', 'draw')(gd);
    if (layoutKeys.indexOf('shapes') !== -1) Registry.getComponentMethod('shapes', 'draw')(gd);

    updateRanges(gd);
    canvasLayer.repaint(gd);

    return Promise.resolve(gd);
}
