const Plotly = require('../../../lib/index');
const Lib = require('../../../src/lib');
const PlotSchema = require('../../../src/plot_api/plot_schema');

const createGraphDiv = require('../assets/create_graph_div');
const destroyGraphDiv = require('../assets/destroy_graph_div');

function canvasPixel(gd, x, y) {
    const canvas = gd.querySelector('canvas.canvas-layer');
    const ratio = canvas.width / gd._fullLayout.width;
    return Array.from(canvas.getContext('2d').getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data);
}

function plotCenter(gd) {
    const xa = gd._fullLayout.xaxis;
    const ya = gd._fullLayout.yaxis;
    return { x: xa._offset + xa._length / 2, y: ya._offset + ya._length / 2 };
}

describe('scattercanvas attributes', () => {
    it('accepts every scattergl attribute', () => {
        const schema = PlotSchema.get();

        function flatten(attrs, prefix, out) {
            for (const k in attrs) {
                if (k.charAt(0) === '_' || k === 'role' || k === 'editType' || k === 'description') continue;
                const v = attrs[k];
                if (!Lib.isPlainObject(v)) continue;
                if (v.valType) out.push(prefix + k);
                else flatten(v, prefix + k + '.', out);
            }
            return out;
        }

        const gl = flatten(schema.traces.scattergl.attributes, '', []);
        const canvas = flatten(schema.traces.scattercanvas.attributes, '', []);
        const missing = gl.filter((k) => canvas.indexOf(k) === -1);

        expect(missing).toEqual([]);
    });
});

describe('scattercanvas plot', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('paints traces, shapes and annotations on one canvas without SVG nodes', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 1, 2], y: [0, 1, 0], fill: 'tozeroy' }], {
            width: 400,
            height: 300,
            shapes: [{ type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1, yref: 'paper' }],
            annotations: [{ x: 1, y: 1, text: 'peak' }]
        })
            .then(() => {
                expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);
                expect(gd.querySelectorAll('.scatterlayer .trace').length).toBe(0);
                expect(gd.querySelectorAll('.shapelayer path').length).toBe(0);
                expect(gd.querySelectorAll('.annotation').length).toBe(0);
            })
            .then(done, done.fail);
    });

    it('keeps editable shapes and annotations with hover text in SVG', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }], {
            shapes: [
                { type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1, editable: true },
                { type: 'rect', x0: 1, x1: 2, y0: 0, y1: 1 }
            ],
            annotations: [
                { x: 1, y: 1, text: 'hover me', hovertext: 'details' },
                { x: 2, y: 0, text: 'plain' }
            ]
        })
            .then(() => {
                expect(gd.querySelectorAll('.shapelayer path').length).toBe(1);
                expect(gd.querySelectorAll('.annotation').length).toBe(1);
            })
            .then(done, done.fail);
    });

    it('removes the canvas when no canvas trace is left', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }])
            .then(() => {
                expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);
                return Plotly.react(gd, [{ type: 'scatter', y: [0, 1, 0] }]);
            })
            .then(() => {
                expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(0);
            })
            .then(done, done.fail);
    });
});

describe('Plotly.updateCanvas', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('updates data and calcdata and keeps a fixed range', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }], {
            yaxis: { range: [-5, 5] }
        })
            .then(() => Plotly.updateCanvas(gd, { y: [[2, 3, 2]] }, {}, [0]))
            .then(() => {
                expect(gd.data[0].y).toEqual([2, 3, 2]);
                expect(gd.calcdata[0][1].y).toBe(3);
                expect(gd._fullLayout.yaxis.range).toEqual([-5, 5]);
            })
            .then(done, done.fail);
    });

    it('autoranges again when the axis is autoranged', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }])
            .then(() => Plotly.updateCanvas(gd, { y: [[0, 100, 0]] }, {}, [0]))
            .then(() => {
                expect(gd._fullLayout.yaxis.range[1]).toBeGreaterThan(100);
            })
            .then(done, done.fail);
    });

    it('paints new shapes without SVG', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }], { width: 400, height: 300 })
            .then(() =>
                Plotly.updateCanvas(
                    gd,
                    {},
                    {
                        shapes: [
                            {
                                type: 'rect',
                                xref: 'paper',
                                yref: 'paper',
                                x0: 0,
                                x1: 1,
                                y0: 0,
                                y1: 1,
                                fillcolor: 'rgb(0, 200, 0)',
                                opacity: 1,
                                layer: 'above',
                                line: { width: 0 }
                            }
                        ]
                    }
                )
            )
            .then(() => {
                const c = plotCenter(gd);
                expect(canvasPixel(gd, c.x, c.y)).toEqual([0, 200, 0, 255]);
                expect(gd.querySelectorAll('.shapelayer path').length).toBe(0);
                expect(gd.layout.shapes.length).toBe(1);
            })
            .then(done, done.fail);
    });

    it('hands updates it cannot apply to Plotly.update', (done) => {
        Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }])
            .then(() => Plotly.updateCanvas(gd, { 'line.color': ['red'] }, { title: { text: 'T' } }, [0]))
            .then(() => {
                expect(gd._fullData[0].line.color).toBe('red');
                expect(gd._fullLayout.title.text).toBe('T');
            })
            .then(done, done.fail);
    });

    it('hands other trace types to Plotly.update', (done) => {
        Plotly.newPlot(gd, [{ type: 'scatter', y: [0, 1, 0] }])
            .then(() => Plotly.updateCanvas(gd, { y: [[3, 2, 1]] }, {}, [0]))
            .then(() => {
                expect(gd.calcdata[0][0].y).toBe(3);
            })
            .then(done, done.fail);
    });
});
