import Lib from '../../lib';
import heatmapDefaults from '../heatmap/defaults';

/**
 * Supply the defaults of a heatmapcanvas trace: the heatmap defaults, except
 * for an empty z array. That trace stays visible, with no cells, so that a
 * waterfall that empties and gets rows again stays on the canvas fast paths.
 * Its other attributes get their defaults from a one-cell stand-in z. A trace
 * with no z at all is hidden, as in heatmap.
 *
 * @param traceIn - the user trace
 * @param traceOut - the full trace to fill
 * @param defaultColor - the trace color from the colorway
 * @param layout - the full layout
 */
export default function supplyDefaults(traceIn: any, traceOut: any, defaultColor: string, layout: any): void {
    const z = traceIn.z;
    if (!Lib.isArrayOrTypedArray(z) || z.length) {
        heatmapDefaults(traceIn, traceOut, defaultColor, layout);
        return;
    }
    heatmapDefaults({ ...traceIn, z: [[0]] }, traceOut, defaultColor, layout);
    if (traceOut.visible === false) return;
    traceOut.z = z;
    traceOut._length = null;
}
