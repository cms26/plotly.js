const Plotly = require('../../../lib/index');
const Lib = require('../../../src/lib');
const Registry = require('../../../src/registry');
const PlotSchema = require('../../../src/plot_api/plot_schema');
const supplyAllDefaults = require('../assets/supply_defaults');
const canvasLayer = require('../../../src/plots/cartesian/canvas_layer');

const createGraphDiv = require('../assets/create_graph_div');
const destroyGraphDiv = require('../assets/destroy_graph_div');
const mouseEvent = require('../assets/mouse_event');
const delay = require('../assets/delay');

function grid(rows, cols, f) {
    const z = [];
    for (let i = 0; i < rows; i++) {
        const r = [];
        for (let j = 0; j < cols; j++) r.push(f(i, j));
        z.push(r);
    }
    return z;
}

const wave = (i, j) => Math.sin(i / 3) * Math.cos(j / 4) * 10 + i * 0.2;

const LAYOUT = {
    width: 400,
    height: 300,
    margin: { l: 50, r: 50, t: 20, b: 40 },
    showlegend: false
};

function layout(extra) {
    return Lib.extendDeep({}, LAYOUT, extra || {});
}

function canvasPixels(gd) {
    canvasLayer.flush(gd);
    const canvas = gd.querySelector('canvas.canvas-layer');
    return { data: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, canvas };
}

function readPixel(gd, x, y) {
    const { data, canvas } = canvasPixels(gd);
    const ratio = canvas.width / gd._fullLayout.width;
    const i = (Math.round(y * ratio) * canvas.width + Math.round(x * ratio)) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

function dataPixel(gd, x, y) {
    const xa = gd._fullLayout.xaxis;
    const ya = gd._fullLayout.yaxis;
    return readPixel(gd, xa._offset + xa.c2p(x), ya._offset + ya.c2p(y));
}

// renders the SVG heatmap image into a canvas, so it compares with the canvas layer
async function svgHeatmapPixels(gd) {
    const node = gd.querySelector('.heatmaplayer image');
    const img = new Image();
    await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = node.getAttribute('href') || node.getAttribute('xlink:href');
    });
    const fullLayout = gd._fullLayout;
    const c = document.createElement('canvas');
    c.width = fullLayout.width;
    c.height = fullLayout.height;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = node.getAttribute('style') ? false : true;
    const xa = fullLayout.xaxis;
    const ya = fullLayout.yaxis;
    ctx.save();
    ctx.beginPath();
    ctx.rect(xa._offset, ya._offset, xa._length, ya._length);
    ctx.clip();
    ctx.drawImage(
        img,
        xa._offset + +node.getAttribute('x'),
        ya._offset + +node.getAttribute('y'),
        +node.getAttribute('width'),
        +node.getAttribute('height')
    );
    ctx.restore();
    return ctx.getImageData(0, 0, c.width, c.height).data;
}

function countDiffs(a, b, ratioA, widthA, widthB, height) {
    // compares the canvas layer (maybe at a device pixel ratio) with a 1x image
    let n = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < widthB; x++) {
            const ia = (Math.round(y * ratioA) * widthA + Math.round(x * ratioA)) * 4;
            const ib = (y * widthB + x) * 4;
            let d = 0;
            for (let k = 0; k < 4; k++) d += Math.abs(a[ia + k] - b[ib + k]);
            if (d > 40) n++;
        }
    }
    return n;
}

describe('heatmapcanvas attributes and defaults', () => {
    it('accepts every heatmap attribute', () => {
        const traces = PlotSchema.get().traces;
        const heatmap = Object.keys(traces.heatmap.attributes).filter((k) => k.charAt(0) !== '_');
        const canvas = Object.keys(traces.heatmapcanvas.attributes);
        expect(heatmap.filter((k) => canvas.indexOf(k) === -1)).toEqual([]);
    });

    it('is registered as a cartesian, canvas, 2D map trace', () => {
        ['cartesian', 'canvas', '2dMap', 'showLegend'].forEach((cat) => {
            expect(Registry.traceIs('heatmapcanvas', cat)).toBe(true, cat);
        });
        expect(Registry.traceIs('heatmapcanvas', 'svg')).toBe(false);
    });

    it('supplies the heatmap defaults', () => {
        const input = {
            z: [
                [1, 2],
                [3, 4]
            ],
            zsmooth: false,
            xgap: 2,
            texttemplate: '%{z}'
        };
        const gdCanvas = { data: [Lib.extendFlat({ type: 'heatmapcanvas' }, Lib.extendDeep({}, input))], layout: {} };
        const gdSvg = { data: [Lib.extendFlat({ type: 'heatmap' }, Lib.extendDeep({}, input))], layout: {} };
        supplyAllDefaults(gdCanvas);
        supplyAllDefaults(gdSvg);
        const a = gdCanvas._fullData[0];
        const b = gdSvg._fullData[0];
        [
            'zsmooth',
            'xgap',
            'ygap',
            'colorscale',
            'zauto',
            'showscale',
            'hoverongaps',
            'connectgaps',
            'texttemplate'
        ].forEach((k) => {
            expect(a[k]).toEqual(b[k], k);
        });
    });
});

describe('heatmapcanvas painting', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    // plots the trace as heatmap and as heatmapcanvas and counts differing pixels
    async function compareWithSvg(trace, extraLayout) {
        const lay = layout(
            Lib.extendDeep(
                { xaxis: { showgrid: false, zeroline: false }, yaxis: { showgrid: false, zeroline: false } },
                extraLayout || {}
            )
        );
        await Plotly.newPlot(
            gd,
            [Lib.extendFlat({ type: 'heatmap', showscale: false }, Lib.extendDeep({}, trace))],
            lay
        );
        const svg = await svgHeatmapPixels(gd);
        Plotly.purge(gd);

        await Plotly.newPlot(
            gd,
            [Lib.extendFlat({ type: 'heatmapcanvas', showscale: false }, Lib.extendDeep({}, trace))],
            lay
        );
        const { data, canvas } = canvasPixels(gd);
        const ratio = canvas.width / lay.width;
        return countDiffs(data, svg, ratio, canvas.width, lay.width, lay.height);
    }

    it('matches SVG heatmap for uniform cells', async () => {
        expect(await compareWithSvg({ z: grid(30, 40, wave) })).toBeLessThan(50);
    });

    it('matches SVG heatmap with gaps', async () => {
        expect(await compareWithSvg({ z: grid(8, 10, wave), xgap: 3, ygap: 2 })).toBeLessThan(50);
    });

    it('matches SVG heatmap for non-uniform x', async () => {
        expect(await compareWithSvg({ z: grid(10, 6, wave), x: [0, 1, 3, 4, 8, 9] })).toBeLessThan(50);
    });

    it('matches SVG heatmap on log axes', async () => {
        const z = grid(10, 10, wave);
        const xy = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
        expect(
            await compareWithSvg({ z, x: xy, y: xy }, { xaxis: { type: 'log' }, yaxis: { type: 'log' } })
        ).toBeLessThan(50);
    });

    it('matches SVG heatmap with transpose and a reversed axis', async () => {
        expect(
            await compareWithSvg(
                { z: grid(6, 9, wave), transpose: true, zmin: -10, zmax: 12, colorscale: 'RdBu' },
                { yaxis: { autorange: 'reversed' } }
            )
        ).toBeLessThan(50);
    });

    it('leaves empty cells transparent', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z: [
                        [1, null],
                        [3, 4]
                    ]
                }
            ],
            layout()
        );
        expect(dataPixel(gd, 1, 0)[3]).toBe(0);
        expect(dataPixel(gd, 0, 0)[3]).toBe(255);
    });

    it('applies the trace opacity', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z: [
                        [1, 2],
                        [3, 4]
                    ],
                    opacity: 0.5
                }
            ],
            layout()
        );
        const a = dataPixel(gd, 0, 0)[3];
        expect(a).toBeGreaterThan(110);
        expect(a).toBeLessThan(145);
    });

    it('paints heatmaps under scatter traces of the same zorder', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'scattercanvas', x: [0, 1], y: [0.5, 0.5], mode: 'lines', line: { color: 'red', width: 8 } },
                {
                    type: 'heatmapcanvas',
                    z: [
                        [1, 1],
                        [1, 1]
                    ],
                    colorscale: [
                        [0, 'blue'],
                        [1, 'blue']
                    ]
                }
            ],
            layout({ xaxis: { range: [-0.5, 1.5] }, yaxis: { range: [-0.5, 1.5] } })
        );
        const px = dataPixel(gd, 0.5, 0.5);
        expect(px[0]).toBeGreaterThan(240);
        expect(px[2]).toBeLessThan(20);
    });

    it('paints cell labels', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z: [
                        [0, 0],
                        [0, 0]
                    ],
                    texttemplate: 'WWW',
                    textfont: { size: 30, color: 'red' },
                    colorscale: [
                        [0, 'white'],
                        [1, 'white']
                    ]
                }
            ],
            layout()
        );
        const xa = gd._fullLayout.xaxis;
        const ya = gd._fullLayout.yaxis;
        let red = 0;
        for (let dx = -20; dx <= 20; dx += 2) {
            const c = readPixel(gd, xa._offset + xa.c2p(0) + dx, ya._offset + ya.c2p(0));
            if (c[0] > 200 && c[1] < 100) red++;
        }
        expect(red).toBeGreaterThan(3);
    });

    it('draws no SVG heatmap image', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: grid(5, 5, wave) }], layout());
        expect(gd.querySelectorAll('.heatmaplayer image').length).toBe(0);
        expect(gd.querySelectorAll('canvas.canvas-layer').length).toBe(1);
        expect(gd.querySelectorAll('.colorbar').length).toBe(1);
    });

    it('repaints during a pan without coloring the cells again', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'heatmapcanvas', z: grid(10, 10, wave) }],
            layout({ dragmode: 'pan', xaxis: { range: [0, 9] }, yaxis: { range: [0, 9] } })
        );
        canvasLayer.flush(gd);
        const texture = gd._fullData[0]._canvasHeatmap;
        const before = dataPixel(gd, 4, 4);

        const xa = gd._fullLayout.xaxis;
        const ya = gd._fullLayout.yaxis;
        const r = gd.getBoundingClientRect();
        const el = gd.querySelector('rect.nsewdrag');
        const x0 = r.left + xa._offset + xa.c2p(4);
        const y0 = r.top + ya._offset + ya.c2p(4);
        const shift = xa._length / 9; // one cell
        const cellX = xa._offset + xa.c2p(4);
        const cellY = ya._offset + ya.c2p(4);
        Lib.clearThrottle();
        mouseEvent('mousemove', x0, y0, { element: el });
        mouseEvent('mousedown', x0, y0, { element: el });
        for (let i = 1; i <= 4; i++) {
            Lib.clearThrottle();
            mouseEvent('mousemove', x0 + (shift * i) / 4, y0, { element: el });
        }

        // mid-drag: cell (4, 4) has moved one cell to the right, from the texture as it was
        expect(readPixel(gd, cellX + shift, cellY)).toEqual(before);
        expect(gd._fullData[0]._canvasHeatmap).toBe(texture);

        mouseEvent('mouseup', x0 + shift, y0, { element: el });
        await delay(100)();
        expect(gd._fullLayout.xaxis.range[0]).toBeCloseTo(-1, 1);
    });
});

describe('heatmapcanvas hover', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    it('hovers like heatmap', async () => {
        const trace = {
            z: [
                [1, 2, 3],
                [4, 5, 6]
            ],
            x: ['a', 'b', 'c'],
            text: [
                ['t1', 't2', 't3'],
                ['t4', 't5', 't6']
            ]
        };
        await Plotly.newPlot(gd, [Lib.extendFlat({ type: 'heatmapcanvas' }, trace)], layout());
        Plotly.Fx.hover(gd, { xval: 1, yval: 1 }, 'xy');
        const canvasHover = gd._hoverdata.map((d) => [d.x, d.y, d.z, d.text, d.pointNumber]);

        Plotly.purge(gd);
        await Plotly.newPlot(gd, [Lib.extendFlat({ type: 'heatmap' }, trace)], layout());
        Plotly.Fx.hover(gd, { xval: 1, yval: 1 }, 'xy');
        const svgHover = gd._hoverdata.map((d) => [d.x, d.y, d.z, d.text, d.pointNumber]);

        expect(canvasHover).toEqual(svgHover);
        expect(canvasHover[0][2]).toBe(5);
    });

    it('hovers on appended rows', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z: [
                        [1, 2],
                        [3, 4]
                    ],
                    y: [0, 1]
                }
            ],
            layout()
        );
        await Plotly.extendCanvas(gd, { z: [[[7, 8]]], y: [[2]] }, [0]);
        Plotly.Fx.hover(gd, { xval: 1, yval: 2 }, 'xy');
        expect(gd._hoverdata[0].z).toBe(8);
    });
});

describe('heatmapcanvas fast paths', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    function spyFallback(name) {
        const call = Registry.call;
        const spy = spyOn(Registry, 'call').and.callFake(function () {
            return call.apply(Registry, arguments);
        });
        return () => spy.calls.allArgs().filter((args) => args[0] === name).length;
    }

    function row(t, n) {
        const r = [];
        for (let j = 0; j < n; j++) r.push(Math.sin(j / 3 + t / 5) * 20 + (j === (t * 3) % n ? 40 : 0) - 80);
        return r;
    }

    // waterfall: append rows one by one, then compare with a fresh plot of the same data
    async function waterfall(trace, steps, maxPoints, transpose) {
        const key = transpose ? 'x' : 'y';
        const base = Lib.extendFlat({ type: 'heatmapcanvas', z: [], transpose: !!transpose }, trace);
        base[key] = [];
        for (let t = 0; t < 10; t++) {
            base.z.push(row(t, 30));
            base[key].push(t);
        }
        await Plotly.newPlot(gd, [Lib.extendDeep({}, base)], layout());
        const fallbacks = spyFallback('extendTraces');
        for (let t = 10; t < 10 + steps; t++) {
            await Plotly.extendCanvas(gd, { z: [[row(t, 30)]], [key]: [[t]] }, [0], maxPoints);
        }
        expect(fallbacks()).toBe(0, 'no fallback');
        const after = canvasPixels(gd).data.slice();
        const rangeA = gd._fullLayout[key + 'axis'].range.slice();
        const zA = [gd._fullData[0].zmin, gd._fullData[0].zmax];
        const final = { z: gd.data[0].z, [key]: gd.data[0][key] };

        Plotly.purge(gd);
        await Plotly.newPlot(gd, [Lib.extendFlat({}, base, final)], layout());
        const fresh = canvasPixels(gd).data;
        let diffs = 0;
        for (let i = 0; i < fresh.length; i += 4) {
            if (
                Math.abs(fresh[i] - after[i]) +
                    Math.abs(fresh[i + 1] - after[i + 1]) +
                    Math.abs(fresh[i + 2] - after[i + 2]) >
                12
            ) {
                diffs++;
            }
        }
        return {
            diffs,
            rows: final.z.length,
            rangeA,
            rangeB: gd._fullLayout[key + 'axis'].range,
            zA,
            zB: [gd._fullData[0].zmin, gd._fullData[0].zmax]
        };
    }

    it('appends rows through the ring buffer and matches a fresh plot', async () => {
        const res = await waterfall({ zmin: -100, zmax: -20 }, 40, 15);
        expect(res.rows).toBe(15);
        expect(res.diffs).toBe(0);
        expect(res.rangeA).toEqual(res.rangeB);
    });

    it('follows zauto as rows come and go', async () => {
        const res = await waterfall({}, 40, 15);
        expect(res.diffs).toBe(0);
        expect(res.zA[0]).toBeCloseTo(res.zB[0], 6);
        expect(res.zA[1]).toBeCloseTo(res.zB[1], 6);
    });

    it('appends transposed rows along x', async () => {
        const res = await waterfall({ zmin: -100, zmax: -20 }, 25, 12, true);
        expect(res.rows).toBe(12);
        expect(res.diffs).toBe(0);
        expect(res.rangeA).toEqual(res.rangeB);
    });

    it('grows the texture when there is no maxPoints', async () => {
        const res = await waterfall({ zmin: -100, zmax: -20 }, 30);
        expect(res.rows).toBe(40);
        expect(res.diffs).toBe(0);
    });

    it('colors only the new rows on append', async () => {
        await Plotly.newPlot(
            gd,
            [{ type: 'heatmapcanvas', z: grid(20, 30, wave), y: grid(1, 20, (i, j) => j)[0], zmin: -15, zmax: 15 }],
            layout()
        );
        canvasLayer.flush(gd);
        const texture = gd._fullData[0]._canvasHeatmap;
        const spy = spyOn(texture.ctx, 'putImageData').and.callThrough();

        await Plotly.extendCanvas(gd, { z: [[grid(1, 30, wave)[0]]], y: [[20]] }, [0], 20);

        expect(gd._fullData[0]._canvasHeatmap).toBe(texture);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.calls.argsFor(0)[0].height).toBe(1);
    });

    it('redraws the colorbar when zauto changes the color range', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[0, 1]], y: [0] }], layout());
        const spy = spyOn(Registry, 'getComponentMethod').and.callThrough();

        await Plotly.extendCanvas(gd, { z: [[[0, 1]]], y: [[1]] }, [0]);
        expect(spy.calls.allArgs().some((a) => a[0] === 'colorbar' && a[1] === 'draw')).toBe(false);

        await Plotly.extendCanvas(gd, { z: [[[0, 100]]], y: [[2]] }, [0]);
        expect(gd._fullData[0].zmax).toBe(100);
        expect(spy.calls.allArgs().some((a) => a[0] === 'colorbar' && a[1] === 'draw')).toBe(true);
    });

    it('accepts typed array rows', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, 2]], y: [0], zmin: 0, zmax: 10 }], layout());
        await Plotly.extendCanvas(gd, { z: [[new Float32Array([5, 6])]], y: [[1]] }, [0]);
        expect(gd.data[0].z.length).toBe(2);
        Plotly.Fx.hover(gd, { xval: 1, yval: 1 }, 'xy');
        expect(gd._hoverdata[0].z).toBe(6);
    });

    it('extends text with the rows', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, 2]], y: [0], text: [['a', 'b']] }], layout());
        await Plotly.extendCanvas(gd, { z: [[[3, 4]]], y: [[1]], text: [[['c', 'd']]] }, [0]);
        Plotly.Fx.hover(gd, { xval: 1, yval: 1 }, 'xy');
        expect(gd._hoverdata[0].text).toBe('d');
    });

    it('extends scatter traces, keeping the last maxPoints', async () => {
        await Plotly.newPlot(gd, [{ type: 'scattercanvas', x: [0, 1], y: [0, 1] }], layout());
        const fallbacks = spyFallback('extendTraces');

        await Plotly.extendCanvas(gd, { x: [[2, 3]], y: [new Float32Array([4, 9])] }, [0], 3);

        expect(fallbacks()).toBe(0);
        expect(gd.data[0].x).toEqual([1, 2, 3]);
        expect(Array.from(gd.data[0].y)).toEqual([1, 4, 9]);
        expect(gd.calcdata[0].length).toBe(3);
        expect(gd._fullLayout.yaxis.range[1]).toBeGreaterThan(9);
    });

    it('extends a heatmap and a scatter trace one after the other', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'heatmapcanvas', z: [[1, 2]], y: [0] },
                { type: 'scattercanvas', x: [0], y: [0] }
            ],
            layout()
        );
        const fallbacks = spyFallback('extendTraces');
        await Plotly.extendCanvas(gd, { z: [[[3, 4]]], y: [[1]] }, [0]);
        await Plotly.extendCanvas(gd, { x: [[1]], y: [[1]] }, [1]);
        expect(fallbacks()).toBe(0);
        expect(gd.data[0].z.length).toBe(2);
        expect(gd.calcdata[1].length).toBe(2);
    });

    it('hands updates it cannot apply to Plotly.extendTraces', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, 2]], y: [0] }], layout());
        const fallbacks = spyFallback('extendTraces');

        // z rows without the y values that run along them
        await Plotly.extendCanvas(gd, { z: [[[3, 4]]] }, [0]);
        expect(fallbacks()).toBe(1);

        // connectgaps interpolates across all rows, so it needs the full pipeline
        Plotly.purge(gd);
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, null]], y: [0], connectgaps: true }], layout());
        await Plotly.extendCanvas(gd, { z: [[[3, 4]]], y: [[1]] }, [0]);
        expect(fallbacks()).toBe(2);
        expect(gd.data[0].z.length).toBe(2);
    });

    it('rebuilds the texture when a new row is wider', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, 2]], y: [0], zmin: 0, zmax: 10 }], layout());
        canvasLayer.flush(gd);
        await Plotly.extendCanvas(gd, { z: [[[1, 2, 3]]], y: [[1]] }, [0]);
        expect(gd._fullData[0]._canvasHeatmap.width).toBe(3);
    });

    it('grows the texture in steps when maxPoints rises on each call', async () => {
        // a time window at a rising row rate: maxPoints grows by one per row
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, 2]], y: [0], zmin: 0, zmax: 10 }], layout());
        canvasLayer.flush(gd);
        const textures = new Set();
        for (let i = 1; i <= 60; i++) {
            await Plotly.extendCanvas(gd, { z: [[[i % 10, 1]]], y: [[i]] }, [0], i + 1);
            textures.add(gd._fullData[0]._canvasHeatmap.canvas.height);
        }
        expect(gd.data[0].z.length).toBe(61);
        expect(textures.size).toBeLessThan(10);
        const texture = gd._fullData[0]._canvasHeatmap;
        expect(texture.rows).toBe(61);
        expect(texture.capacity).toBeLessThan(2 * 61);
    });

    it('replaces the whole z with Plotly.updateCanvas', async () => {
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z: [
                        [0, 0],
                        [0, 0]
                    ],
                    zmin: 0,
                    zmax: 1,
                    colorscale: [
                        [0, 'black'],
                        [1, 'white']
                    ]
                }
            ],
            layout()
        );
        const fallbacks = spyFallback('update');
        await Plotly.updateCanvas(
            gd,
            {
                z: [
                    [
                        [1, 1],
                        [1, 1]
                    ]
                ]
            },
            {},
            [0]
        );
        expect(fallbacks()).toBe(0);
        expect(dataPixel(gd, 0, 0)).toEqual([255, 255, 255, 255]);
    });

    // plots `trace`, applies `update` with updateCanvas, and compares with a fresh plot of `expected`
    async function compareUpdate(trace, update, expected) {
        await Plotly.newPlot(gd, [Lib.extendFlat({ type: 'heatmapcanvas' }, Lib.extendDeep({}, trace))], layout());
        canvasLayer.flush(gd);
        const fallbacks = spyFallback('update');
        await Plotly.updateCanvas(gd, update, {}, [0]);
        const fast = canvasPixels(gd).data.slice();
        const full = { zmin: gd._fullData[0].zmin, zmax: gd._fullData[0].zmax, zauto: gd._fullData[0].zauto };
        const usedFallback = fallbacks();

        Plotly.purge(gd);
        await Plotly.newPlot(
            gd,
            [Lib.extendFlat({ type: 'heatmapcanvas' }, Lib.extendDeep({}, trace), expected)],
            layout()
        );
        const fresh = canvasPixels(gd).data;
        let diffs = 0;
        for (let i = 0; i < fresh.length; i += 4) {
            if (
                Math.abs(fresh[i] - fast[i]) +
                    Math.abs(fresh[i + 1] - fast[i + 1]) +
                    Math.abs(fresh[i + 2] - fast[i + 2]) >
                12
            ) {
                diffs++;
            }
        }
        return { diffs, usedFallback, full };
    }

    it('changes the color range without the full pipeline', async () => {
        const res = await compareUpdate({ z: grid(20, 30, wave) }, { zmin: [-5], zmax: [5] }, { zmin: -5, zmax: 5 });
        expect(res.usedFallback).toBe(0);
        expect(res.diffs).toBe(0);
        expect(res.full).toEqual({ zmin: -5, zmax: 5, zauto: false });
    });

    it('changes the colorscale and reversescale without the full pipeline', async () => {
        const res = await compareUpdate(
            { z: grid(20, 30, wave), zmin: -10, zmax: 10 },
            { colorscale: ['Jet'], reversescale: [true] },
            { colorscale: 'Jet', reversescale: true }
        );
        expect(res.usedFallback).toBe(0);
        expect(res.diffs).toBe(0);
    });

    it('takes one colorscale array for every trace', async () => {
        const scale = [
            [0, 'black'],
            [1, 'red']
        ];
        const res = await compareUpdate({ z: grid(10, 10, wave) }, { colorscale: scale }, { colorscale: scale });
        expect(res.usedFallback).toBe(0);
        expect(res.diffs).toBe(0);
    });

    it('turns zauto back on from the stored row ranges', async () => {
        const res = await compareUpdate(
            { z: grid(20, 30, wave), zmin: -1, zmax: 1 },
            { zauto: [true] },
            { zauto: true, zmin: undefined, zmax: undefined }
        );
        expect(res.usedFallback).toBe(0);
        expect(res.diffs).toBe(0);
    });

    it('redraws the colorbar after a color change', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[0, 10]] }], layout());
        const ticks = () => Array.from(gd.querySelectorAll('.colorbar .cbaxis text')).map((t) => t.textContent);
        const before = ticks();
        await Plotly.updateCanvas(gd, { zmin: [-1000], zmax: [1000] });
        expect(ticks()).not.toEqual(before);
    });

    it('hands color changes on other trace types to Plotly.update', async () => {
        await Plotly.newPlot(
            gd,
            [
                { type: 'heatmap', z: [[1, 2]] },
                { type: 'scattercanvas', y: [1] }
            ],
            layout()
        );
        const fallbacks = spyFallback('update');
        await Plotly.updateCanvas(gd, { zmin: [0] }, {}, [0]);
        expect(fallbacks()).toBe(1);
        expect(gd._fullData[0].zmin).toBe(0);
    });

    it('replaces z without heatmap calc', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: grid(20, 30, wave) }], layout());
        canvasLayer.flush(gd);
        const calcSpy = spyOn(gd._fullData[0]._module, 'calc').and.callThrough();
        await Plotly.updateCanvas(gd, { z: [grid(20, 30, (i, j) => wave(i + 3, j))] }, {}, [0]);
        expect(calcSpy).not.toHaveBeenCalled();
    });

    it('replaces z with a new range and matches a fresh plot', async () => {
        const z2 = grid(20, 30, (i, j) => wave(i + 3, j - 2) * 1.5);
        const res = await compareUpdate({ z: grid(20, 30, wave) }, { z: [z2] }, { z: z2 });
        expect(res.usedFallback).toBe(0);
        expect(res.diffs).toBe(0);
    });

    it('replaces z with a new shape and autoranges', async () => {
        const z2 = grid(40, 15, wave);
        const res = await compareUpdate({ z: grid(20, 30, wave) }, { z: [z2] }, { z: z2 });
        expect(res.diffs).toBe(0);
        expect(gd._fullLayout.yaxis.range[1]).toBeCloseTo(39.5, 3);
    });

    it('hovers on appended rows without rebuilding cd0.z', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: grid(5, 4, wave), transpose: true }], layout());
        canvasLayer.flush(gd);
        await Plotly.extendCanvas(gd, { z: [[[1, 2, 3, 42]]] }, [0]);

        const cd0 = gd.calcdata[0][0];
        Plotly.Fx.hover(gd, { xval: 5, yval: 3 }, 'xy');

        expect(gd._hoverdata[0].z).toBe(42);
        expect(cd0._canvasZStale).toBe(true);
    });

    it('hands traces on a shared color axis to Plotly.extendTraces', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [[1, 2]], y: [0], coloraxis: 'coloraxis' }], layout());
        const fallbacks = spyFallback('extendTraces');
        await Plotly.extendCanvas(gd, { z: [[[3, 4]]], y: [[1]] }, [0]);
        expect(fallbacks()).toBe(1);
    });
});

describe('heatmapcanvas mip levels', () => {
    let gd;

    beforeEach(() => {
        gd = createGraphDiv();
    });

    afterEach(() => {
        Plotly.purge(gd);
        destroyGraphDiv();
    });

    const COLS = 4096;

    // a noise floor at 0 with a one-column carrier at 10
    function wideRow(carrier) {
        const r = new Float32Array(COLS);
        r[carrier] = 10;
        return r;
    }

    function hotPixelsAt(col) {
        const xa = gd._fullLayout.xaxis;
        const ya = gd._fullLayout.yaxis;
        const x = xa._offset + xa.c2p(col);
        let hot = 0;
        for (let dx = -1; dx <= 1; dx++) {
            for (let y = ya._offset + 5; y < ya._offset + ya._length - 5; y += 4) {
                const c = readPixel(gd, x + dx, y);
                if (c[0] > 200 && c[2] < 100) hot++;
            }
        }
        return hot;
    }

    async function plotWide(rows) {
        const z = [];
        for (let i = 0; i < rows; i++) z.push(wideRow(1234));
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z,
                    zmin: 0,
                    zmax: 10,
                    colorscale: [
                        [0, 'blue'],
                        [1, 'red']
                    ],
                    showscale: false
                }
            ],
            layout()
        );
        canvasLayer.flush(gd);
    }

    it('keeps one-column peaks of a texture wider than the screen', async () => {
        await plotWide(20);
        const texture = gd._fullData[0]._canvasHeatmap;
        expect(texture.mips.length).toBeGreaterThan(0);
        expect(hotPixelsAt(1234)).toBeGreaterThan(0);
    });

    // 300 rows at one spacing, then 300 at a 15 times smaller spacing,
    // as when a 250 ms stream switches to one row per frame. Rows are
    // thinner than a pixel, and not uniform.
    async function plotUneven() {
        const rows = 600;
        const z = [];
        const y = [];
        let t = 0;
        for (let i = 0; i < rows; i++) {
            z.push(wideRow(1234));
            y.push(t);
            t += i < rows / 2 ? 15 : 1;
        }
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z,
                    y,
                    zmin: 0,
                    zmax: 10,
                    colorscale: [
                        [0, 'blue'],
                        [1, 'red']
                    ],
                    showscale: false
                }
            ],
            layout()
        );
        canvasLayer.flush(gd);
    }

    it('keeps one-column peaks with non-uniform rows', async () => {
        await plotUneven();
        expect(gd._fullData[0]._canvasHeatmap.mips.length).toBeGreaterThan(0);
        expect(hotPixelsAt(1234)).toBeGreaterThan(0);
    });

    it('paints no seams between non-uniform rows thinner than a pixel', async () => {
        await plotUneven();
        const xa = gd._fullLayout.xaxis;
        const ya = gd._fullLayout.yaxis;
        const x = xa._offset + xa.c2p(100);
        let seams = 0;
        for (let py = ya._offset + 2; py < ya._offset + ya._length - 2; py++) {
            if (readPixel(gd, x, py)[3] < 255) seams++;
        }
        expect(seams).toBe(0);
    });

    it('paints a mip level only when a paint uses it', async () => {
        await plotWide(20);
        const state = () => gd._fullData[0]._canvasHeatmap;
        const levelOf = (factor) => state().mips.find((m) => m.factor === factor);

        // new rows with a carrier at column 3000
        for (let i = 0; i < 5; i++) {
            await Plotly.extendCanvas(gd, { z: [[wideRow(3000)]] }, [0], 20);
        }
        canvasLayer.flush(gd);
        const used = state().mips.filter((m) => !m.dirtyCount && !m.allDirty);
        expect(used.length).withContext('used').toBeGreaterThan(0);
        // the factor 2 level is not in use: it waits for a paint
        expect(levelOf(2).allDirty || levelOf(2).dirtyCount > 0).toBe(true);

        // zoom in: the factor 2 level gets its paint, with the new rows
        await Plotly.relayout(gd, { 'xaxis.range': [2700, 3300] });
        canvasLayer.flush(gd);
        expect(levelOf(2).dirtyCount).toBe(0);
        expect(levelOf(2).allDirty).toBe(false);
        expect(hotPixelsAt(3000))
            .withContext(
                'zoomed carrier ' +
                    state()
                        .mips.map((m) => m.factor + ':' + m.dirtyCount)
                        .join(',')
            )
            .toBeGreaterThan(0);

        // a color change while zoomed in, then zoom out: that level gets the new colors
        await Plotly.updateCanvas(
            gd,
            {
                colorscale: [
                    [
                        [0, 'blue'],
                        [1, 'lime']
                    ]
                ]
            },
            {},
            [0]
        );
        await Plotly.relayout(gd, { 'xaxis.autorange': true });
        canvasLayer.flush(gd);
        const xa = gd._fullLayout.xaxis;
        const ya = gd._fullLayout.yaxis;
        let green = 0;
        for (let dx = -1; dx <= 1; dx++) {
            const c = readPixel(gd, xa._offset + xa.c2p(3000) + dx, ya._offset + 10);
            if (c[1] > 200 && c[0] < 100) green++;
        }
        expect(green).withContext('green').toBeGreaterThan(0);
    });

    it('updates the mip levels on append and recolor', async () => {
        await plotWide(20);
        await Plotly.extendCanvas(gd, { z: [[wideRow(3000)]] }, [0], 20);
        await Plotly.extendCanvas(gd, { z: [[wideRow(3000)]] }, [0], 20);
        expect(hotPixelsAt(3000)).toBeGreaterThan(0);

        await Plotly.updateCanvas(gd, { zmin: [-1000], zmax: [1000] }, {}, [0]);
        expect(hotPixelsAt(1234)).toBe(0);
    });

    it('draws from the full texture when zoomed in', async () => {
        await plotWide(20);
        await Plotly.relayout(gd, { 'xaxis.range': [1200, 1300] });
        canvasLayer.flush(gd);
        expect(hotPixelsAt(1234)).toBeGreaterThan(0);
        expect(hotPixelsAt(1250)).toBe(0);
    });

    it('does not build mip levels for narrow textures', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: grid(10, 100, wave) }], layout());
        canvasLayer.flush(gd);
        expect(gd._fullData[0]._canvasHeatmap.mips).toBeUndefined();
    });
});

describe('heatmapcanvas row runs', () => {
    const { drawRowRuns } = require('../../../src/plots/cartesian/canvas_layer/draw_heatmap');
    const snap = (v) => Math.round(v);

    function runs(rowPx, start, capacity, tol) {
        const out = [];
        drawRowRuns(rowPx, rowPx.length - 1, start, capacity, tol, -Infinity, Infinity, snap, (texRow, n, a, b, flip) =>
            out.push({ texRow, n, a, b, flip })
        );
        return out;
    }

    it('draws rows with small jitter as a few runs, within the tolerance', () => {
        // 1000 rows of about 0.3 px, with jitter
        const rowPx = [];
        for (let i = 0; i <= 1000; i++) rowPx.push(i * 0.3 + 0.04 * Math.sin(i * 1.7));
        const out = runs(rowPx, 0, 1000, 0.5);
        expect(out.length).toBeLessThan(5);

        // the runs cover every row once, in order, and each inner edge stays
        // within the tolerance of its run's straight line
        let next = 0;
        for (const r of out) {
            expect(r.texRow).toBe(next);
            for (let k = 1; k < r.n; k++) {
                const line = rowPx[r.texRow] + ((rowPx[r.texRow + r.n] - rowPx[r.texRow]) * k) / r.n;
                expect(Math.abs(rowPx[r.texRow + k] - line)).toBeLessThanOrEqual(0.5 + 1e-9);
            }
            next += r.n;
        }
        expect(next).toBe(1000);
    });

    it('splits runs where the row spacing changes, and where the ring wraps', () => {
        // 10 rows of 10 px, then 20 rows of 1 px, starting 5 rows before the wrap
        const rowPx = [0];
        for (let i = 0; i < 30; i++) rowPx.push(rowPx[i] + (i < 10 ? 10 : 1));
        const out = runs(rowPx, 995, 1000, 0.5);
        expect(out.map((r) => [r.texRow, r.n])).toEqual([
            [995, 5],
            [0, 5],
            [5, 20]
        ]);
    });

    it('flips runs whose rows go towards lower pixels', () => {
        const rowPx = [];
        for (let i = 0; i <= 20; i++) rowPx.push(200 - i * 4);
        const out = runs(rowPx, 0, 100, 0.5);
        expect(out).toEqual([{ texRow: 0, n: 20, a: 120, b: 200, flip: true }]);
    });

    it('paints each uneven row in its own color', async () => {
        const gd = createGraphDiv();
        // 50 rows with uneven centers, values alternating 0 and 10
        const y = [];
        const z = [];
        for (let i = 0; i < 50; i++) {
            y.push(i + 0.2 * Math.sin(i * 1.7));
            z.push([i % 2 ? 0 : 10, i % 2 ? 0 : 10]);
        }
        await Plotly.newPlot(
            gd,
            [
                {
                    type: 'heatmapcanvas',
                    z,
                    y,
                    zmin: 0,
                    zmax: 10,
                    colorscale: [
                        [0, 'blue'],
                        [1, 'red']
                    ],
                    showscale: false
                }
            ],
            layout({ height: 340 })
        );
        for (let i = 1; i < 49; i++) {
            const px = dataPixel(gd, 0.5, y[i]);
            if (i % 2) expect(px[2]).toBeGreaterThan(200, 'row ' + i + ' blue');
            else expect(px[0]).toBeGreaterThan(200, 'row ' + i + ' red');
        }
        Plotly.purge(gd);
        destroyGraphDiv();
    });
});

describe('heatmapcanvas traces that empty and refill', () => {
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

    const scale = [
        [0, 'blue'],
        [1, 'red']
    ];
    // a spectrum line above a waterfall that starts empty
    function figure(z) {
        return [
            { type: 'scattercanvas', mode: 'lines', x: [0, 1, 2], y: [1, 2, 1], yaxis: 'y2' },
            { type: 'heatmapcanvas', z, zmin: 0, zmax: 10, colorscale: scale }
        ];
    }
    const figLayout = () =>
        layout({
            yaxis: { domain: [0, 0.6], autorange: true },
            yaxis2: { domain: [0.7, 1] },
            xaxis: { autorange: true }
        });

    const isRed = (c) => c[0] > 200 && c[1] < 80 && c[2] < 80 && c[3] > 200;
    const isBlue = (c) => c[2] > 200 && c[0] < 80 && c[1] < 80 && c[3] > 200;

    it('keeps a trace with an empty z visible, with the heatmap defaults', () => {
        const out = (traceIn) => {
            const gdLike = { data: [Object.assign({ type: 'heatmapcanvas' }, traceIn)], layout: {} };
            supplyAllDefaults(gdLike);
            return gdLike._fullData[0];
        };
        const empty = out({ z: [], colorscale: scale });
        expect(empty.visible).toBe(true);
        expect(empty.z).toEqual([]);
        expect(empty.colorscale).toEqual([
            [0, 'blue'],
            [1, 'red']
        ]);
        expect(empty.xgap).toBe(0);
        expect(empty.hoverongaps).toBe(true);
        expect(empty.showscale).toBe(true);
        expect(out({}).visible).toBe(false);
    });

    it('plots an empty waterfall, then appends its first rows on the fast path', async () => {
        await Plotly.newPlot(gd, figure([]), figLayout());
        expect(gd._fullData[1].visible).toBe(true);
        expect(gd.querySelector('.colorbar')).not.toBeNull();
        const fallbacks = spyFallback();

        await Plotly.extendCanvas(gd, { z: [[[10, 10, 10]]] }, [1], 50);
        await Plotly.extendCanvas(gd, { z: [[[0, 0, 0]]] }, [1], 50);
        expect(fallbacks()).toBe(0);
        expect(gd._fullData[1].z.length).toBe(2);
        expect(isRed(dataPixel(gd, 1, 0))).toBe(true);
        expect(isBlue(dataPixel(gd, 1, 1))).toBe(true);
    });

    it('empties and refills a waterfall on the fast path, in one batch with the spectrum', async () => {
        await Plotly.newPlot(gd, figure([[10, 10, 10]]), figLayout());
        const fallbacks = spyFallback();

        await Plotly.batchCanvas(gd, () => {
            Plotly.updateCanvas(gd, { y: [[2, 1, 2]] }, {}, [0]);
            Plotly.updateCanvas(gd, { z: [[]] }, {}, [1]);
        });
        expect(fallbacks()).toBe(0);
        expect(gd._fullData[1].visible).toBe(true);
        expect(isRed(dataPixel(gd, 1, 0))).toBe(false);

        await Plotly.batchCanvas(gd, () => {
            Plotly.updateCanvas(gd, { y: [[1, 1, 1]] }, {}, [0]);
            Plotly.updateCanvas(gd, { z: [[[0, 0, 0]]] }, {}, [1]);
        });
        expect(fallbacks()).toBe(0);
        expect(isBlue(dataPixel(gd, 1, 0))).toBe(true);
    });

    it('updates the colorbar of a zauto waterfall that empties and refills', async () => {
        await Plotly.newPlot(gd, [{ type: 'heatmapcanvas', z: [] }], layout());
        expect([gd._fullData[0].zmin, gd._fullData[0].zmax]).toEqual([-0.5, 0.5]);
        const fallbacks = spyFallback();

        await Plotly.updateCanvas(
            gd,
            {
                z: [
                    [
                        [1, 2],
                        [3, 40]
                    ]
                ]
            },
            {},
            [0]
        );
        expect(fallbacks()).toBe(0);
        expect([gd._fullData[0].zmin, gd._fullData[0].zmax]).toEqual([1, 40]);
        const ticks = Array.from(gd.querySelectorAll('.colorbar .cbaxis text')).map((t) => +t.textContent);
        expect(Math.max(...ticks)).toBeGreaterThan(20);
    });

    it('hovers nothing on an empty waterfall', async () => {
        await Plotly.newPlot(gd, figure([]), Lib.extendDeep(figLayout(), { hovermode: 'closest' }));
        Plotly.Fx.hover(gd, { xval: 1, yval: 0 }, 'xy');
        expect((gd._hoverdata || []).filter((d) => d.curveNumber === 1).length).toBe(0);
    });

    it('matches a fresh plot of the same data after it empties and refills', async () => {
        await Plotly.newPlot(gd, figure([[10, 5, 0]]), figLayout());
        await Plotly.updateCanvas(gd, { z: [[]] }, {}, [1]);
        await Plotly.extendCanvas(gd, { z: [[[0, 5, 10]]] }, [1], 50);
        canvasLayer.flush(gd);
        const after = gd.querySelector('canvas.canvas-layer').toDataURL();

        const gd2 = createGraphDiv();
        await Plotly.newPlot(gd2, figure([[0, 5, 10]]), figLayout());
        canvasLayer.flush(gd2);
        expect(gd2.querySelector('canvas.canvas-layer').toDataURL()).toBe(after);
        expect(gd2._fullLayout.yaxis.range).toEqual(gd._fullLayout.yaxis.range);
        Plotly.purge(gd2);
        gd2.remove();
    });
});
