import Lib from '../../lib';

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
export default function cachedCalcdata(trace: any, ax: any, letter: 'x' | 'y'): any[] {
    const arrayIn = trace[letter];
    const len = trace._length || Lib.minRowLength(arrayIn);
    const axType = ax.type;
    if (
        !Array.isArray(arrayIn) ||
        !(letter in trace) ||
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
