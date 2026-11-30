import { requestRepaint } from '../../plots/cartesian/canvas_layer';
import type { GraphDiv } from '../../types/core/graph-div.internal';

/**
 * Plot heatmapcanvas traces. The canvas layer paints every canvas trace of
 * the figure in one pass, so this only asks for that pass.
 *
 * @param gd - the graph div
 */
export default function plot(gd: GraphDiv): void {
    requestRepaint(gd);
}
