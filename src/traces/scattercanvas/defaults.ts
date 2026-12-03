import Lib from '../../lib';
import Registry from '../../registry';
import attributes from './attributes';
import { PTS_LINESONLY } from '../scatter/constants';
import subTypes from '../scatter/subtypes';
import handleXYDefaults from '../scatter/xy_defaults';
import handlePeriodDefaults from '../scatter/period_defaults';
import handleMarkerDefaults from '../scatter/marker_defaults';
import handleLineDefaults from '../scatter/line_defaults';
import handleLineShapeDefaults from '../scatter/line_shape_defaults';
import handleFillColorDefaults from '../scatter/fillcolor_defaults';
import handleTextDefaults from '../scatter/text_defaults';

/**
 * Supply the defaults of a scattercanvas trace. Mirrors scatter, without
 * stacking, gradients and patterns.
 *
 * @param traceIn - the user trace
 * @param traceOut - the full trace to fill
 * @param defaultColor - the trace color from the colorway
 * @param layout - the full layout
 */
export default function supplyDefaults(traceIn: any, traceOut: any, defaultColor: string, layout: any): void {
    const coerce = (attr: string, dflt?: unknown) => Lib.coerce(traceIn, traceOut, attributes, attr, dflt);

    const len = handleXYDefaults(traceIn, traceOut, layout, coerce);
    // An empty x or y array keeps the trace visible, with no points: it keeps
    // its legend item and paints nothing. A live trace that empties and gets
    // points again then stays on the canvas fast paths. A trace with no x and
    // no y at all is hidden, as in scatter (handleXYDefaults sets _length to 0
    // only when an array is there).
    if (!len && traceOut._length !== 0) traceOut.visible = false;
    if (!traceOut.visible) return;

    handlePeriodDefaults(traceIn, traceOut, layout, coerce);
    coerce('xhoverformat');
    coerce('yhoverformat');
    coerce('zorder');

    coerce('text');
    coerce('hovertext');
    coerce('mode', len < PTS_LINESONLY ? 'lines+markers' : 'lines');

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
}
