import Lib from '../../lib';
import heatmapCalc from '../heatmap/calc';
import colorscaleCalc from '../../components/colorscale/calc';

/**
 * The heatmap calc, except for an empty z: no cells, no autorange extremes,
 * and the color range of a heatmap without values (zmin and zmax, or -0.5
 * to 0.5 with zauto).
 *
 * @param gd - the graph div
 * @param trace - the full trace
 * @returns the calcdata of the trace
 */
export default function calc(gd: any, trace: any): any[] {
    if (!isEmptyZ(trace)) return heatmapCalc(gd, trace);
    const none = () => ({ min: [], max: [] });
    trace._extremes = { [trace.xaxis]: none(), [trace.yaxis]: none() };
    colorscaleCalc(gd, trace, { vals: [], cLetter: 'z' });
    return [{ x: [], y: [], z: [], text: trace.text, hovertext: trace.hovertext }];
}

/** Tell if a heatmapcanvas trace has an empty z array. */
export function isEmptyZ(trace: any): boolean {
    return Lib.isArrayOrTypedArray(trace.z) && trace.z.length === 0;
}
