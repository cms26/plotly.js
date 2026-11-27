import Lib from '../../../lib';
import { getFromId } from '../axis_ids';
import Color from '../../../components/color';
import ARROWPATHS from '../../../components/annotations/arrow_paths';
import { calcPosition, clipArrowTail } from '../../../components/annotations/calc_position';
import type { GraphDiv } from '../../../types/core/graph-div.internal';
import { isCanvasAnnotation } from './eligibility';
import * as text from './text';
import type { TextBlock } from './text';

interface ArrowHeadStyle {
    path: string;
    backoff: number;
    noRotate?: boolean;
}

/** The measured size and pixel positions of one annotation. */
export interface AnnotationLayout {
    block: TextBlock;
    borderwidth: number;
    borderfull: number;
    annWidth: number;
    annHeight: number;
    outerWidth: number;
    outerHeight: number;
    annPosPx: { x: Record<string, number>; y: Record<string, number> };
    offscreen: boolean;
}

/**
 * Measure an annotation and compute its pixel positions. This also stores
 * the paddings that autorange reads, as the SVG drawing does.
 *
 * @param gd - the graph div
 * @param options - the full annotation options
 * @param xa - the full x axis, or undefined for paper references
 * @param ya - the full y axis, or undefined for paper references
 * @returns the layout that drawOne paints
 */
export function layoutAnnotation(gd: GraphDiv, options: any, xa: any, ya: any): AnnotationLayout {
    const fullLayout: any = gd._fullLayout;
    const str = fullLayout._meta ? Lib.templateString(options.text, fullLayout._meta) : options.text;
    const block = text.measure(str, options.font);

    const borderwidth = options.borderwidth;
    const borderfull = borderwidth + options.borderpad;
    const annWidth = options.width || block.width;
    const annHeight = options.height || block.height;
    const outerWidth = Math.round(annWidth + 2 * borderfull);
    const outerHeight = Math.round(annHeight + 2 * borderfull);

    const annPosPx: AnnotationLayout['annPosPx'] = { x: {}, y: {} };
    const offscreen: boolean = calcPosition(gd, options, xa, ya, outerWidth, outerHeight, annPosPx);

    return { block, borderwidth, borderfull, annWidth, annHeight, outerWidth, outerHeight, annPosPx, offscreen };
}

function drawTextBox(ctx: CanvasRenderingContext2D, options: any, layout: AnnotationLayout): void {
    const { block, borderwidth, borderfull, annWidth, annHeight, outerWidth, outerHeight } = layout;
    const textX = layout.annPosPx.x.text;
    const textY = layout.annPosPx.y.text;
    const angle = +options.textangle || 0;

    ctx.save();
    ctx.translate(textX, textY);
    if (angle) ctx.rotate((angle * Math.PI) / 180);

    // the SVG text group sits at a rounded pixel position
    const ox = Math.round(textX - outerWidth / 2) - textX;
    const oy = Math.round(textY - outerHeight / 2) - textY;

    const bgX = ox + borderwidth / 2;
    const bgY = oy + borderwidth / 2;
    const bgW = outerWidth - borderwidth;
    const bgH = outerHeight - borderwidth;

    if (options.bgcolor && Color.opacity(options.bgcolor)) {
        ctx.fillStyle = options.bgcolor;
        ctx.fillRect(bgX, bgY, bgW, bgH);
    }
    if (borderwidth && options.bordercolor && Color.opacity(options.bordercolor)) {
        ctx.lineWidth = borderwidth;
        ctx.strokeStyle = options.bordercolor;
        ctx.setLineDash([]);
        ctx.strokeRect(bgX, bgY, bgW, bgH);
    }

    const xShift = options.align === 'left' ? 0 : (annWidth - block.width) * (options.align === 'center' ? 0.5 : 1);
    const yShift = options.valign === 'top' ? 0 : (annHeight - block.height) * (options.valign === 'middle' ? 0.5 : 1);

    if (options.width || options.height) {
        ctx.beginPath();
        ctx.rect(ox + borderfull, oy + borderfull, annWidth, annHeight);
        ctx.clip();
    }

    const left = ox + borderfull + xShift;
    const top = oy + borderfull + yShift;
    let anchorX = left + block.width / 2;
    if (options.align === 'left') anchorX = left;
    else if (options.align === 'right') anchorX = left + block.width;

    text.fillBlock(ctx, block, anchorX, top + block.ascent, options.align, options.font.color);
    ctx.restore();
}

function drawHead(
    ctx: CanvasRenderingContext2D,
    style: ArrowHeadStyle,
    x: number,
    y: number,
    rot: number,
    scale: number,
    color: string
): void {
    if (!style.path) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(style.noRotate ? 0 : rot);
    ctx.scale(scale, scale);
    ctx.fillStyle = color;
    ctx.fill(new Path2D(style.path));
    ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, options: any, layout: AnnotationLayout): void {
    const pos = layout.annPosPx;
    const headX = pos.x.head;
    const headY = pos.y.head;
    const tail = clipArrowTail(
        +options.textangle || 0,
        headX,
        headY,
        pos.x.tail,
        pos.y.tail,
        pos.x.text,
        pos.y.text,
        layout.outerWidth - layout.borderwidth,
        layout.outerHeight - layout.borderwidth
    );
    if (!tail) return;

    const dx = headX - tail.x;
    const dy = headY - tail.y;
    const pathlen = Math.sqrt(dx * dx + dy * dy);

    const headStyle: ArrowHeadStyle = (ARROWPATHS as ArrowHeadStyle[])[options.arrowhead || 0];
    const startHeadStyle: ArrowHeadStyle = (ARROWPATHS as ArrowHeadStyle[])[options.startarrowhead || 0];
    const scale = (options.arrowwidth || 1) * (options.arrowsize || 1);
    const startScale = (options.arrowwidth || 1) * (options.startarrowsize || 1);
    const backOff = headStyle.backoff * scale + options.standoff;
    const startBackOff = startHeadStyle.backoff * startScale + options.startstandoff;

    // the SVG arrow hides its line and heads when the backoffs use it all up
    if (pathlen < backOff + startBackOff || !pathlen) return;

    const ux = dx / pathlen;
    const uy = dy / pathlen;
    const sLen = Math.min(startBackOff, pathlen);
    const eLen = Math.max(0, pathlen - backOff);
    const start = { x: tail.x + ux * sLen, y: tail.y + uy * sLen };
    const end = { x: tail.x + ux * eLen, y: tail.y + uy * eLen };

    const color = Color.rgb(options.arrowcolor);
    ctx.save();
    ctx.globalAlpha *= Color.opacity(options.arrowcolor);

    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.lineWidth = options.arrowwidth;
    ctx.strokeStyle = color;
    ctx.lineCap = 'butt';
    ctx.setLineDash([]);
    ctx.stroke();

    const ends = options.arrowside || 'end';
    const endRot = Math.atan2(uy, ux);
    if (ends.indexOf('start') >= 0)
        drawHead(ctx, startHeadStyle, start.x, start.y, endRot + Math.PI, startScale, color);
    if (ends.indexOf('end') >= 0) drawHead(ctx, headStyle, end.x, end.y, endRot, scale, color);

    ctx.restore();
}

/**
 * Paint all canvas annotations of the figure.
 *
 * @param gd - the graph div
 * @param ctx - the 2D context, scaled to CSS pixels
 */
export function draw(gd: GraphDiv, ctx: CanvasRenderingContext2D): void {
    const annotations: any[] = (gd._fullLayout as any).annotations || [];

    for (let i = 0; i < annotations.length; i++) {
        const options = annotations[i];
        if (!options._input || !options.visible) continue;
        if (!isCanvasAnnotation(gd, options)) continue;

        const xa = getFromId(gd, options.xref);
        const ya = getFromId(gd, options.yref);
        const layout = layoutAnnotation(gd, options, xa, ya);
        if (layout.offscreen) continue;

        ctx.save();
        ctx.globalAlpha = options.opacity;
        drawTextBox(ctx, options, layout);
        if (options.showarrow) drawArrow(ctx, options, layout);
        ctx.restore();
    }
}
