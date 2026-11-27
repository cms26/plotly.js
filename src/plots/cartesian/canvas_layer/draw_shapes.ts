import { getFromId } from '../axis_ids';
import helpers from '../../../components/shapes/helpers';
import labels from '../../../components/shapes/display_labels';
import type { GraphDiv } from '../../../types/core/graph-div.internal';
import { isCanvasShape } from './eligibility';
import { dashArray } from './draw_traces';
import * as text from './text';

interface ClipRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

const shapeLabels: any = labels;

/**
 * Get the clip rectangle of a shape in figure pixels. The rectangle
 * matches the SVG clip path of the shape.
 *
 * @returns the rectangle, or null if the shape is not clipped
 */
function getClipRect(gd: GraphDiv, options: any): ClipRect | null {
    const fullLayout: any = gd._fullLayout;
    const xref = options.xref;
    const yref = options.yref;

    if (Array.isArray(xref) || Array.isArray(yref)) {
        return helpers.getMultiAxisClipRect(gd, xref, yref);
    }

    const clipAxes = (xref + yref).replace(/paper/g, '').replace(/[xyz][0-9]* *domain/g, '');
    if (!clipAxes) return null;

    const xId = (clipAxes.match(/x[0-9]*/) || [])[0];
    const yId = (clipAxes.match(/y[0-9]*/) || [])[0];
    const xa: any = xId && getFromId(gd, xId);
    const ya: any = yId && getFromId(gd, yId);

    return {
        x: xa ? xa._offset : 0,
        y: ya ? ya._offset : 0,
        width: xa ? xa._length : fullLayout.width,
        height: ya ? ya._length : fullLayout.height
    };
}

function drawLabel(gd: GraphDiv, ctx: CanvasRenderingContext2D, options: any): void {
    const label = shapeLabels.getLabelText(gd, options);
    if (!label) return;

    const font = options.label.font;
    const bounds = shapeLabels.getShapeBounds(gd, options);
    const angle = shapeLabels.getLabelAngle(options, bounds);
    const block = text.measure(label, font);
    const pos = shapeLabels.calcTextPosition(bounds.x0, bounds.y0, bounds.x1, bounds.y1, options, angle, block);

    ctx.save();
    if (angle) {
        ctx.translate(pos.textx, pos.texty);
        ctx.rotate((angle * Math.PI) / 180);
        ctx.translate(-pos.textx, -pos.texty);
    }
    text.fillBlock(ctx, block, pos.textx, pos.texty, pos.xanchor, font.color);
    ctx.restore();
}

/**
 * Paint the canvas shapes of one layer. The 'above' layer goes over the
 * traces. The 'below' and 'between' layers go under them.
 *
 * @param gd - the graph div
 * @param ctx - the 2D context, scaled to CSS pixels
 * @param above - true to paint the 'above' layer
 */
export default function drawShapes(gd: GraphDiv, ctx: CanvasRenderingContext2D, above: boolean): void {
    const shapes: any[] = (gd._fullLayout as any).shapes || [];

    for (let i = 0; i < shapes.length; i++) {
        const options = shapes[i];
        if (!options._input || options.visible !== true) continue;
        if ((options.layer === 'above') !== above) continue;
        if (!isCanvasShape(gd, options)) continue;

        const d = helpers.getPathString(gd, options);
        if (!d || d.indexOf('NaN') !== -1) continue;

        ctx.save();

        const clip = getClipRect(gd, options);
        if (clip) {
            ctx.beginPath();
            ctx.rect(clip.x, clip.y, clip.width, clip.height);
            ctx.clip();
        }

        ctx.globalAlpha = options.opacity;
        const path = new Path2D(d);

        if (options.fillcolor) {
            ctx.fillStyle = options.fillcolor;
            ctx.fill(path, options.fillrule === 'nonzero' ? 'nonzero' : 'evenodd');
        }

        const line = options.line;
        if (line.width && line.color) {
            ctx.lineWidth = line.width;
            ctx.strokeStyle = line.color;
            ctx.lineJoin = 'miter';
            ctx.miterLimit = 4;
            ctx.setLineDash(dashArray(line.dash, line.width));
            ctx.stroke(path);
            ctx.setLineDash([]);
        }

        // SVG applies the shape opacity to the path only, not to its label
        ctx.globalAlpha = 1;
        drawLabel(gd, ctx, options);
        ctx.restore();
    }
}
