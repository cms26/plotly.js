import Lib from '../lib';
import { findExtremes } from '../plots/cartesian/autorange';
import makeBoundArray from '../traces/heatmap/make_bound_array';
import cachedCalcdata from '../plots/cartesian/cached_calcdata';

/**
 * Compute the cell edges of a canvas heatmap along one axis, as heatmap
 * calc does, and the autorange extremes of that axis. For the fast paths,
 * which skip calc.
 *
 * @param trace - the full trace
 * @param cd0 - the first calcdata item, which receives the edges
 * @param letter - 'x' or 'y'
 * @param count - the number of cells along the axis
 * @param ax - the full axis
 */
export default function updateEdges(trace: any, cd0: any, letter: 'x' | 'y', count: number, ax: any): void {
    let coordIn: any = '';
    if (Lib.isArrayOrTypedArray(trace[letter]) && trace[letter + 'type'] !== 'scaled') {
        coordIn = cachedCalcdata(trace, ax, letter);
        trace['_' + letter] = coordIn;
    }
    const edges = makeBoundArray(trace, coordIn, trace[letter + '0'], trace['d' + letter], count, ax);
    cd0[letter] = edges;
    if (coordIn && coordIn.length === edges.length - 1) cd0[letter + 'Center'] = coordIn;
    else delete cd0[letter + 'Center'];
    trace._extremes[ax._id] = findExtremes(ax, edges, {});
}
