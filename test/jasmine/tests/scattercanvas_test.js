const Plotly = require('../../../lib/index');
const Lib = require('../../../src/lib');
const Registry = require('../../../src/registry');
const Axes = require('../../../src/plots/cartesian/axes');
const Drawing = require('../../../src/components/drawing');
const PlotSchema = require('../../../src/plot_api/plot_schema');
const supplyAllDefaults = require('../assets/supply_defaults');
const text = require('../../../src/plots/cartesian/canvas_layer/text');
const { dashArray } = require('../../../src/plots/cartesian/canvas_layer/draw_traces');
const canvasLayer = require('../../../src/plots/cartesian/canvas_layer');

const createGraphDiv = require('../assets/create_graph_div');
const destroyGraphDiv = require('../assets/destroy_graph_div');
const mouseEvent = require('../assets/mouse_event');
const delay = require('../assets/delay');

const RED = [255, 0, 0, 255];
const GREEN = [0, 128, 0, 255];
const BLUE = [0, 0, 255, 255];
const BLANK = [0, 0, 0, 0];

// layout used by the pixel tests: fixed ranges, no grid
function pixelLayout(extra) {
    return Lib.extendDeep(
        {
            width: 400,
            height: 300,
            margin: { l: 50, r: 50, t: 50, b: 50 },
            showlegend: false,
            xaxis: { range: [0, 10], showgrid: false, zeroline: false },
            yaxis: { range: [0, 10], showgrid: false, zeroline: false }
        },
        extra || {}
    );
}

function readPixel(gd, x, y) {
    canvasLayer.flush(gd);
    const canvas = gd.querySelector('canvas.canvas-layer');
    const ratio = canvas.width / gd._fullLayout.width;
    return Array.from(canvas.getContext('2d').getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data);
}

// pixel position of a data point, in figure coordinates
function dataToPx(gd, x, y, xaxis, yaxis) {
    const xa = gd._fullLayout[xaxis || 'xaxis'];
    const ya = gd._fullLayout[yaxis || 'yaxis'];
    return [xa._offset + xa.c2p(x), ya._offset + ya.c2p(y)];
}

function dataPixel(gd, x, y, xaxis, yaxis) {
    const p = dataToPx(gd, x, y, xaxis, yaxis);
    return readPixel(gd, p[0], p[1]);
}

function clientPos(gd, x, y) {
    const r = gd.getBoundingClientRect();
    return [r.left + x, r.top + y];
}

// mouse events straight to the main drag rectangle, as the scattergl select suite does
function dragPath(gd, path, opts) {
    const el = gd.querySelector('rect.nsewdrag');
    const evtOpts = { element: el };
    const r = gd.getBoundingClientRect();
    const pts = path.map((p) => [r.left + p[0], r.top + p[1]]);

    Lib.clearThrottle();
    mouseEvent('mousemove', pts[0][0], pts[0][1], evtOpts);
    mouseEvent('mousedown', pts[0][0], pts[0][1], evtOpts);
    for (let i = 1; i < pts.length; i++) {
        Lib.clearThrottle();
        mouseEvent('mousemove', pts[i][0], pts[i][1], evtOpts);
    }
    if (!(opts && opts.noRelease)) {
        const last = pts[pts.length - 1];
        mouseEvent('mouseup', last[0], last[1], evtOpts);
    }
    return pts[pts.length - 1];
}

function expectColor(actual, expected, msg) {
    for (let i = 0; i < 4; i++) {
        expect(Math.abs(actual[i] - expected[i])).toBeLessThan(8, (msg || '') + ' channel ' + i + ': ' + actual);
    }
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

    it('has no stacking or pattern attributes that it cannot draw', () => {
        const attrs = PlotSchema.get().traces.scattercanvas.attributes;
        expect(attrs.stackgroup).toBeUndefined();
        expect(attrs.fillpattern).toBeUndefined();
        expect(attrs.fillgradient).toBeUndefined();
        expect(attrs.marker.gradient).toBeUndefined();
    });

    it('is registered as a cartesian, canvas, scatter-like trace with error bars', () => {
        ['cartesian', 'canvas', 'scatter-like', 'errorBarsOK', 'showLegend', 'symbols'].forEach((cat) => {
            expect(Registry.traceIs('scattercanvas', cat)).toBe(true, cat);
        });
        expect(Registry.traceIs('scattercanvas', 'svg')).toBe(false);
        expect(Registry.traceIs('scattercanvas', 'gl')).toBe(false);
    });
});

describe('scattercanvas defaults', () => {
    function fullTrace(trace, layout) {
        const gd = { data: [Lib.extendFlat({ type: 'scattercanvas' }, trace)], layout: layout || {} };
        supplyAllDefaults(gd);
        return gd._fullData[0];
    }

    it('uses lines+markers below 20 points and lines from 20 points', () => {
        expect(fullTrace({ y: [1, 2, 3] }).mode).toBe('lines+markers');
        expect(fullTrace({ y: new Array(20).fill(1) }).mode).toBe('lines');
    });

    it('hides a trace without data', () => {
        expect(fullTrace({}).visible).toBe(false);
    });

    it('keeps a trace with an empty array visible, with no points', () => {
        const trace = fullTrace({ y: [] });
        expect(trace.visible).toBe(true);
        expect(trace._length).toBe(0);
    });

    it('always hovers on points', () => {
        expect(fullTrace({ y: [1, 2], fill: 'toself' }).hoveron).toBe('points');
    });

    it('coerces text attributes only in text mode', () => {
        const withText = fullTrace({ y: [1, 2], mode: 'text', text: ['a', 'b'] });
        expect(withText.textposition).toBe('middle center');
        expect(withText.textfont).toBeDefined();

        const noText = fullTrace({ y: [1, 2], mode: 'lines', text: ['a', 'b'] });
        expect(noText.textposition).toBeUndefined();
    });

    it('coerces error bars and fill colors like scatter', () => {
        const trace = fullTrace({ y: [1, 2], fill: 'tozeroy', line: { color: 'red' }, error_y: { value: 1 } });
        expect(trace.error_y.visible).toBe(true);
        expect(trace.error_y.color).toBe('red');
        expect(trace.fillcolor).toBe('rgba(255, 0, 0, 0.5)');
    });

    it('matches scatter defaults for the shared attributes', () => {
        const input = {
            x: [1, 2, 3],
            y: [3, 1, 2],
            mode: 'lines+markers+text',
            text: ['a', 'b', 'c'],
            line: { shape: 'hv', dash: 'dot', width: 3 },
            marker: { size: [5, 6, 7], color: [1, 2, 3], colorscale: 'Viridis', symbol: 'square' },
            fill: 'tonexty'
        };
        const canvas = fullTrace(Lib.extendDeep({}, input));
        const gd = { data: [Lib.extendFlat({ type: 'scatter' }, Lib.extendDeep({}, input))], layout: {} };
        supplyAllDefaults(gd);
        const svg = gd._fullData[0];

        ['mode', 'fill', 'fillcolor', 'textposition', 'cliponaxis', 'connectgaps'].forEach((k) => {
            expect(canvas[k]).toEqual(svg[k], k);
        });
        ['color', 'width', 'dash', 'shape'].forEach((k) => {
            expect(canvas.line[k]).toEqual(svg.line[k], 'line.' + k);
        });
        ['symbol', 'opacity', 'colorscale', 'cmin', 'cmax'].forEach((k) => {
            expect(canvas.marker[k]).toEqual(svg.marker[k], 'marker.' + k);
        });
    });
});

describe('scattercanvas text helper', () => {
    it('splits lines on <br> and styles <b> and <i> runs', () => {
        const lines = text.toLines('a <b>bold</b><br>x<i>it</i><BR/>last');
        expect(lines.length).toBe(3);
        expect(lines[0]).toEqual([
            { text: 'a ', bold: false, italic: false },
            { text: 'bold', bold: true, italic: false }
        ]);
        expect(lines[1]).toEqual([
            { text: 'x', bold: false, italic: false },
            { text: 'it', bold: false, italic: true }
        ]);
        expect(lines[2]).toEqual([{ text: 'last', bold: false, italic: false }]);
    });

    it('drops other tags, keeps their text and decodes entities', () => {
        const lines = text.toLines('<span style="color:red">a&amp;b</span><sup>2</sup> &lt;3');
        expect(lines[0].map((r) => r.text).join('')).toBe('a&b2 <3');
    });

    it('keeps a lone < as text', () => {
        expect(
            text
                .toLines('a < b')[0]
                .map((r) => r.text)
                .join('')
        ).toBe('a < b');
    });

    it('handles empty and numeric input', () => {
        expect(text.toLines(undefined)).toEqual([[]]);
        expect(text.toLines(0)[0][0].text).toBe('0');
    });

    it('builds CSS font strings', () => {
        const font = { family: 'Arial', size: 12 };
        expect(text.fontString(font)).toBe('12px Arial');
        expect(text.fontString(font, true, true)).toBe('italic bold 12px Arial');
        expect(text.fontString({ family: 'Arial', size: 10, weight: 600, variant: 'small-caps' })).toBe(
            'small-caps 600 10px Arial'
        );
    });

    it('measures lines with SVG line spacing, and bold text wider', () => {
        const font = { family: 'Arial', size: 20 };
        const one = text.measure('Hello', font);
        const two = text.measure('Hello<br>Hello', font);
        const bold = text.measure('<b>Hello</b>', font);

        expect(one.width).toBeGreaterThan(0);
        expect(two.height - one.height).toBeCloseTo(1.3 * 20, 5);
        expect(two.lineWidths.length).toBe(2);
        expect(bold.width).toBeGreaterThan(one.width);
    });

    it('converts plotly dashes to canvas dash arrays', () => {
        expect(dashArray('solid', 2)).toEqual([]);
        expect(dashArray('dot', 2)).toEqual([3, 3]);
        expect(dashArray('dash', 4)).toEqual([12, 12]);
        expect(dashArray('dashdot', 1)).toEqual([9, 3, 3, 3]);
        expect(dashArray('5px,10px', 1)).toEqual([5, 10]);
    });
});

describe('Drawing.textPointOffset', () => {
    it('places text beside the marker as SVG scatter does', () => {
        const top = Drawing.textPointOffset('top center', 10, 4, 1);
        expect(top.anchor).toBe('middle');
        expect(top.dx).toBe(0);
        expect(top.dy).toBeCloseTo(10 * 0.75 - (4 / 0.8 + 1) - 10, 5);

        const right = Drawing.textPointOffset('middle right', 10, 0, 1);
        expect(right.anchor).toBe('start');
        expect(right.dx).toBe(0);
        expect(right.dy).toBeCloseTo(10 * 0.75 - 5, 5);

        const left = Drawing.textPointOffset('bottom left', 10, 4, 2);
        expect(left.anchor).toBe('end');
        expect(left.dx).toBeCloseTo(-(4 / 0.8 + 1), 5);
        expect(left.dy).toBeCloseTo(10 * 0.75 + (4 / 0.8 + 1), 5);
    });
});

describe('scattercanvas canvas layer', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('paints traces, shapes and annotations on one canvas without SVG nodes', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 1, 2], y: [0, 1, 0], fill: 'tozeroy' }], {
            width: 400,
            height: 300,
            shapes: [{ type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1, yref: 'paper' }],
            annotations: [{ x: 1, y: 1, text: 'peak' }]
        });

        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);
        expect(gd.querySelectorAll('.scatterlayer .trace').length).toBe(0);
        expect(gd.querySelectorAll('.shapelayer path').length).toBe(0);
        expect(gd.querySelectorAll('.annotation').length).toBe(0);
    });

    it('sizes the canvas to the figure and the device pixel ratio', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1] }], { width: 420, height: 310 });
        const canvas = gd.querySelector('canvas.canvas-layer');
        const ratio = Math.max(1, window.devicePixelRatio || 1);

        expect(canvas.style.width).toBe('420px');
        expect(canvas.style.height).toBe('310px');
        expect(canvas.width).toBe(Math.round(420 * ratio));
        expect(canvas.height).toBe(Math.round(310 * ratio));

        await Plotly.relayout(gd, { width: 500 });
        expect(gd.querySelector('canvas.canvas-layer').style.width).toBe('500px');
    });

    it('keeps SVG traces in SVG next to canvas traces', async () => {
        await Plotly.newPlot(gd, [
            { type: 'scattercanvas', y: [0, 1] },
            { type: 'scatter', y: [1, 0] }
        ]);
        expect(gd.querySelectorAll('.scatterlayer .trace').length).toBe(1);
        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);
    });

    it('keeps editable shapes and annotations that need events in SVG', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }], {
            shapes: [
                { type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1, editable: true },
                { type: 'rect', x0: 1, x1: 2, y0: 0, y1: 1 }
            ],
            annotations: [
                { x: 1, y: 1, text: 'hover me', hovertext: 'details' },
                { x: 1, y: 0.5, text: 'click me', captureevents: true },
                { x: 1, y: 0.2, text: '<a href="https://plotly.com">link</a>' },
                { x: 2, y: 0, text: 'plain' }
            ]
        });

        expect(gd.querySelectorAll('.shapelayer path').length).toBe(1);
        expect(gd.querySelectorAll('.annotation').length).toBe(3);
    });

    it('keeps all shapes and annotations in SVG with config editable', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', y: [0, 1, 0] }],
            {
                shapes: [{ type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1 }],
                annotations: [{ x: 1, y: 1, text: 'a' }]
            },
            { editable: true }
        );

        expect(gd.querySelectorAll('.shapelayer path').length).toBe(1);
        expect(gd.querySelectorAll('.annotation').length).toBe(1);
    });

    it('does not use the canvas on figures without canvas traces', async () => {
        await Plotly.newPlot(gd, [{ type: 'scatter', y: [0, 1, 0] }], {
            shapes: [{ type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1 }],
            annotations: [{ x: 1, y: 1, text: 'a' }]
        });

        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(0);
        expect(gd.querySelectorAll('.shapelayer path').length).toBe(1);
        expect(gd.querySelectorAll('.annotation').length).toBe(1);
    });

    it('removes the canvas and moves shapes back to SVG when no canvas trace is left', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }], {
            shapes: [{ type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1 }]
        });
        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);

        await Plotly.react(gd, [{ type: 'scatter', y: [0, 1, 0] }], gd.layout);
        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(0);
        expect(gd.querySelectorAll('.shapelayer path').length).toBe(1);
    });

    it('switches between scatter and scattercanvas with Plotly.react', async () => {
        const data = [{ type: 'scattercanvas', y: [0, 1, 0], line: { color: 'red' } }];
        await Plotly.newPlot(gd, data);
        data[0].type = 'scatter';
        await Plotly.react(gd, data);
        data[0].type = 'scattercanvas';
        await Plotly.react(gd, data);

        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);
        expect(gd.querySelectorAll('.scatterlayer .trace').length).toBe(0);
    });
});

describe('scattercanvas painting', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('paints lines', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [5, 5], mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 5), RED, 'line');
        expectColor(dataPixel(gd, 5, 8), BLANK, 'above line');
    });

    it('clips lines to the plot area', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [-5, 15], y: [5, 5], mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout()
        );
        const xa = gd._fullLayout.xaxis;
        const y = dataToPx(gd, 0, 5)[1];
        expectColor(readPixel(gd, xa._offset + 10, y), RED, 'inside');
        expectColor(readPixel(gd, xa._offset - 10, y), BLANK, 'left of plot area');
    });

    it('paints step lines through the corners', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [2, 8],
                    y: [2, 8],
                    mode: 'lines',
                    line: { shape: 'hv', color: 'red', width: 6 }
                }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 8, 2), RED, 'corner of hv');
        expectColor(dataPixel(gd, 2, 8), BLANK, 'corner of vh');
    });

    it('leaves gaps unless connectgaps is set', async () => {
        const trace = {
            type: 'scattercanvas',
            x: [0, 2, 4, 6, 8],
            y: [5, 5, null, 5, 5],
            mode: 'lines',
            line: { color: 'red', width: 6 }
        };
        await Plotly.newPlot(gd, [trace], pixelLayout());
        expectColor(dataPixel(gd, 4, 5), BLANK, 'gap');

        await Plotly.restyle(gd, { connectgaps: true });
        expectColor(dataPixel(gd, 4, 5), RED, 'connected gap');
    });

    it('paints dashed lines with gaps', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [5, 5],
                    mode: 'lines',
                    line: { color: 'red', width: 4, dash: 'dash' }
                }
            ],
            pixelLayout()
        );
        const p0 = dataToPx(gd, 0, 5);
        let painted = 0;
        let blank = 0;
        for (let i = 0; i < 60; i++) {
            const a = readPixel(gd, p0[0] + i + 0.5, p0[1])[3];
            if (a > 200) painted++;
            else if (a < 20) blank++;
        }
        expect(painted).toBeGreaterThan(10);
        expect(blank).toBeGreaterThan(10);
    });

    it('fills to zero', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [6, 6],
                    mode: 'lines',
                    fill: 'tozeroy',
                    fillcolor: 'blue',
                    line: { width: 0 }
                }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 3), BLUE, 'under the line');
        expectColor(dataPixel(gd, 5, 8), BLANK, 'above the line');
    });

    it('fills to the next trace, not to zero', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', x: [0, 10], y: [3, 3], mode: 'lines', line: { width: 0 } },
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [7, 7],
                    mode: 'lines',
                    fill: 'tonexty',
                    fillcolor: 'blue',
                    line: { width: 0 }
                }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 5), BLUE, 'between the traces');
        expectColor(dataPixel(gd, 5, 1.5), BLANK, 'under the lower trace');
    });

    it('paints the tonexty fill under the line of the trace it fills to', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', x: [0, 10], y: [3, 3], mode: 'lines', line: { color: 'red', width: 8 } },
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [7, 7],
                    mode: 'lines',
                    fill: 'tonexty',
                    fillcolor: 'blue',
                    line: { width: 0 }
                }
            ],
            pixelLayout()
        );
        // just inside the fill side of the red line
        const p = dataToPx(gd, 5, 3);
        expectColor(readPixel(gd, p[0], p[1] - 2), RED, 'line over fill');
    });

    it('fills a closed shape with toself', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [2, 8, 8, 2],
                    y: [2, 2, 8, 8],
                    mode: 'lines',
                    fill: 'toself',
                    fillcolor: 'blue',
                    line: { width: 0 }
                }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 5), BLUE, 'inside');
        expectColor(dataPixel(gd, 9, 9), BLANK, 'outside');
    });

    it('paints markers with array colors and sizes', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [2, 5, 8],
                    y: [5, 5, 5],
                    mode: 'markers',
                    marker: { color: ['red', 'green', 'blue'], size: [20, 20, 4], opacity: 1 }
                }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 2, 5), RED);
        expectColor(dataPixel(gd, 5, 5), GREEN);
        const p = dataToPx(gd, 8, 5);
        expectColor(readPixel(gd, p[0] + 6, p[1]), BLANK, 'small marker radius');
    });

    it('leaves open markers empty in the middle', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [5],
                    y: [5],
                    mode: 'markers',
                    marker: { color: 'red', size: 30, symbol: 'square-open', line: { width: 2 } }
                }
            ],
            pixelLayout()
        );
        const p = dataToPx(gd, 5, 5);
        expectColor(readPixel(gd, p[0], p[1]), BLANK, 'center');
        expectColor(readPixel(gd, p[0] + 15, p[1]), RED, 'edge');
    });

    it('sets the marker radius that hover uses', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [1, 2], y: [1, 2], mode: 'markers', marker: { size: [10, 30] } }],
            pixelLayout()
        );
        canvasLayer.flush(gd);
        expect(gd.calcdata[0][0].mrc).toBe(5);
        expect(gd.calcdata[0][1].mrc).toBe(15);
    });

    it('hides markers outside the axes unless cliponaxis is false', async () => {
        const trace = { type: 'scattercanvas', x: [10], y: [5], mode: 'markers', marker: { color: 'red', size: 30 } };
        await Plotly.newPlot(gd, [trace], pixelLayout());
        const p = dataToPx(gd, 10, 5);
        expectColor(readPixel(gd, p[0] + 8, p[1]), BLANK, 'clipped');

        await Plotly.restyle(gd, { cliponaxis: false });
        expectColor(readPixel(gd, p[0] + 8, p[1]), RED, 'not clipped');
    });

    it('applies the trace opacity', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [5, 5],
                    mode: 'lines',
                    opacity: 0.5,
                    line: { color: 'red', width: 6 }
                }
            ],
            pixelLayout()
        );
        const px = dataPixel(gd, 5, 5);
        expect(px[3]).toBeGreaterThan(110);
        expect(px[3]).toBeLessThan(145);
    });

    it('paints nothing for legendonly traces', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [5, 5], mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout()
        );
        await Plotly.restyle(gd, { visible: 'legendonly' });
        expectColor(dataPixel(gd, 5, 5), BLANK);
    });

    it('paints traces in zorder', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [5, 5],
                    mode: 'lines',
                    zorder: 1,
                    line: { color: 'red', width: 10 }
                },
                { type: 'scattercanvas', x: [0, 10], y: [5, 5], mode: 'lines', line: { color: 'blue', width: 10 } }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 5), RED);
    });

    it('paints y error bars', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [5],
                    y: [5],
                    mode: 'markers',
                    marker: { size: 2, color: 'blue' },
                    error_y: { type: 'constant', value: 3, color: 'red', thickness: 4, width: 6 }
                }
            ],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 6.5), RED, 'bar');
        expectColor(dataPixel(gd, 5, 9), BLANK, 'beyond the hat');
    });

    it('paints point text', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [5],
                    y: [5],
                    mode: 'text',
                    text: ['WWWW'],
                    textfont: { size: 30, color: 'red' }
                }
            ],
            pixelLayout()
        );
        const p = dataToPx(gd, 5, 5);
        let painted = 0;
        for (let dx = -30; dx <= 30; dx += 2) {
            if (readPixel(gd, p[0] + dx, p[1])[3] > 100) painted++;
        }
        expect(painted).toBeGreaterThan(5);
    });

    it('paints traces on several subplots', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', x: [0, 10], y: [5, 5], mode: 'lines', line: { color: 'red', width: 6 } },
                {
                    type: 'scattercanvas',
                    x: [0, 10],
                    y: [5, 5],
                    mode: 'lines',
                    xaxis: 'x2',
                    yaxis: 'y2',
                    line: { color: 'blue', width: 6 }
                }
            ],
            pixelLayout({
                xaxis: { domain: [0, 0.45] },
                xaxis2: { domain: [0.55, 1], range: [0, 10], anchor: 'y2' },
                yaxis2: { range: [0, 10], anchor: 'x2' }
            })
        );
        expectColor(dataPixel(gd, 5, 5), RED);
        expectColor(dataPixel(gd, 5, 5, 'xaxis2', 'yaxis2'), BLUE);
    });

    it('paints shapes below and above the traces', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [5, 5], mode: 'lines', line: { color: 'red', width: 10 } }],
            pixelLayout({
                shapes: [
                    {
                        type: 'rect',
                        x0: 1,
                        x1: 3,
                        y0: 0,
                        y1: 10,
                        fillcolor: 'blue',
                        opacity: 1,
                        layer: 'below',
                        line: { width: 0 }
                    },
                    {
                        type: 'rect',
                        x0: 7,
                        x1: 9,
                        y0: 0,
                        y1: 10,
                        fillcolor: 'green',
                        opacity: 1,
                        layer: 'above',
                        line: { width: 0 }
                    }
                ]
            })
        );
        expectColor(dataPixel(gd, 2, 5), RED, 'line over the below shape');
        expectColor(dataPixel(gd, 2, 8), BLUE, 'below shape');
        expectColor(dataPixel(gd, 8, 5), GREEN, 'above shape over the line');
    });

    it('clips data shapes to their subplot but not paper shapes', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [5, 5] }],
            pixelLayout({
                shapes: [
                    {
                        type: 'rect',
                        x0: -5,
                        x1: 2,
                        y0: 4,
                        y1: 6,
                        fillcolor: 'blue',
                        opacity: 1,
                        layer: 'above',
                        line: { width: 0 }
                    },
                    {
                        type: 'rect',
                        xref: 'paper',
                        yref: 'paper',
                        x0: 1.02,
                        x1: 1.2,
                        y0: 0,
                        y1: 1,
                        fillcolor: 'green',
                        opacity: 1,
                        line: { width: 0 }
                    }
                ]
            })
        );
        const xa = gd._fullLayout.xaxis;
        const y = dataToPx(gd, 0, 5)[1];
        expectColor(readPixel(gd, xa._offset + 5, y), BLUE, 'inside the plot');
        expectColor(readPixel(gd, xa._offset - 5, y), BLANK, 'clipped');
        expectColor(readPixel(gd, xa._offset + xa._length + 15, y), GREEN, 'paper shape outside the plot');
    });

    it('paints shape outlines and shape labels', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [0, 10], mode: 'markers', marker: { size: 1 } }],
            pixelLayout({
                shapes: [
                    {
                        type: 'rect',
                        x0: 2,
                        x1: 8,
                        y0: 2,
                        y1: 8,
                        fillcolor: 'rgba(0,0,0,0)',
                        line: { color: 'red', width: 4 },
                        label: { text: 'WWWW', font: { size: 30, color: 'blue' } }
                    }
                ]
            })
        );
        expectColor(dataPixel(gd, 2, 5), RED, 'rect edge');

        const p = dataToPx(gd, 5, 5);
        let blue = 0;
        for (let dx = -30; dx <= 30; dx += 2) {
            const c = readPixel(gd, p[0] + dx, p[1]);
            if (c[2] > 150 && c[0] < 100 && c[3] > 100) blue++;
        }
        expect(blue).toBeGreaterThan(5);
    });

    it('paints annotation boxes and arrows', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [0, 10], mode: 'markers', marker: { size: 1 } }],
            pixelLayout({
                annotations: [
                    {
                        x: 5,
                        y: 5,
                        ax: 0,
                        ay: -60,
                        text: '            ',
                        bgcolor: 'green',
                        arrowcolor: 'red',
                        arrowwidth: 4,
                        arrowhead: 0
                    }
                ]
            })
        );
        const p = dataToPx(gd, 5, 5);
        expectColor(readPixel(gd, p[0], p[1] - 25), RED, 'arrow');
        expectColor(readPixel(gd, p[0], p[1] - 60), GREEN, 'text box');
    });

    it('does not paint off-screen annotations', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [0, 10], mode: 'markers', marker: { size: 1 } }],
            pixelLayout({ annotations: [{ x: 50, y: 5, text: 'far', showarrow: false, bgcolor: 'green' }] })
        );
        canvasLayer.flush(gd);
        const canvas = gd.querySelector('canvas.canvas-layer');
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let green = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 1] > 100 && pixels[i] < 50 && pixels[i + 3] > 200) green++;
        }
        expect(green).toBe(0);
    });

    it('includes annotation size in autorange like SVG annotations do', async () => {
        const layout = { annotations: [{ x: 10, y: 5, text: 'a long annotation text', showarrow: false }] };
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 10], y: [0, 10] }], Lib.extendDeep({}, layout));
        const canvasRange = gd._fullLayout.xaxis.range.slice();

        Plotly.purge(gd);
        await Plotly.newPlot(gd, [{ type: 'scatter', x: [0, 10], y: [0, 10] }], Lib.extendDeep({}, layout));
        const svgRange = gd._fullLayout.xaxis.range.slice();

        expect(canvasRange[1]).toBeGreaterThan(10.5);
        expect(canvasRange[1]).toBeCloseTo(svgRange[1], 0);
    });

    it('includes the canvas in Plotly.toImage', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [5, 5] }],
            pixelLayout({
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
            })
        );
        const url = await Plotly.toImage(gd, { format: 'png', width: 400, height: 300 });
        const img = new Image();
        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = url;
        });
        const c = document.createElement('canvas');
        c.width = 400;
        c.height = 300;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        expectColor(Array.from(ctx.getImageData(200, 150, 1, 1).data), [0, 200, 0, 255]);
    });
});

describe('scattercanvas interactions', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('emits hover events with the scatter point data', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', name: 'psd', x: [1, 5, 9], y: [2, 8, 3], customdata: ['a', 'b', 'c'] }],
            pixelLayout()
        );
        let eventData = null;
        gd.on('plotly_hover', (d) => {
            eventData = d;
        });

        const p = dataToPx(gd, 5, 8);
        const c = clientPos(gd, p[0], p[1]);
        mouseEvent('mousemove', c[0], c[1]);
        await delay(50)();

        expect(eventData).not.toBeNull();
        const pt = eventData.points[0];
        expect(pt.data.type).toBe('scattercanvas');
        expect(pt.pointNumber).toBe(1);
        expect(pt.x).toBe(5);
        expect(pt.y).toBe(8);
        expect(pt.customdata).toBe('b');
        expect(gd.querySelectorAll('.hoverlayer .hovertext').length).toBe(1);
    });

    it('hovers like scatter in x unified mode', async () => {
        const fig = (type) => [
            { type, name: 'a', x: [1, 2, 3], y: [1, 2, 3] },
            { type, name: 'b', x: [1, 2, 3], y: [3, 2, 1] }
        ];
        await Plotly.newPlot(gd, fig('scattercanvas'), pixelLayout({ hovermode: 'x unified' }));
        Plotly.Fx.hover(gd, { xval: 2 }, 'xy');
        const canvasHover = gd._hoverdata.map((d) => [d.curveNumber, d.pointNumber]);

        Plotly.purge(gd);
        await Plotly.newPlot(gd, fig('scatter'), pixelLayout({ hovermode: 'x unified' }));
        Plotly.Fx.hover(gd, { xval: 2 }, 'xy');
        const svgHover = gd._hoverdata.map((d) => [d.curveNumber, d.pointNumber]);

        expect(canvasHover).toEqual(svgHover);
    });

    it('selects points with a box and dims the unselected markers', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [2, 8], y: [5, 5], mode: 'markers', marker: { color: 'red', size: 20 } }],
            pixelLayout({ dragmode: 'select' })
        );
        let selected = null;
        gd.on('plotly_selected', (d) => {
            selected = d;
        });

        const a = dataToPx(gd, 1, 7);
        const b = dataToPx(gd, 4, 3);
        dragPath(gd, [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]);
        await delay(100)();

        expect(selected.points.length).toBe(1);
        expect(selected.points[0].pointNumber).toBe(0);
        expect(gd.calcdata[0][0].selected).toBe(1);
        expect(gd.calcdata[0][1].selected).toBe(0);

        expect(dataPixel(gd, 2, 5)[3]).toBeGreaterThan(240);
        expect(dataPixel(gd, 8, 5)[3]).toBeLessThan(100);
    });

    it('repaints during a pan and keeps the new range', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [5, 5], y: [0, 10], mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout({ dragmode: 'pan' })
        );
        const xa = gd._fullLayout.xaxis;
        const start = dataToPx(gd, 5, 5);
        const shift = xa._length / 5; // 2 x units
        const path = [0, 1, 2, 3, 4].map((i) => [start[0] + (i * shift) / 4, start[1]]);
        const last = dragPath(gd, path, { noRelease: true });

        // the line has moved on the canvas before the drag ends
        expectColor(readPixel(gd, start[0] + shift, start[1]), RED, 'mid-drag');
        expectColor(readPixel(gd, start[0], start[1]), BLANK, 'old position mid-drag');

        mouseEvent('mouseup', last[0], last[1], { element: gd.querySelector('rect.nsewdrag') });
        await delay(100)();

        expect(gd._fullLayout.xaxis.range[0]).toBeCloseTo(-2, 1);
        expect(gd._fullLayout.xaxis.range[1]).toBeCloseTo(8, 1);
        expectColor(readPixel(gd, start[0] + shift, start[1]), RED, 'after drag');
    });

    it('zooms with a box', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [0, 10] }],
            pixelLayout({ dragmode: 'zoom' })
        );
        const a = dataToPx(gd, 2, 8);
        const b = dataToPx(gd, 6, 2);
        dragPath(gd, [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]);
        await delay(100)();

        expect(gd._fullLayout.xaxis.range[0]).toBeCloseTo(2, 0);
        expect(gd._fullLayout.xaxis.range[1]).toBeCloseTo(6, 0);
    });

    it('hides a trace from a legend click', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', x: [0, 10], y: [5, 5], mode: 'lines', line: { color: 'red', width: 6 } },
                { type: 'scattercanvas', x: [0, 10], y: [2, 2], mode: 'lines', line: { color: 'blue', width: 6 } }
            ],
            pixelLayout({ showlegend: true })
        );
        expect(gd.querySelectorAll('.legend .traces').length).toBe(2);

        // as the legend suite clicks: mousedown and mouseup on the toggle, then wait out the double-click delay
        const item = gd.querySelectorAll('rect.legendtoggle')[0];
        item.dispatchEvent(new MouseEvent('mousedown'));
        item.dispatchEvent(new MouseEvent('mouseup'));
        await delay(gd._context.doubleClickDelay + 50)();

        expect(gd._fullData[0].visible).toBe('legendonly');
        expectColor(dataPixel(gd, 5, 5), BLANK, 'hidden trace');
        expectColor(dataPixel(gd, 5, 2), BLUE, 'other trace');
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

    // counts the calls that went to Plotly.update
    function spyFallback() {
        const call = Registry.call;
        const spy = spyOn(Registry, 'call').and.callFake(function () {
            return call.apply(Registry, arguments);
        });
        return () => spy.calls.allArgs().filter((args) => args[0] === 'update').length;
    }

    it('updates data and calcdata, keeps a fixed range and repaints', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [2, 2], mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout()
        );
        const fallbacks = spyFallback();
        const drawSpy = spyOn(Axes, 'draw').and.callThrough();

        await Plotly.updateCanvas(gd, { y: [[8, 8]] }, {}, [0]);

        expect(gd.data[0].y).toEqual([8, 8]);
        expect(gd._fullData[0].y).toEqual([8, 8]);
        // a lines-only trace keeps its coordinate arrays instead of one object per point
        expect(gd.calcdata[0].length).toBe(1);
        expect(gd.calcdata[0][0]._canvasLines.ys[1]).toBe(8);
        expect(gd._fullLayout.yaxis.range).toEqual([0, 10]);
        expect(drawSpy).not.toHaveBeenCalled();
        expect(fallbacks()).toBe(0);

        expectColor(dataPixel(gd, 5, 8), RED, 'new position');
        expectColor(dataPixel(gd, 5, 2), BLANK, 'old position');
    });

    it('keeps the full items of shapes and annotations equal to the old ones', async () => {
        const band = () => ({ type: 'rect', xref: 'x', yref: 'y', x0: 1, x1: 2, y0: -30, y1: -20, fillcolor: 'red' });
        const label = (text) => ({ x: 5, y: 5, xref: 'x', yref: 'y', text });
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 10], y: [0, 10], mode: 'lines' }], {
            width: 400,
            height: 300,
            shapes: [band()],
            annotations: [label('a'), label('b')]
        });
        const oldShape = gd._fullLayout.shapes[0];
        const oldAnns = gd._fullLayout.annotations.slice();
        const fallbacks = spyFallback();

        // new objects with the same content: the full items stay
        await Plotly.updateCanvas(gd, {}, { shapes: [band()], annotations: [label('a'), label('c')] });
        expect(gd._fullLayout.shapes[0]).toBe(oldShape);
        expect(gd._fullLayout.shapes[0]._input).toBe(gd.layout.shapes[0]);
        expect(gd._fullLayout.annotations[0]).toBe(oldAnns[0]);
        expect(gd._fullLayout.annotations[1]).not.toBe(oldAnns[1]);
        expect(gd._fullLayout.annotations[1].text).toBe('c');

        // the kept shape still counts for autorange
        expect(gd._fullLayout.yaxis._shapeIndices).toEqual([0]);
        expect(gd._fullLayout.yaxis.range[0]).toBeLessThan(-30);

        // a changed item, and an item at a new index, get new defaults
        await Plotly.updateCanvas(gd, {}, { shapes: [{ ...band(), y0: -60 }, band()] });
        expect(gd._fullLayout.shapes[0]).not.toBe(oldShape);
        expect(gd._fullLayout.shapes[0].y0).toBe(-60);
        expect(gd._fullLayout.shapes[1].y0).toBe(-30);
        expect(gd._fullLayout.yaxis._shapeIndices).toEqual([0, 1]);
        expect(gd._fullLayout.yaxis.range[0]).toBeLessThan(-60);
        expect(gd._fullLayout._reuseItem).toBeUndefined();

        // a new item at the front: the old items shift, and keep their full items
        const kept = gd._fullLayout.shapes.slice();
        const paper = { type: 'rect', xref: 'paper', yref: 'paper', x0: 0, x1: 0.1, y0: 0, y1: 0.1 };
        await Plotly.updateCanvas(gd, {}, { shapes: [paper, { ...band(), y0: -60 }, band()] });
        const shapes = gd._fullLayout.shapes;
        expect(shapes[1]).toBe(kept[0]);
        expect(shapes[2]).toBe(kept[1]);
        expect(shapes.map((sh) => sh._index)).toEqual([0, 1, 2]);
        expect(shapes[1]._input).toBe(gd.layout.shapes[1]);
        expect(gd._fullLayout.yaxis._shapeIndices).toEqual([1, 2]);
        expect(gd._fullLayout.yaxis.range[0]).toBeLessThan(-60);
        expect(fallbacks()).toBe(0);
    });

    it('autoranges from the new annotations, not from the old ones at the same index', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 10], y: [0, 10], mode: 'lines' }], {
            width: 400,
            height: 300,
            annotations: [{ x: 5, y: 100, yref: 'y', text: 'far' }]
        });
        expect(gd._fullLayout.yaxis.range[1]).toBeGreaterThan(100);
        const fallbacks = spyFallback();

        // a new annotation at the same index, inside the data
        await Plotly.updateCanvas(gd, {}, { annotations: [{ x: 5, y: 5, yref: 'y', text: 'near' }] });
        expect(gd._fullLayout.yaxis.range[1]).toBeLessThan(20);

        // and one that reaches further than the data again
        await Plotly.updateCanvas(gd, {}, { annotations: [{ x: 5, y: -50, yref: 'y', text: 'low' }] });
        expect(gd._fullLayout.yaxis.range[0]).toBeLessThan(-50);
        expect(fallbacks()).toBe(0);
    });

    it('repaints synchronously', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [0, 10], y: [2, 2], mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout()
        );
        canvasLayer.flush(gd);
        Plotly.updateCanvas(gd, { y: [[8, 8]] }, {}, [0]);
        expect(gd._canvasRepaintPending).toBe(false);

        const canvas = gd.querySelector('canvas.canvas-layer');
        const ratio = canvas.width / gd._fullLayout.width;
        const p = dataToPx(gd, 5, 8);
        const px = canvas.getContext('2d').getImageData(Math.round(p[0] * ratio), Math.round(p[1] * ratio), 1, 1).data;
        expectColor(Array.from(px), RED);
    });

    it('autoranges again and redraws only the changed axes', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }]);
        const drawSpy = spyOn(Axes, 'draw').and.callThrough();

        await Plotly.updateCanvas(gd, { y: [[0, 100, 0]] }, {}, [0]);

        expect(gd._fullLayout.yaxis.range[1]).toBeGreaterThan(100);
        expect(gd.layout.yaxis.range[1]).toBeGreaterThan(100);
        expect(drawSpy).toHaveBeenCalledTimes(1);
        expect(drawSpy.calls.argsFor(0)[1]).toEqual(['y']);
        expect(gd.querySelector('.ytick text')).not.toBeNull();
    });

    it('autoranges to the same range as a full redraw', async () => {
        const data = [
            { type: 'scattercanvas', x: [0, 1, 2], y: [1, 2, 3], error_y: { type: 'constant', value: 1 } },
            { type: 'scattercanvas', x: [0, 1, 2], y: [0, 0, 0], mode: 'markers', marker: { size: 30 } }
        ];
        await Plotly.newPlot(gd, Lib.extendDeep([], data));
        await Plotly.updateCanvas(gd, { y: [[5, 9, 4]] }, {}, [0]);
        const fast = [gd._fullLayout.xaxis.range.slice(), gd._fullLayout.yaxis.range.slice()];

        Plotly.purge(gd);
        data[0].y = [5, 9, 4];
        await Plotly.newPlot(gd, Lib.extendDeep([], data));
        const full = [gd._fullLayout.xaxis.range, gd._fullLayout.yaxis.range];

        expect(fast[0][0]).toBeCloseTo(full[0][0], 6);
        expect(fast[0][1]).toBeCloseTo(full[0][1], 6);
        expect(fast[1][0]).toBeCloseTo(full[1][0], 6);
        expect(fast[1][1]).toBeCloseTo(full[1][1], 6);
    });

    it('keeps a range that the user zoomed to', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }]);
        await Plotly.relayout(gd, { 'yaxis.range': [-3, 3] });
        await Plotly.updateCanvas(gd, { y: [[0, 100, 0]] }, {}, [0]);
        expect(gd._fullLayout.yaxis.range).toEqual([-3, 3]);
    });

    it('accepts typed arrays and a new length', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 1, 2], y: [0, 1, 0] }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { x: [new Float64Array([0, 1])], y: [new Float32Array([4, 5])] }, {}, [0]);

        expect(fallbacks()).toBe(0);
        expect(gd._fullData[0]._length).toBe(2);
        expect(gd.calcdata[0].length).toBe(2);
        expect(gd.calcdata[0][1].y).toBe(5);
    });

    it('updates several traces with one call and wraps the values like restyle', async () => {
        await Plotly.newPlot(gd, [
            { type: 'scattercanvas', y: [0, 0] },
            { type: 'scattercanvas', y: [0, 0] },
            { type: 'scattercanvas', y: [0, 0] }
        ]);
        await Plotly.updateCanvas(
            gd,
            {
                y: [
                    [1, 1],
                    [2, 2]
                ]
            },
            {},
            [0, 1, 2]
        );
        expect(gd.calcdata[0][0].y).toBe(1);
        expect(gd.calcdata[1][0].y).toBe(2);
        expect(gd.calcdata[2][0].y).toBe(1);
    });

    it('accepts negative trace indices and a single index', async () => {
        await Plotly.newPlot(gd, [
            { type: 'scattercanvas', y: [0, 0] },
            { type: 'scattercanvas', y: [0, 0] }
        ]);
        await Plotly.updateCanvas(gd, { y: [[7, 7]] }, {}, -1);
        expect(gd.calcdata[1][0].y).toBe(7);
        await Plotly.updateCanvas(gd, { y: [[3, 3]] }, {}, 0);
        expect(gd.calcdata[0][0].y).toBe(3);
    });

    it('updates all traces when no indices are given', async () => {
        await Plotly.newPlot(gd, [
            { type: 'scattercanvas', y: [0, 0] },
            { type: 'scattercanvas', y: [0, 0] }
        ]);
        await Plotly.updateCanvas(gd, {
            y: [
                [4, 4],
                [6, 6]
            ]
        });
        expect(gd.calcdata[0][0].y).toBe(4);
        expect(gd.calcdata[1][0].y).toBe(6);
    });

    it('updates array marker colors and text on the fast path', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'scattercanvas',
                    x: [5],
                    y: [5],
                    mode: 'markers',
                    text: ['a'],
                    marker: { color: ['red'], size: 20 }
                }
            ],
            pixelLayout()
        );
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { 'marker.color': [['blue']], text: [['b']] }, {}, [0]);

        expect(fallbacks()).toBe(0);
        expect(gd.calcdata[0][0].tx).toBe('b');
        expectColor(dataPixel(gd, 5, 5), BLUE);
    });

    it('refreshes hover data', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [1, 2, 3], y: [1, 2, 3] }], pixelLayout());
        await Plotly.updateCanvas(gd, { y: [[7, 8, 9]] }, {}, [0]);

        Plotly.Fx.hover(gd, { xval: 2, yval: 8 }, 'xy');
        expect(gd._hoverdata[0].y).toBe(8);
    });

    it('recomputes error bars', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [1, 1], error_y: { type: 'constant', value: 1 } }]);
        await Plotly.updateCanvas(gd, { y: [[5, 5]] }, {}, [0]);
        expect(gd.calcdata[0][0].yh).toBe(6);
        expect(gd.calcdata[0][0].ys).toBe(4);
    });

    it('replaces shapes and annotations without SVG', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 10], y: [0, 10] }], pixelLayout());
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(
            gd,
            {},
            {
                shapes: [
                    {
                        type: 'rect',
                        x0: 4,
                        x1: 6,
                        y0: 4,
                        y1: 6,
                        fillcolor: 'rgb(0, 200, 0)',
                        opacity: 1,
                        layer: 'above',
                        line: { width: 0 }
                    }
                ],
                annotations: [{ x: 2, y: 2, text: 'a' }]
            }
        );

        expect(fallbacks()).toBe(0);
        expect(gd.layout.shapes.length).toBe(1);
        expect(gd._fullLayout.shapes.length).toBe(1);
        expect(gd._fullLayout.annotations.length).toBe(1);
        expect(gd.querySelectorAll('.shapelayer path').length).toBe(0);
        expect(gd.querySelectorAll('.annotation').length).toBe(0);
        expectColor(dataPixel(gd, 4.3, 5.7), [0, 200, 0, 255]);

        await Plotly.updateCanvas(gd, {}, { shapes: [], annotations: [] });
        expect(gd._fullLayout.shapes.length).toBe(0);
        expectColor(dataPixel(gd, 4.3, 5.7), BLANK);
    });

    it('keeps the axis shape indices in step with the new shapes', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 10], y: [0, 10] }], {
            shapes: [
                { type: 'line', x0: 0, x1: 1, y0: 0, y1: 1 },
                { type: 'line', x0: 0, x1: 1, y0: 0, y1: 1 }
            ]
        });
        await Plotly.updateCanvas(gd, {}, { shapes: [{ type: 'line', x0: 0, x1: 20, y0: 0, y1: 1 }] });

        expect(gd._fullLayout.xaxis._shapeIndices).toEqual([0]);
        expect(gd._fullLayout.xaxis.range[1]).toBeGreaterThan(19);
    });

    it('draws editable shapes from the fast path in SVG', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1] }]);
        await Plotly.updateCanvas(
            gd,
            {},
            {
                shapes: [
                    { type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1, editable: true },
                    { type: 'rect', x0: 0, x1: 1, y0: 0, y1: 1 }
                ]
            }
        );
        expect(gd.querySelectorAll('.shapelayer path').length).toBe(1);
    });

    it('emits no plot events', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1] }]);
        const events = [];
        ['plotly_afterplot', 'plotly_update', 'plotly_restyle', 'plotly_relayout'].forEach((name) => {
            gd.on(name, () => events.push(name));
        });
        await Plotly.updateCanvas(gd, { y: [[1, 0]] }, {}, [0]);
        expect(events).toEqual([]);
    });

    it('hands style changes and other layout keys to Plotly.update', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { 'line.color': ['red'] }, { title: { text: 'T' } }, [0]);

        expect(fallbacks()).toBe(1);
        expect(gd._fullData[0].line.color).toBe('red');
        expect(gd._fullLayout.title.text).toBe('T');
    });

    it('hands a scalar to array switch to Plotly.update', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1], mode: 'markers', marker: { color: 'red' } }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { 'marker.color': [[1, 2]] }, {}, [0]);

        expect(fallbacks()).toBe(1);
        expect(gd.calcdata[0][0].mc).toBe(1);
    });

    it('hands shapes with showlegend to Plotly.update', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1] }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, {}, { shapes: [{ type: 'line', x0: 0, x1: 1, y0: 0, y1: 1, showlegend: true }] });

        expect(fallbacks()).toBe(1);
        expect(gd._fullLayout.shapes.length).toBe(1);
    });

    it('hands other trace types to Plotly.update', async () => {
        await Plotly.newPlot(gd, [{ type: 'scatter', y: [0, 1, 0] }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { y: [[3, 2, 1]] }, {}, [0]);

        expect(fallbacks()).toBe(1);
        expect(gd.calcdata[0][0].y).toBe(3);
    });

    it('hands non-array data values to Plotly.update', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { y: [5] }, {}, [0]);

        expect(fallbacks()).toBe(1);
    });

    it('keeps an emptied trace on the fast path', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1, 0] }]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { y: [[]] }, {}, [0]);

        expect(fallbacks()).toBe(0);
        expect(gd._fullData[0].visible).toBe(true);
        expect(gd._fullData[0]._length).toBe(0);
    });

    it('works with a graph div id', async () => {
        gd.id = 'canvas-graph';
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1] }]);
        await Plotly.updateCanvas('canvas-graph', { y: [[2, 3]] }, {}, [0]);
        expect(gd.calcdata[0][1].y).toBe(3);
    });

    it('returns a promise that resolves to the graph div', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 1] }]);
        const out = await Plotly.updateCanvas(gd, { y: [[1, 1]] }, {}, [0]);
        expect(out).toBe(gd);
    });
});

describe('Plotly.batchCanvas', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    // the canvas layer clears itself once per repaint
    function countRepaints() {
        canvasLayer.flush(gd);
        const ctx = gd.querySelector('canvas.canvas-layer').getContext('2d');
        return spyOn(ctx, 'clearRect').and.callThrough();
    }

    async function plot() {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', x: [0, 10], y: [2, 2], mode: 'lines', line: { color: 'red', width: 6 } },
                { type: 'heatmapcanvas', z: [[1, 2]], y: [0], showscale: false }
            ],
            pixelLayout({ yaxis2: { range: [-1, 10] } })
        );
    }

    it('skips doAutoMargin when a fast-path axis redraw pushes the same margin', async () => {
        const Plots = require('../../../src/plots/plots');
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 10], mode: 'lines' }], {
            width: 400,
            height: 300,
            margin: { l: 10 },
            yaxis: { automargin: true }
        });
        // one fast-path frame, so that the margins are known to match their pushes
        await Plotly.updateCanvas(gd, { y: [[0, 11]] }, {}, [0]);
        const spy = spyOn(Plots, 'doAutoMargin').and.callThrough();

        // labels of the same width: the margins cannot change
        await Plotly.updateCanvas(gd, { y: [[0, 12]] }, {}, [0]);
        expect(spy).not.toHaveBeenCalled();
        const left = gd._fullLayout._size.l;

        // much wider labels: the margin grows
        await Plotly.updateCanvas(gd, { y: [[0, 123456789]] }, {}, [0]);
        expect(spy).toHaveBeenCalled();
        expect(gd._fullLayout._size.l).toBeGreaterThan(left);
        expect(gd._canvasAxisDraw).toBe(false);
    });

    it('autoranges and redraws the axes once, at the end of the batch', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 1], y: [0, 1], mode: 'lines' }], {
            width: 400,
            height: 300
        });
        const before = gd._fullLayout.yaxis.range.slice();
        let inside;
        await Plotly.batchCanvas(gd, () => {
            Plotly.extendCanvas(gd, { x: [[2]], y: [[50]] }, [0]);
            Plotly.updateCanvas(
                gd,
                {},
                { shapes: [{ type: 'line', xref: 'x', yref: 'y', x0: 0, x1: 1, y0: -40, y1: -40 }] }
            );
            inside = gd._fullLayout.yaxis.range.slice();
        });
        expect(inside).toEqual(before);

        const range = gd._fullLayout.yaxis.range;
        expect(range[0]).toBeLessThan(-40);
        expect(range[1]).toBeGreaterThan(50);
        const ticks = Array.from(gd.querySelectorAll('.ytick text')).map((t) => +t.textContent.replace('\u2212', '-'));
        expect(Math.min(...ticks)).toBeLessThan(-30);
        expect(Math.max(...ticks)).toBeGreaterThan(30);
        expect(gd._canvasBatchRanges).toBeUndefined();
    });

    it('paints once for several fast-path calls', async () => {
        await plot();
        const spy = countRepaints();

        await Plotly.updateCanvas(gd, { y: [[8, 8]] }, {}, [0]);
        await Plotly.extendCanvas(gd, { z: [[[3, 4]]], y: [[1]] }, [1]);
        expect(spy).toHaveBeenCalledTimes(2);

        spy.calls.reset();
        await Plotly.batchCanvas(gd, () => {
            Plotly.updateCanvas(gd, { y: [[5, 5]] }, {}, [0]);
            Plotly.extendCanvas(gd, { z: [[[5, 6]]], y: [[2]] }, [1]);
        });
        expect(spy).toHaveBeenCalledTimes(1);
        expectColor(dataPixel(gd, 5, 5), RED);
    });

    it('paints once at the end of nested and async batches', async () => {
        await plot();
        const spy = countRepaints();

        await Plotly.batchCanvas(gd, async () => {
            await Plotly.updateCanvas(gd, { y: [[3, 3]] }, {}, [0]);
            await Plotly.batchCanvas(gd, () => Plotly.updateCanvas(gd, { y: [[4, 4]] }, {}, [0]));
            expect(spy).toHaveBeenCalledTimes(0);
        });
        expect(spy).toHaveBeenCalledTimes(1);
        expect(gd._canvasBatch).toBe(0);
    });

    it('closes the batch when the updates throw', async () => {
        await plot();
        expect(() =>
            Plotly.batchCanvas(gd, () => {
                Plotly.updateCanvas(gd, { y: [[3, 3]] }, {}, [0]);
                throw new Error('boom');
            })
        ).toThrowError('boom');
        expect(gd._canvasBatch).toBe(0);
        expectColor(dataPixel(gd, 5, 3), RED);
    });
});

describe('scattercanvas dense lines', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    function noise(n, seed) {
        const y = new Float64Array(n);
        let v = seed;
        for (let i = 0; i < n; i++) {
            v = (v * 9301 + 49297) % 233280;
            y[i] = 2 + 2 * (v / 233280);
        }
        return y;
    }

    it('maps points to the same pixels as the axis c2p, on date and linear axes', async () => {
        const { lineSegments } = require('../../../src/plots/cartesian/canvas_layer/line_segments');
        const t0 = Date.UTC(2026, 11, 2);
        const x = [];
        const y = [];
        for (let i = 0; i < 50; i++) {
            x.push(new Date(t0 + i * 1234.5).toISOString().replace('Z', ''));
            y.push(Math.sin(i) * 3.3);
        }
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x, y, mode: 'lines' }], { width: 400, height: 300 });
        const xa = gd._fullLayout.xaxis;
        const ya = gd._fullLayout.yaxis;
        expect(xa.type).toBe('date');
        const xs = xa.makeCalcdata(gd._fullData[0], 'x');
        const ys = ya.makeCalcdata(gd._fullData[0], 'y');
        const [points] = lineSegments(xs, ys, 50, xa, ya, false, false);
        for (let i = 0; i < 50; i++) {
            expect(points[i]).toEqual([xa.c2p(xs[i]), ya.c2p(ys[i])]);
        }
    });

    it('keeps a one-point peak in a dense line', async () => {
        const n = 20000;
        const x = Float64Array.from({ length: n }, (_, i) => (i * 10) / n);
        const y = noise(n, 7);
        y[12345] = 9;
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x, y, mode: 'lines', line: { color: 'red', width: 2 } }],
            pixelLayout()
        );

        // the column of the peak is painted near y = 8.5
        const peak = dataToPx(gd, x[12345], 8.5);
        let hit = 0;
        for (let dx = -1; dx <= 1; dx++) if (readPixel(gd, peak[0] + dx, peak[1])[3] > 100) hit++;
        expect(hit).toBeGreaterThan(0);
    });

    it('paints a dense line like the SVG scatter line', async () => {
        const n = 20000;
        const x = Array.from({ length: n }, (_, i) => (i * 10) / n);
        const y = Array.from(noise(n, 3));
        const lay = pixelLayout();
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x, y, mode: 'lines', line: { color: 'red', width: 1 } }],
            lay
        );
        const canvasDark = countInk(gd);

        Plotly.purge(gd);
        await Plotly.newPlot(gd, [{ type: 'scatter', x, y, mode: 'lines', line: { color: 'red', width: 1 } }], lay);
        const url = await Plotly.toImage(gd, { format: 'png', width: 400, height: 300 });
        const svgDark = await countInkInImage(url, gd);

        // the decimated line covers about the same pixels as the full line
        expect(Math.abs(canvasDark - svgDark) / svgDark).toBeLessThan(0.15);
    });

    it('draws dense lines that are not monotonic in x', async () => {
        const n = 5000;
        const x = Array.from({ length: n }, (_, i) => 5 + 4 * Math.cos((i / n) * 2 * Math.PI));
        const y = Array.from({ length: n }, (_, i) => 5 + 4 * Math.sin((i / n) * 2 * Math.PI));
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x, y, mode: 'lines', line: { color: 'red', width: 4 } }],
            pixelLayout()
        );
        // the stroke is tangent to the sampled column there, so allow antialiasing
        expect(dataPixel(gd, 9, 5)[3]).toBeGreaterThan(150, 'right of the circle');
        expect(dataPixel(gd, 1, 5)[3]).toBeGreaterThan(150, 'left of the circle');
        expectColor(dataPixel(gd, 5, 5), BLANK, 'center');
    });

    it('breaks a dense line at gaps', async () => {
        const n = 5000;
        const x = Array.from({ length: n }, (_, i) => (i * 10) / n);
        const y = x.map((v) => (v > 4 && v < 6 ? null : 5));
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x, y, mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout()
        );
        expectColor(dataPixel(gd, 5, 5), BLANK, 'gap');
        expectColor(dataPixel(gd, 2, 5), RED, 'before the gap');
        expectColor(dataPixel(gd, 8, 5), RED, 'after the gap');
    });

    it('draws a zoomed-in dense line through the view edges', async () => {
        const n = 20000;
        const x = Array.from({ length: n }, (_, i) => (i * 100) / n);
        const y = x.map(() => 5);
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x, y, mode: 'lines', line: { color: 'red', width: 6 } }],
            pixelLayout({ xaxis: { range: [40.001, 40.009] } })
        );
        const xa = gd._fullLayout.xaxis;
        const py = dataToPx(gd, 40.005, 5)[1];
        expectColor(readPixel(gd, xa._offset + 1, py), RED, 'left edge');
        expectColor(readPixel(gd, xa._offset + xa._length - 1, py), RED, 'right edge');
    });

    function countInk(gd) {
        canvasLayer.flush(gd);
        const c = gd.querySelector('canvas.canvas-layer');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const ratio = c.width / gd._fullLayout.width;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 64 && d[i] > 150 && d[i + 1] < 120) n++;
        return n / (ratio * ratio);
    }

    async function countInkInImage(url) {
        const img = new Image();
        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = url;
        });
        const c = document.createElement('canvas');
        c.width = 400;
        c.height = 300;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, 400, 300).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 120 && d[i + 2] < 120) n++;
        return n;
    }
});

describe('scattercanvas lazy calcdata', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('keeps coordinate arrays for lines-only traces on the fast path', async () => {
        const y = new Float32Array([1, 5, 2, 8, 3]);
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 0, 0, 0, 0], mode: 'lines' }], pixelLayout());
        await Plotly.updateCanvas(gd, { y: [y] }, {}, [0]);

        expect(gd.calcdata[0].length).toBe(1);
        expect(gd.calcdata[0][0]._canvasLines.ys).toBe(y);
    });

    it('autoranges like a full calc', async () => {
        const data = [{ type: 'scattercanvas', x: [0, 1, 2, 3], y: [0, 0, 0, 0], mode: 'lines', fill: 'tozeroy' }];
        await Plotly.newPlot(gd, Lib.extendDeep([], data));
        await Plotly.updateCanvas(gd, { y: [[-3, 7, 2, 4]] }, {}, [0]);
        const fast = [gd._fullLayout.xaxis.range.slice(), gd._fullLayout.yaxis.range.slice()];

        Plotly.purge(gd);
        data[0].y = [-3, 7, 2, 4];
        await Plotly.newPlot(gd, data);
        expect(fast).toEqual([gd._fullLayout.xaxis.range, gd._fullLayout.yaxis.range]);
    });

    it('builds the full calcdata for hover', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [1, 2, 3], y: [0, 0, 0], mode: 'lines', customdata: ['a', 'b', 'c'] }],
            pixelLayout()
        );
        await Plotly.updateCanvas(gd, { y: [[4, 6, 5]] }, {}, [0]);
        Plotly.Fx.hover(gd, { xval: 2, yval: 6 }, 'xy');

        expect(gd._hoverdata[0].pointNumber).toBe(1);
        expect(gd._hoverdata[0].y).toBe(6);
        expect(gd._hoverdata[0].customdata).toBe('b');
        expect(gd.calcdata[0].length).toBe(3);
    });

    it('builds the full calcdata for selection, which selects no points of a lines-only trace, as scatter', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'scattercanvas', x: [2, 8], y: [5, 5], mode: 'lines' }],
            pixelLayout({ dragmode: 'select' })
        );
        await Plotly.updateCanvas(gd, { y: [[5, 5]] }, {}, [0]);
        let selected = null;
        gd.on('plotly_selected', (d) => {
            selected = d;
        });
        const a = dataToPx(gd, 1, 7);
        const b = dataToPx(gd, 4, 3);
        dragPath(gd, [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]);
        await delay(100)();

        expect(gd.calcdata[0].length).toBe(2);
        expect(selected ? selected.points.length : 0).toBe(0);
    });

    it('keeps full calcdata for traces with markers', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', y: [0, 0, 0], mode: 'lines+markers' }], pixelLayout());
        await Plotly.updateCanvas(gd, { y: [[1, 2, 3]] }, {}, [0]);
        expect(gd.calcdata[0].length).toBe(3);
    });
});

describe('scattercanvas coordinate cache', () => {
    const { cachedCalcdata } = require('../../../src/traces/scattercanvas/lazy');
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('converts only the new points of a sliding window, with the same result', async () => {
        const t0 = Date.UTC(2026, 11, 2, 9, 0, 0);
        const x = [];
        const y = [];
        for (let i = 0; i < 200; i++) {
            x.push(new Date(t0 + i * 250).toISOString());
            y.push(Math.sin(i / 7));
        }
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x, y, mode: 'lines' }], { width: 400, height: 300 });
        const xa = gd._fullLayout.xaxis;
        expect(xa.type).toBe('date');

        for (let k = 0; k < 30; k++) {
            const i = 200 + k;
            await Plotly.extendCanvas(
                gd,
                { x: [[new Date(t0 + i * 250).toISOString()]], y: [[Math.sin(i / 7)]] },
                [0],
                200
            );
        }
        const trace = gd._fullData[0];
        spyOn(xa, 'd2c').and.callThrough();
        await Plotly.extendCanvas(gd, { x: [[new Date(t0 + 230 * 250).toISOString()]], y: [[0]] }, [0], 200);
        // only the new x point goes through d2c
        expect(xa.d2c.calls.count()).toBe(1);

        const lines = gd.calcdata[0][0]._canvasLines;
        const fresh = xa.makeCalcdata(trace, 'x');
        expect(Array.from(lines.xs)).toEqual(fresh);
        expect(lines.n).toBe(200);
        // the window ends at point 230: 57.5 s after t0
        expect(gd._fullLayout.xaxis.range[1]).toBe('2026-12-02 09:00:57.5');
    });

    it('converts again the values that the app changed in place', () => {
        const ax = { type: 'linear', d2c: (v) => +v * 2 };
        const arr = [1, 2, 3, 4];
        const trace = { x: arr, _length: 4 };
        expect(cachedCalcdata(trace, ax, 'x')).toEqual([2, 4, 6, 8]);

        // the same array, changed in place
        arr[2] = 30;
        expect(cachedCalcdata(trace, ax, 'x')).toEqual([2, 4, 60, 8]);

        // a slid window with a new end
        trace.x = [4, 5];
        trace._length = 2;
        expect(cachedCalcdata(trace, ax, 'x')).toEqual([8, 10]);
    });
});

describe('scattercanvas traces that empty and refill', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    function spyFallback() {
        const call = Registry.call;
        const spy = spyOn(Registry, 'call').and.callFake(function () {
            return call.apply(Registry, arguments);
        });
        return () => spy.calls.allArgs().filter((args) => args[0] === 'update' || args[0] === 'extendTraces').length;
    }

    // a live line, and marker traces for categories that come and go
    function figure() {
        return [
            { type: 'scattercanvas', mode: 'lines', x: [0, 10], y: [5, 5], name: 'line', line: { color: 'black' } },
            { type: 'scattercanvas', mode: 'markers', x: [], y: [], name: 'A', marker: { color: 'red', size: 14 } },
            {
                type: 'scattercanvas',
                mode: 'markers',
                x: [1, 2],
                y: [3, 4],
                name: 'B',
                marker: { color: 'blue', size: 14 }
            }
        ];
    }
    const layout = () => pixelLayout({ showlegend: true });

    function isRed(c) {
        return c[0] > 200 && c[1] < 80 && c[2] < 80 && c[3] > 200;
    }
    function isBlue(c) {
        return c[2] > 200 && c[0] < 80 && c[1] < 80 && c[3] > 200;
    }

    it('keeps a trace with empty arrays visible, with its legend item and no points', async () => {
        await Plotly.newPlot(gd, figure(), layout());
        const empty = gd._fullData[1];
        expect(empty.visible).toBe(true);
        expect(empty._length).toBe(0);
        expect(gd.querySelectorAll('.legend .traces').length).toBe(3);
        expect(gd.calcdata[1].length).toBe(1);
        expect(gd._fullLayout.yaxis.range).toEqual([0, 10]);
    });

    it('hides a trace with no x and no y, as scatter does', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', name: 'nothing' }, figure()[0]], layout());
        expect(gd._fullData[0].visible).toBe(false);
    });

    it('empties and refills traces on the fast path, in one call with other traces', async () => {
        await Plotly.newPlot(gd, figure(), layout());
        const fallbacks = spyFallback();

        // A gets its first point and B loses its points, with a new line
        await Plotly.updateCanvas(gd, { x: [[0, 10], [5], []], y: [[7, 7], [6], []] }, {}, [0, 1, 2]);
        expect(fallbacks()).toBe(0);
        expect(gd._fullData.map((t) => [t.visible, t._length])).toEqual([
            [true, 2],
            [true, 1],
            [true, 0]
        ]);
        expect(isRed(readPixel(gd, ...dataToPx(gd, 5, 6)))).toBe(true);
        expect(isBlue(readPixel(gd, ...dataToPx(gd, 1, 3)))).toBe(false);
        expect(gd.querySelectorAll('.legend .traces').length).toBe(3);

        // and back
        await Plotly.updateCanvas(gd, { x: [[], [1, 2]], y: [[], [3, 4]] }, {}, [1, 2]);
        expect(fallbacks()).toBe(0);
        expect(isRed(readPixel(gd, ...dataToPx(gd, 5, 6)))).toBe(false);
        expect(isBlue(readPixel(gd, ...dataToPx(gd, 1, 3)))).toBe(true);
    });

    it('appends the first points of an empty trace on the fast path', async () => {
        await Plotly.newPlot(gd, figure(), layout());
        const fallbacks = spyFallback();
        await Plotly.extendCanvas(gd, { x: [[5]], y: [[6]] }, [1], 100);
        expect(fallbacks()).toBe(0);
        expect(gd._fullData[1]._length).toBe(1);
        expect(isRed(readPixel(gd, ...dataToPx(gd, 5, 6)))).toBe(true);
    });

    it('leaves an emptied trace out of autorange and hover', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', mode: 'lines', x: [0, 5, 10], y: [0, 5, 10] },
                { type: 'scattercanvas', mode: 'markers', x: [5], y: [100] }
            ],
            { width: 400, height: 300, hovermode: 'closest' }
        );
        expect(gd._fullLayout.yaxis.range[1]).toBeGreaterThan(100);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(gd, { x: [[]], y: [[]] }, {}, [1]);
        expect(fallbacks()).toBe(0);
        expect(gd._fullLayout.yaxis.range[1]).toBeLessThan(15);

        Plotly.Fx.hover(gd, { xval: 5, yval: 5 }, 'xy');
        expect(gd._hoverdata.map((d) => d.curveNumber)).toEqual([0]);
    });

    it('matches a fresh plot of the same data after it empties and refills', async () => {
        await Plotly.newPlot(gd, figure(), layout());
        await Plotly.updateCanvas(gd, { x: [[5], []], y: [[6], []] }, {}, [1, 2]);
        await Plotly.updateCanvas(gd, { x: [[], [8]], y: [[], [2]] }, {}, [1, 2]);
        canvasLayer.flush(gd);
        const after = gd.querySelector('canvas.canvas-layer').toDataURL();
        const fullAfter = gd._fullData.map((t) => [t.visible, t._length, t.mode]);

        const gd2 = createGraphDiv();
        const fresh = figure();
        fresh[1].x = [];
        fresh[1].y = [];
        fresh[2].x = [8];
        fresh[2].y = [2];
        await Plotly.newPlot(gd2, fresh, layout());
        canvasLayer.flush(gd2);
        expect(gd2.querySelector('canvas.canvas-layer').toDataURL()).toBe(after);
        expect(gd2._fullData.map((t) => [t.visible, t._length, t.mode])).toEqual(fullAfter);
        Plotly.purge(gd2);
        gd2.remove();
    });
});
