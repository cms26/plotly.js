import scatterAttrs from '../scatter/attributes';
import colorScaleAttrs from '../../components/colorscale/attributes';
import { extendFlat } from '../../lib/extend';

const scatterLineAttrs: any = scatterAttrs.line;
const scatterMarkerAttrs: any = scatterAttrs.marker;
const scatterMarkerLineAttrs: any = scatterMarkerAttrs.line;

// Every scattergl attribute exists here, so a scattergl trace converts by
// changing its type only.
const attributes = {
    x: scatterAttrs.x,
    x0: scatterAttrs.x0,
    dx: scatterAttrs.dx,
    y: scatterAttrs.y,
    y0: scatterAttrs.y0,
    dy: scatterAttrs.dy,

    xperiod: scatterAttrs.xperiod,
    yperiod: scatterAttrs.yperiod,
    xperiod0: scatterAttrs.xperiod0,
    yperiod0: scatterAttrs.yperiod0,
    xperiodalignment: scatterAttrs.xperiodalignment,
    yperiodalignment: scatterAttrs.yperiodalignment,
    xhoverformat: scatterAttrs.xhoverformat,
    yhoverformat: scatterAttrs.yhoverformat,

    text: scatterAttrs.text,
    texttemplate: scatterAttrs.texttemplate,
    texttemplatefallback: scatterAttrs.texttemplatefallback,
    hovertext: scatterAttrs.hovertext,
    hovertemplate: scatterAttrs.hovertemplate,
    hovertemplatefallback: scatterAttrs.hovertemplatefallback,
    textposition: scatterAttrs.textposition,
    textfont: scatterAttrs.textfont,

    mode: extendFlat({}, scatterAttrs.mode, {
        description: [
            'Determines the drawing mode for this scatter trace.',
            'If the provided `mode` includes *text* then the `text` elements',
            'appear at the coordinates. Otherwise, the `text` elements',
            'appear on hover.',
            'If there are less than 20 points, then the default is *lines+markers*.',
            'Otherwise, *lines*.'
        ].join(' ')
    }),

    line: {
        color: scatterLineAttrs.color,
        width: scatterLineAttrs.width,
        shape: scatterLineAttrs.shape,
        smoothing: scatterLineAttrs.smoothing,
        simplify: scatterLineAttrs.simplify,
        dash: scatterLineAttrs.dash,
        editType: 'plot'
    },

    connectgaps: scatterAttrs.connectgaps,
    cliponaxis: scatterAttrs.cliponaxis,

    fill: scatterAttrs.fill,
    fillcolor: scatterAttrs.fillcolor,

    marker: extendFlat(
        {
            symbol: scatterMarkerAttrs.symbol,
            opacity: scatterMarkerAttrs.opacity,
            angle: scatterMarkerAttrs.angle,
            size: scatterMarkerAttrs.size,
            sizeref: scatterMarkerAttrs.sizeref,
            sizemin: scatterMarkerAttrs.sizemin,
            sizemode: scatterMarkerAttrs.sizemode,
            line: extendFlat(
                {
                    width: scatterMarkerLineAttrs.width,
                    editType: 'calc'
                },
                colorScaleAttrs('marker.line', {})
            ),
            editType: 'calc'
        },
        colorScaleAttrs('marker', {})
    ),

    selected: scatterAttrs.selected,
    unselected: scatterAttrs.unselected,

    zorder: scatterAttrs.zorder
};

export default attributes;
