'use strict';

const heatmap = require('../heatmap');
const canvasLayer = require('../../plots/cartesian/canvas_layer');

module.exports = {
    moduleType: 'trace',
    name: 'heatmapcanvas',
    basePlotModule: require('../../plots/cartesian'),
    categories: ['cartesian', 'canvas', '2dMap', 'showLegend'],

    attributes: require('./attributes').default,
    supplyDefaults: require('./defaults').default,
    calc: require('./calc').default,
    plot: require('./plot').default,
    colorbar: heatmap.colorbar,
    style: (gd) => canvasLayer.requestRepaint(gd),
    hoverPoints: require('./hover').default,

    meta: {
        description: [
            'A heatmap painted on a 2D canvas instead of an SVG image.',
            'It takes the same attributes as `heatmap`.',
            'Plotly colors each z cell once, through a color lookup table, and keeps the result.',
            'Zoom and pan redraw it without coloring it again.',
            'Use `Plotly.extendCanvas` to append rows for waterfall and spectrogram plots:',
            'it colors the new rows only.'
        ].join(' ')
    }
};
