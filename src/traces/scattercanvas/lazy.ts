import Registry from '../../registry';
import { BADNUM } from '../../constants/numerical';
import subTypes from '../scatter/subtypes';
import { calcAxisExpansion, setFirstScatter } from '../scatter/calc';
import { getFromId } from '../../plots/cartesian/axis_ids';
import type { GraphDiv } from '../../types/core/graph-div.internal';
import cachedCalcdata from '../../plots/cartesian/cached_calcdata';

export { cachedCalcdata };

/**
 * Lines-only scattercanvas traces can skip the per-point calcdata on the
 * fast path. Their calcdata is then one item that holds the coordinate
 * arrays in `_canvasLines`. Hover and selection build the full calcdata
 * when they need it.
 */

/**
 * Tell if a trace can use the lazy calcdata.
 *
 * @param trace - the full trace
 * @returns true for a visible lines-only trace without per-point styles
 */
export function canUseLazy(trace: any): boolean {
    if (trace.visible !== true || trace.type !== 'scattercanvas') return false;
    if (!subTypes.hasLines(trace) || subTypes.hasMarkers(trace) || subTypes.hasText(trace)) return false;
    if ((trace.line && trace.line.shape) !== 'linear') return false;
    if ((trace.error_x && trace.error_x.visible) || (trace.error_y && trace.error_y.visible)) return false;
    if (trace.xperiod || trace.yperiod || trace.selectedpoints) return false;
    return true;
}

/**
 * Compute the lazy calcdata of a lines-only trace: the coordinate arrays
 * and the autorange extremes, without one object per point.
 *
 * @param gd - the graph div
 * @param trace - the full trace
 * @returns the calcdata, with one item
 */
export function lazyCalc(gd: GraphDiv, trace: any): any[] {
    const xa: any = getFromId(gd, trace.xaxis || 'x');
    const ya: any = getFromId(gd, trace.yaxis || 'y');
    const xs = cachedCalcdata(trace, xa, 'x');
    const ys = cachedCalcdata(trace, ya, 'y');
    const n = trace._length;

    setFirstScatter(gd._fullLayout, trace);
    calcAxisExpansion(gd, trace, xa, ya, xs, ys, undefined);

    const cd0: any = { x: xs[0], y: ys[0], trace, t: {} };
    Object.defineProperty(cd0, '_canvasLines', { value: { xs, ys, n }, enumerable: false });
    Object.defineProperty(cd0, '_gd', { value: gd, enumerable: false });
    return [cd0];
}

/**
 * Replace a lazy calcdata with the full calcdata, for hover and selection.
 *
 * @param cd - the calcdata of the trace, lazy or full
 * @returns the full calcdata
 */
export function materialize(cd: any[]): any[] {
    const cd0 = cd[0];
    if (!cd0 || !cd0._canvasLines) return cd;

    const gd: GraphDiv = cd0._gd;
    const trace = cd0.trace;
    let full = trace._module.calc(gd, trace);
    // a trace with no points: one empty item, as plots.doCalcdata makes
    if (!Array.isArray(full) || !full[0]) full = [{ x: BADNUM, y: BADNUM }];
    full[0].trace = trace;
    if (!full[0].t) full[0].t = {};
    (gd.calcdata as any)[trace.index] = full;
    Registry.getComponentMethod('fx', 'calc')(gd);
    return full;
}
