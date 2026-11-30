import Lib from '../../../lib';
import { list as listAxes } from '../axis_ids';
import type { GraphDiv } from '../../../types/core/graph-div.internal';
import { hasCanvas, isCanvasShape, isCanvasAnnotation } from './eligibility';
import drawTraces from './draw_traces';
import drawShapes from './draw_shapes';
import { draw as drawAnnotations, layoutAnnotation } from './draw_annotations';

/** The canvas element with the pixel ratio it was sized for. */
interface LayerCanvas extends HTMLCanvasElement {
    _plotlyPixelRatio?: number;
}

export const CLASS_NAME = 'canvas-layer';

export { hasCanvas, isCanvasShape, isCanvasAnnotation, layoutAnnotation };

function getPixelRatio(): number {
    return Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
}

/**
 * Create, resize or remove the canvas element of the figure.
 * Call it when the plot framework is drawn.
 *
 * @param gd - the graph div
 * @returns the canvas node, or null if the figure has no canvas layer
 */
export function ensure(gd: GraphDiv): LayerCanvas | null {
    const fullLayout: any = gd._fullLayout;
    const container = fullLayout._glcontainer;
    if (!container) return null;

    if (!hasCanvas(gd)) {
        container.selectAll('.' + CLASS_NAME).remove();
        return null;
    }

    const canvas = Lib.ensureSingle(container, 'canvas', CLASS_NAME, (s: any) => {
        s.style({
            position: 'absolute',
            top: 0,
            left: 0,
            overflow: 'visible',
            'pointer-events': 'none'
        });
    });

    const node: LayerCanvas = canvas.node();
    const ratio = getPixelRatio();
    const width = Math.round(fullLayout.width * ratio);
    const height = Math.round(fullLayout.height * ratio);

    if (node.width !== width) node.width = width;
    if (node.height !== height) node.height = height;
    node.style.width = fullLayout.width + 'px';
    node.style.height = fullLayout.height + 'px';
    node._plotlyPixelRatio = ratio;

    return node;
}

/**
 * Paint the whole canvas layer now: shapes below the traces, the traces,
 * shapes above the traces, then annotations.
 *
 * @param gd - the graph div
 */
export function repaint(gd: GraphDiv): void {
    gd._canvasRepaintPending = false;

    const fullLayout: any = gd._fullLayout;
    if (!hasCanvas(gd) || !fullLayout._size) return;

    const node = ensure(gd);
    if (!node) return;

    const ctx = node.getContext('2d');
    if (!ctx) return;
    const ratio = node._plotlyPixelRatio || 1;

    // drag interactions change axis ranges before the axes redraw
    const axList: any[] = listAxes(gd, '', true);
    for (let i = 0; i < axList.length; i++) axList[i].setScale();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, node.width, node.height);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    drawShapes(gd, ctx, false);
    drawTraces(gd, ctx);
    drawShapes(gd, ctx, true);
    drawAnnotations(gd, ctx);
}

/**
 * Repaint now, or once at the end of the open `Plotly.batchCanvas` call.
 * The fast paths call this, so a batch of updates paints one frame.
 *
 * @param gd - the graph div
 */
export function repaintOrDefer(gd: GraphDiv): void {
    if (gd._canvasBatch) {
        gd._canvasBatchDirty = true;
        return;
    }
    repaint(gd);
}

/**
 * Ask for a repaint at the end of the current task. Several requests in
 * one task give one repaint, so a figure redraw paints the canvas once.
 *
 * @param gd - the graph div
 */
export function requestRepaint(gd: GraphDiv): void {
    if (gd._canvasRepaintPending) return;
    gd._canvasRepaintPending = true;

    const run = () => {
        if (gd._canvasRepaintPending) repaint(gd);
    };

    if (typeof queueMicrotask === 'function') queueMicrotask(run);
    else Promise.resolve().then(run);
}

/**
 * Paint any pending repaint now. Use it before reading the canvas pixels.
 *
 * @param gd - the graph div
 */
export function flush(gd: GraphDiv): void {
    if (gd._canvasRepaintPending) repaint(gd);
}
