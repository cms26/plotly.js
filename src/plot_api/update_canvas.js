'use strict';

const Lib = require('../lib');
const Registry = require('../registry');
const Axes = require('../plots/cartesian/axes');
const PlotSchema = require('./plot_schema');
const subroutines = require('./subroutines');
const helpers = require('./helpers');
const canvasLayer = require('../plots/cartesian/canvas_layer');
const handleXYDefaults = require('../traces/scatter/xy_defaults');
const { BADNUM } = require('../constants/numerical');

const LAYOUT_ARRAYS = ['shapes', 'annotations'];

function isDataAttr(fullTrace, key) {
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
function planTraceUpdate(gd, traceUpdate, traces) {
    const keys = Object.keys(traceUpdate);
    if (!keys.length) return [];

    const plan = [];
    for (let n = 0; n < traces.length; n++) {
        const index = traces[n];
        const fullTrace = gd._fullData[index];
        if (!fullTrace || fullTrace.index !== index || fullTrace.visible !== true) return null;
        if (fullTrace.type !== 'scattercanvas' || fullTrace._input !== gd.data[index]) return null;

        const changes = [];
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
            if (key !== 'x' && key !== 'y' && !Lib.isArrayOrTypedArray(previous)) return null;

            changes.push({ key, value });
        }
        plan.push({ index, changes });
    }
    return plan;
}

function planLayoutUpdate(layoutUpdate) {
    const keys = Object.keys(layoutUpdate);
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

function applyTraceUpdate(gd, plan) {
    const fullLayout = gd._fullLayout;

    for (let n = 0; n < plan.length; n++) {
        const index = plan[n].index;
        const changes = plan[n].changes;
        const traceIn = gd.data[index];
        const fullTrace = gd._fullData[index];
        let touchesXY = false;

        for (let k = 0; k < changes.length; k++) {
            const { key, value } = changes[k];
            Lib.nestedProperty(traceIn, key).set(value);
            Lib.nestedProperty(fullTrace, key).set(value);
            if (key === 'x' || key === 'y') touchesXY = true;
        }

        if (touchesXY) {
            const attributes = fullTrace._module.attributes;
            const coerce = (attr, dflt) => Lib.coerce(traceIn, fullTrace, attributes, attr, dflt);
            if (!handleXYDefaults(traceIn, fullTrace, fullLayout, coerce)) return false;
        }
    }
    return true;
}

function applyLayoutUpdate(gd, layoutKeys, layoutUpdate) {
    const fullLayout = gd._fullLayout;
    const axList = Axes.list(gd);

    for (let i = 0; i < layoutKeys.length; i++) {
        const key = layoutKeys[i];
        gd.layout[key] = layoutUpdate[key];

        const stash = key === 'shapes' ? '_shapeIndices' : '_annIndices';
        for (let j = 0; j < axList.length; j++) axList[j][stash] = [];

        Registry.getComponentMethod(key, 'supplyLayoutDefaults')(gd.layout, fullLayout, gd._fullData);
    }
}

function recalcTraces(gd, plan) {
    const updated = [];
    for (let n = 0; n < plan.length; n++) {
        const index = plan[n].index;
        const trace = gd._fullData[index];

        trace._extremes = {};
        let cd = trace._module.calc(gd, trace);
        if (!Array.isArray(cd) || !cd[0]) cd = [{ x: BADNUM, y: BADNUM }];
        if (!cd[0].t) cd[0].t = {};
        cd[0].trace = trace;
        gd.calcdata[index] = cd;
        updated.push(cd);
    }

    if (!updated.length) return;

    // error bars add to trace._extremes, so give them the updated traces only
    Registry.getComponentMethod('errorbars', 'calc')({ calcdata: updated, _fullLayout: gd._fullLayout });
    Registry.getComponentMethod('fx', 'calc')(gd);
}

/**
 * Autorange the axes again and redraw the axes whose range changed.
 * Axes with a fixed range keep it, so a zoomed plot stays zoomed.
 */
function updateRanges(gd) {
    const axList = Axes.list(gd, '', true);
    const before = new Array(axList.length);
    for (let i = 0; i < axList.length; i++) before[i] = axList[i].range.slice();

    subroutines.doAutoRangeAndConstraints(gd);

    const changed = [];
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
 * Update the data of scattercanvas traces, and the layout shapes and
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
module.exports = function updateCanvas(gd, traceUpdate, layoutUpdate, traces) {
    gd = Lib.getGraphDiv(gd);
    helpers.clearPromiseQueue(gd);

    traceUpdate = Lib.isPlainObject(traceUpdate) ? traceUpdate : {};
    layoutUpdate = Lib.isPlainObject(layoutUpdate) ? layoutUpdate : {};

    const fallback = () => Registry.call('update', gd, traceUpdate, layoutUpdate, traces);

    if (!gd._fullLayout || !gd._fullData || !gd.calcdata || !canvasLayer.hasCanvas(gd)) return fallback();
    if (gd._transitioning || gd._dragging) return fallback();

    let indices = traces;
    if (indices === undefined || indices === null) indices = gd.data.map((_, i) => i);
    else if (!Array.isArray(indices)) indices = [indices];
    indices = indices.map((i) => (i < 0 ? gd.data.length + i : i));

    const plan = planTraceUpdate(gd, traceUpdate, indices);
    const layoutKeys = planLayoutUpdate(layoutUpdate);
    if (!plan || !layoutKeys) return fallback();

    if (!applyTraceUpdate(gd, plan)) return fallback();
    applyLayoutUpdate(gd, layoutKeys, layoutUpdate);

    recalcTraces(gd, plan);
    if (layoutKeys.indexOf('shapes') !== -1) Registry.getComponentMethod('shapes', 'calcAutorange')(gd);

    // annotations measure themselves when they draw, and autorange needs that
    if (layoutKeys.indexOf('annotations') !== -1) Registry.getComponentMethod('annotations', 'draw')(gd);
    if (layoutKeys.indexOf('shapes') !== -1) Registry.getComponentMethod('shapes', 'draw')(gd);

    updateRanges(gd);
    canvasLayer.repaint(gd);

    return Promise.resolve(gd);
};
