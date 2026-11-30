import Lib from '../lib';
import * as canvasLayer from '../plots/cartesian/canvas_layer';
import type { GraphDiv } from '../types/core/graph-div.internal';

/**
 * Run several canvas fast-path calls and paint the canvas once at the end.
 * Inside `fn`, `Plotly.updateCanvas` and `Plotly.extendCanvas` update the
 * data, the axes and the textures, but skip their own repaint. For a
 * spectrum display with a waterfall, one frame then paints once:
 *
 *     Plotly.batchCanvas(gd, () => {
 *         Plotly.updateCanvas(gd, {y: [spectrum]}, {}, [0]);
 *         Plotly.extendCanvas(gd, {z: [[spectrum]]}, [1], 600);
 *     });
 *
 * Calls that fall back to the full pipeline paint as usual. Batches can
 * nest: the outermost batch paints.
 *
 * @param gd - the graph div, or its id
 * @param fn - the updates; it can return a promise
 * @returns a promise that resolves to the graph div after the paint
 */
export default function batchCanvas(gdOrId: GraphDiv | string, fn: (gd: GraphDiv) => unknown): Promise<GraphDiv> {
    const gd: GraphDiv = Lib.getGraphDiv(gdOrId);
    gd._canvasBatch = (gd._canvasBatch || 0) + 1;

    const finish = (): GraphDiv => {
        gd._canvasBatch -= 1;
        if (!gd._canvasBatch && gd._canvasBatchDirty) {
            gd._canvasBatchDirty = false;
            canvasLayer.repaint(gd);
        }
        return gd;
    };

    let result: unknown;
    try {
        result = fn(gd);
    } catch (err) {
        finish();
        throw err;
    }

    if (result && typeof (result as any).then === 'function') {
        return Promise.resolve(result).then(finish, (err) => {
            finish();
            throw err;
        });
    }
    return Promise.resolve(finish());
}
