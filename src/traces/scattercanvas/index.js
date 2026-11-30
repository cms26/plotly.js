'use strict';

const scatter = require('../scatter');
const canvasLayer = require('../../plots/cartesian/canvas_layer');
const lazy = require('./lazy');

module.exports = {
    moduleType: 'trace',
    name: 'scattercanvas',
    basePlotModule: require('../../plots/cartesian'),
    categories: ['cartesian', 'canvas', 'symbols', 'errorBarsOK', 'showLegend', 'scatter-like'],

    attributes: require('./attributes').default,
    supplyDefaults: require('./defaults').default,
    calc: scatter.calc,
    arraysToCalcdata: scatter.arraysToCalcdata,
    colorbar: scatter.colorbar,
    formatLabels: scatter.formatLabels,
    plot: require('./plot').default,
    style: (gd) => canvasLayer.requestRepaint(gd),
    styleOnSelect: (gd) => canvasLayer.repaint(gd),
    // lazy calcdata (lines-only traces on the fast path) becomes full calcdata on demand
    hoverPoints: (pointData, xval, yval, hovermode, opts) => {
        pointData.cd = lazy.materialize(pointData.cd);
        return scatter.hoverPoints(pointData, xval, yval, hovermode, opts);
    },
    selectPoints: (searchInfo, selectionTester) => {
        searchInfo.cd = lazy.materialize(searchInfo.cd);
        return scatter.selectPoints(searchInfo, selectionTester);
    },

    meta: {
        hrName: 'scatter_canvas',
        description: [
            'The data visualized as scatter points or lines is set in `x` and `y`,',
            'painted on a 2D canvas instead of SVG elements.',
            'Use it for plots that redraw often, together with `Plotly.updateCanvas`.',
            'On figures that contain this trace type, plotly paints the shapes and annotations',
            'that the user cannot edit onto the same canvas.'
        ].join(' ')
    }
};
