'use strict';

const canvasLayer = require('../../plots/cartesian/canvas_layer');

/**
 * Plot scattercanvas traces. The canvas layer paints every canvas trace of
 * the figure in one pass, so this only asks for that pass.
 *
 * @param gd - the graph div
 */
module.exports = function plot(gd) {
    canvasLayer.requestRepaint(gd);
};
