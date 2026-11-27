'use strict';

const Lib = require('../../lib');
const Registry = require('../../registry');

const attributes = require('./attributes');
const constants = require('../scatter/constants');
const subTypes = require('../scatter/subtypes');
const handleXYDefaults = require('../scatter/xy_defaults');
const handlePeriodDefaults = require('../scatter/period_defaults');
const handleMarkerDefaults = require('../scatter/marker_defaults');
const handleLineDefaults = require('../scatter/line_defaults');
const handleLineShapeDefaults = require('../scatter/line_shape_defaults');
const handleFillColorDefaults = require('../scatter/fillcolor_defaults');
const handleTextDefaults = require('../scatter/text_defaults');

module.exports = function supplyDefaults(traceIn, traceOut, defaultColor, layout) {
    const coerce = (attr, dflt) => Lib.coerce(traceIn, traceOut, attributes, attr, dflt);

    const len = handleXYDefaults(traceIn, traceOut, layout, coerce);
    if (!len) traceOut.visible = false;
    if (!traceOut.visible) return;

    handlePeriodDefaults(traceIn, traceOut, layout, coerce);
    coerce('xhoverformat');
    coerce('yhoverformat');
    coerce('zorder');

    coerce('text');
    coerce('hovertext');
    coerce('mode', len < constants.PTS_LINESONLY ? 'lines+markers' : 'lines');

    if (subTypes.hasMarkers(traceOut)) {
        handleMarkerDefaults(traceIn, traceOut, defaultColor, layout, coerce, {
            noAngleRef: true,
            noStandOff: true,
            noLineDash: true
        });
    }

    if (subTypes.hasText(traceOut)) {
        coerce('texttemplate');
        coerce('texttemplatefallback');
        handleTextDefaults(traceIn, traceOut, layout, coerce);
    }

    if (subTypes.hasMarkers(traceOut) || subTypes.hasText(traceOut)) coerce('cliponaxis');

    if (subTypes.hasLines(traceOut)) {
        handleLineDefaults(traceIn, traceOut, defaultColor, layout, coerce);
        handleLineShapeDefaults(traceIn, traceOut, coerce);
        coerce('connectgaps');
        coerce('line.simplify');
    }

    coerce('fill');
    if (traceOut.fill !== 'none') {
        handleFillColorDefaults(traceIn, traceOut, defaultColor, coerce);
        if (!subTypes.hasLines(traceOut)) handleLineShapeDefaults(traceIn, traceOut, coerce);
    }

    // The canvas has no fill polygons to hover on, so hover always targets points.
    traceOut.hoveron = 'points';
    coerce('hovertemplate');
    coerce('hovertemplatefallback');

    const lineColor = (traceOut.line || {}).color;
    const markerColor = (traceOut.marker || {}).color;
    const errorBarsSupplyDefaults = Registry.getComponentMethod('errorbars', 'supplyDefaults');
    errorBarsSupplyDefaults(traceIn, traceOut, lineColor || markerColor || defaultColor, { axis: 'y' });
    errorBarsSupplyDefaults(traceIn, traceOut, lineColor || markerColor || defaultColor, { axis: 'x', inherit: 'y' });

    Lib.coerceSelectionMarkerOpacity(traceOut, coerce);
};
