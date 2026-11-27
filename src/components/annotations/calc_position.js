'use strict';

var Lib = require('../../lib');
var Axes = require('../../plots/cartesian/axes');

/**
 * Compute the pixel positions of an annotation's text, arrow head and
 * arrow tail. Also store the paddings that autorange and dragging use:
 * `_xpadplus`, `_xpadminus`, `_xsize`, `_xshift` and the `y` equivalents.
 *
 * @param gd - the graph div
 * @param options - the full annotation options
 * @param xa - the full x axis, or undefined for paper references
 * @param ya - the full y axis, or undefined for paper references
 * @param outerWidth - the width of the text box, border included
 * @param outerHeight - the height of the text box, border included
 * @param annPosPx - the {x: {}, y: {}} object that receives the
 *   `text`, `head` and `tail` pixel positions
 * @returns true if the annotation is off screen
 */
exports.calcPosition = function (gd, options, xa, ya, outerWidth, outerHeight, annPosPx) {
    var fullLayout = gd._fullLayout;
    var gs = fullLayout._size;
    var textangle = +options.textangle || 0;

    function shiftFraction(v, anchor) {
        if (anchor === 'auto') {
            if (v < 1 / 3) anchor = 'left';
            else if (v > 2 / 3) anchor = 'right';
            else anchor = 'center';
        }
        return {
            center: 0,
            middle: 0,
            left: 0.5,
            bottom: -0.5,
            right: -0.5,
            top: 0.5
        }[anchor];
    }

    var annotationIsOffscreen = false;
    var letters = ['x', 'y'];

    for (var i = 0; i < letters.length; i++) {
        var axLetter = letters[i];
        var axRef = options[axLetter + 'ref'] || axLetter;
        var tailRef = options['a' + axLetter + 'ref'];
        var ax = { x: xa, y: ya }[axLetter];
        var dimAngle = ((textangle + (axLetter === 'x' ? 0 : -90)) * Math.PI) / 180;
        // note that these two can be either positive or negative
        var annSizeFromWidth = outerWidth * Math.cos(dimAngle);
        var annSizeFromHeight = outerHeight * Math.sin(dimAngle);
        // but this one is the positive total size
        var annSize = Math.abs(annSizeFromWidth) + Math.abs(annSizeFromHeight);
        var anchor = options[axLetter + 'anchor'];
        var overallShift = options[axLetter + 'shift'] * (axLetter === 'x' ? 1 : -1);
        var posPx = annPosPx[axLetter];
        var basePx;
        var textPadShift;
        var alignPosition;
        var autoAlignFraction;
        var textShift;
        var axRefType = Axes.getRefType(axRef);

        /*
         * calculate the *primary* pixel position
         * which is the arrowhead if there is one,
         * otherwise the text anchor point
         */
        if (ax && axRefType !== 'domain') {
            // check if annotation is off screen, to bypass DOM manipulations
            var posFraction = ax.r2fraction(options[axLetter]);
            if (posFraction < 0 || posFraction > 1) {
                if (tailRef === axRef) {
                    posFraction = ax.r2fraction(options['a' + axLetter]);
                    if (posFraction < 0 || posFraction > 1) {
                        annotationIsOffscreen = true;
                    }
                } else {
                    annotationIsOffscreen = true;
                }
            }
            basePx = ax._offset + ax.r2p(options[axLetter]);
            autoAlignFraction = 0.5;
        } else {
            var axRefTypeEqDomain = axRefType === 'domain';
            if (axLetter === 'x') {
                alignPosition = options[axLetter];
                basePx = axRefTypeEqDomain
                    ? ax._offset + ax._length * alignPosition
                    : (basePx = gs.l + gs.w * alignPosition);
            } else {
                alignPosition = 1 - options[axLetter];
                basePx = axRefTypeEqDomain
                    ? ax._offset + ax._length * alignPosition
                    : (basePx = gs.t + gs.h * alignPosition);
            }
            autoAlignFraction = options.showarrow ? 0.5 : alignPosition;
        }

        // now translate this into pixel positions of head, tail, and text
        // as well as paddings for autorange
        if (options.showarrow) {
            posPx.head = basePx;

            var arrowLength = options['a' + axLetter];

            // with an arrow, the text rotates around the anchor point
            textShift =
                annSizeFromWidth * shiftFraction(0.5, options.xanchor) -
                annSizeFromHeight * shiftFraction(0.5, options.yanchor);

            if (tailRef === axRef) {
                // In the case tailRefType is 'domain' or 'paper', the arrow's
                // position is set absolutely, which is consistent with how
                // it behaves when its position is set in data ('range')
                // coordinates.
                var tailRefType = Axes.getRefType(tailRef);
                if (tailRefType === 'domain') {
                    if (axLetter === 'y') {
                        arrowLength = 1 - arrowLength;
                    }
                    posPx.tail = ax._offset + ax._length * arrowLength;
                } else if (tailRefType === 'paper') {
                    if (axLetter === 'y') {
                        arrowLength = 1 - arrowLength;
                        posPx.tail = gs.t + gs.h * arrowLength;
                    } else {
                        posPx.tail = gs.l + gs.w * arrowLength;
                    }
                } else {
                    // assumed tailRef is range or paper referenced
                    posPx.tail = ax._offset + ax.r2p(arrowLength);
                }
                // tail is range- or domain-referenced: autorange pads the
                // text in px from the tail
                textPadShift = textShift;
            } else {
                posPx.tail = basePx + arrowLength;
                // tail is specified in px from head, so autorange also pads vs head
                textPadShift = textShift + arrowLength;
            }

            posPx.text = posPx.tail + textShift;

            // constrain pixel/paper referenced so the draggers are at least
            // partially visible
            var maxPx = fullLayout[axLetter === 'x' ? 'width' : 'height'];
            if (axRef === 'paper') {
                posPx.head = Lib.constrain(posPx.head, 1, maxPx - 1);
            }
            if (tailRef === 'pixel') {
                var shiftPlus = -Math.max(posPx.tail - 3, posPx.text);
                var shiftMinus = Math.min(posPx.tail + 3, posPx.text) - maxPx;
                if (shiftPlus > 0) {
                    posPx.tail += shiftPlus;
                    posPx.text += shiftPlus;
                } else if (shiftMinus > 0) {
                    posPx.tail -= shiftMinus;
                    posPx.text -= shiftMinus;
                }
            }

            posPx.tail += overallShift;
            posPx.head += overallShift;
        } else {
            // with no arrow, the text rotates and *then* we put the anchor
            // relative to the new bounding box
            textShift = annSize * shiftFraction(autoAlignFraction, anchor);
            textPadShift = textShift;
            posPx.text = basePx + textShift;
        }

        posPx.text += overallShift;
        textShift += overallShift;
        textPadShift += overallShift;

        // padplus/minus are used by autorange
        options['_' + axLetter + 'padplus'] = annSize / 2 + textPadShift;
        options['_' + axLetter + 'padminus'] = annSize / 2 - textPadShift;

        // size/shift are used during dragging
        options['_' + axLetter + 'size'] = annSize;
        options['_' + axLetter + 'shift'] = textShift;
    }

    return annotationIsOffscreen;
};

/**
 * Find where an annotation arrow leaves its text box.
 *
 * @param textangle - the text angle in degrees
 * @param headX - the arrow head x in px
 * @param headY - the arrow head y in px
 * @param tailX - the arrow tail x in px, at the text center
 * @param tailY - the arrow tail y in px, at the text center
 * @param textX - the text box center x in px
 * @param textY - the text box center y in px
 * @param width - the text box width in px
 * @param height - the text box height in px
 * @returns the tail point {x, y} on the box edge, or null if the head is
 *   inside the box and the arrow must not be drawn
 */
exports.clipArrowTail = function (textangle, headX, headY, tailX, tailY, textX, textY, width, height) {
    // find the edge of the text box, where we'll start the arrow:
    // create transform matrix to rotate the text box corners
    var transform = Lib.rotationXYMatrix(textangle, textX, textY);
    var applyTransform2 = Lib.apply2DTransform2(transform);

    // calculate and transform bounding box
    var xLeft = textX - 0.5 * width;
    var xRight = xLeft + width;
    var yTop = textY - 0.5 * height;
    var yBottom = yTop + height;
    var edges = [
        [xLeft, yTop, xLeft, yBottom],
        [xLeft, yBottom, xRight, yBottom],
        [xRight, yBottom, xRight, yTop],
        [xRight, yTop, xLeft, yTop]
    ].map(applyTransform2);

    // Remove the line if it ends inside the box.  Use ray
    // casting for rotated boxes: see which edges intersect a
    // line from the arrowhead to far away and reduce with xor
    // to get the parity of the number of intersections.
    if (
        edges.reduce(function (a, x) {
            return a ^ !!Lib.segmentsIntersect(headX, headY, headX + 1e6, headY + 1e6, x[0], x[1], x[2], x[3]);
        }, false)
    ) {
        // no line or arrow
        return null;
    }

    edges.forEach(function (x) {
        var p = Lib.segmentsIntersect(tailX, tailY, headX, headY, x[0], x[1], x[2], x[3]);
        if (p) {
            tailX = p.x;
            tailY = p.y;
        }
    });

    return { x: tailX, y: tailY };
};
