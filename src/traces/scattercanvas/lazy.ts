import Registry from '../../registry';
import subTypes from '../scatter/subtypes';
import { calcAxisExpansion, setFirstScatter } from '../scatter/calc';
import { getFromId } from '../../plots/cartesian/axis_ids';
import type { GraphDiv } from '../../types/core/graph-div.internal';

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
 * Convert a coordinate array, as `ax.makeCalcdata` does, but take the
 * values that the last call converted again. A window that slides, as with
 * `Plotly.extendCanvas`, then converts only its new points. On a date axis
 * that is most of the cost of a frame.
 *
 * The cache keeps a copy of the input values, so an app that changes its
 * array in place does not get stale values. Only the part of the new array
 * that equals a run of the old values reuses the old output.
 *
 * @param trace - the full trace
 * @param ax - the axis of the coordinate
 * @param letter - 'x' or 'y'
 * @returns the coordinates, in calcdata units
 */
export function cachedCalcdata(trace: any, ax: any, letter: 'x' | 'y'): any[] {
    const arrayIn = trace[letter];
    const len = trace._length;
    const axType = ax.type;
    if (
        !Array.isArray(arrayIn) ||
        !(axType === 'date' || axType === 'linear' || axType === 'log') ||
        (ax.rangebreaks && ax.rangebreaks.length)
    ) {
        return ax.makeCalcdata(trace, letter);
    }
    const cal = axType === 'date' ? trace[letter + 'calendar'] : undefined;
    const caches = trace._canvasCoords || (trace._canvasCoords = {});
    const cache = caches[letter];
    const out = new Array(len);

    // the longest run of old values that starts the new array
    let reused = 0;
    if (cache && cache.axType === axType && cache.cal === cal && len) {
        const prev: any[] = cache.src;
        const d = prev.indexOf(arrayIn[0]);
        if (d !== -1) {
            const m = Math.min(len, prev.length - d);
            while (reused < m && prev[d + reused] === arrayIn[reused]) {
                out[reused] = cache.out[d + reused];
                reused++;
            }
        }
    }
    for (let i = reused; i < len; i++) out[i] = ax.d2c(arrayIn[i], 0, cal);

    caches[letter] = { src: arrayIn.slice(0, len), out, axType, cal };
    return out;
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
    const full = trace._module.calc(gd, trace);
    full[0].trace = trace;
    if (!full[0].t) full[0].t = {};
    (gd.calcdata as any)[trace.index] = full;
    Registry.getComponentMethod('fx', 'calc')(gd);
    return full;
}
