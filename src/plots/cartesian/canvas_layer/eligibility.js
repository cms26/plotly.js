'use strict';

/**
 * Tell if the figure paints on the canvas layer, i.e. if it holds a trace
 * module in the 'canvas' category.
 *
 * @param gd - the graph div
 * @returns true if the figure has a canvas layer
 */
function hasCanvas(gd) {
    const fullLayout = gd._fullLayout;
    return !!(fullLayout && fullLayout._has && fullLayout._has('canvas'));
}

/**
 * Tell if a shape goes onto the canvas layer instead of into SVG.
 * Shapes that the user can edit stay in SVG, because they need DOM events.
 *
 * @param gd - the graph div
 * @param options - the full shape options
 * @returns true if the canvas layer paints this shape
 */
function isCanvasShape(gd, options) {
    if (!hasCanvas(gd)) return false;
    if (gd._context.edits.shapePosition) return false;
    if (options.editable) return false;
    return true;
}

/**
 * Tell if an annotation goes onto the canvas layer instead of into SVG.
 * Annotations that need DOM events (editing, hover text, captured events,
 * links) or MathJax stay in SVG.
 *
 * @param gd - the graph div
 * @param options - the full annotation options
 * @returns true if the canvas layer paints this annotation
 */
function isCanvasAnnotation(gd, options) {
    if (!hasCanvas(gd)) return false;

    const edits = gd._context.edits;
    if (edits.annotationPosition || edits.annotationTail || edits.annotationText) return false;
    if (options.captureevents || options.hovertext) return false;

    const text = String(options.text || '');
    if (/<a[\s>]/i.test(text)) return false;
    if (gd._context.typesetMath && /(^|[^\\])\$.*[^\\]\$/.test(text)) return false;

    return true;
}

module.exports = { hasCanvas, isCanvasShape, isCanvasAnnotation };
