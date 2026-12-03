# CLAUDE.md

This file guides Claude in this fork of plotly.js. It covers two kinds of work:

- **Work on plotly.js itself.** Follow the repository rules in @AGENTS.md. The rest of this file does not change them.
- **An app upgrade from an older plotly.js to this fork.** Follow the guide below. Use it for apps on plotly.js 1.x or 2.x, the versions that still have `heatmapgl`.

# Upgrade guide: plotly.js 1.x or 2.x to this fork

## What this fork is

This fork is plotly.js 4.3.0 with canvas traces for plots that update often:

| Addition | Use it for | Guide |
|---|---|---|
| `scattercanvas` trace | lines, markers, fills and error bars that redraw often. It takes every `scattergl` attribute. | [lib/scattercanvas.md](lib/scattercanvas.md) |
| `heatmapcanvas` trace | heatmaps, spectrograms and waterfalls. It takes every `heatmap` attribute. It replaces `heatmapgl`. | [lib/heatmapcanvas.md](lib/heatmapcanvas.md) |
| `Plotly.updateCanvas(gd, traceUpdate, layoutUpdate, traces)` | new data arrays, shapes, annotations, and heatmap colors, without the full redraw | both guides |
| `Plotly.extendCanvas(gd, update, indices, maxPoints)` | appended points or heatmap rows, without the full redraw | both guides |
| `Plotly.batchCanvas(gd, fn)` | several fast-path calls in one frame, with one autorange, one axis redraw and one repaint | both guides |

On a figure with a canvas trace, plotly also paints the shapes and annotations that the user cannot edit onto the canvas.

The fast paths take the arguments of `Plotly.update` and `Plotly.extendTraces`. If they cannot apply an update, they hand it to those functions. The result is still correct, only slower.

## Plan the upgrade in this order

1. Get the fork into the app (next section).
2. Run `Plotly.validate` on every figure the app makes. Fix each error.
3. Replace the removed functions and trace types.
4. Replace the removed and renamed attributes.
5. Check the changed defaults, with screenshots before and after.
6. Move the plots that update often to the canvas traces and fast paths.
7. Verify, with the checklist at the end.

Do steps 2 to 5 first, and keep the old trace types until they pass. Then do step 6. Mixing the two makes visual differences hard to trace.

## Step 1: get the fork into the app

The files in `dist/` are the upstream 4.3.0 build. **They do not contain the canvas traces.** Do not edit `dist/`. Build a bundle instead.

The build needs Node 22 and npm 10.

```sh
git clone https://github.com/cms26/plotly.js.git
cd plotly.js
npm i

# every trace, written to dist/plotly-app.min.js
npm run custom-bundle -- --out app

# or only the traces the app uses, which makes a smaller bundle
npm run custom-bundle -- --traces scatter,scattercanvas,heatmapcanvas,heatmap,bar --out app

# add --unminified for a readable dist/plotly-app.js
```

A bundle with `scatter`, `scattercanvas` and `heatmapcanvas` only is about 1.2 MB minified. Copy the bundle into the app. Then delete it from `dist/`, and do not commit it to this repository. Do not use `npm run bundle`, because it overwrites the committed files in `dist/`.

An app that imports `plotly.js` through a bundler can depend on the fork from GitHub. Then the bundler compiles `lib/index.js` and `src/`. Some files in `src/` are TypeScript. The bundler must compile TypeScript in `node_modules` (esbuild and Vite do this).

For a partial bundle, register the canvas traces:

```js
Plotly.register([require('plotly.js/lib/scattercanvas'), require('plotly.js/lib/heatmapcanvas')]);
```

## Step 2: validate every figure

`Plotly.validate(data, layout)` lists the attributes and trace types that the new version does not know. Run it on every figure, for example in a test or in a development build:

```js
const errors = Plotly.validate(figure.data, figure.layout);
if (errors.length) console.warn(errors.map((e) => e.msg));
```

**Plotly does not throw on removed traces or attributes.** It drops them without a message:

- A trace with `type: 'heatmapgl'` becomes an invisible `scatter`. The plot is empty.
- A trace with `type: 'pointcloud'` becomes a `scatter`.
- A string `title` is ignored. The title disappears.

So a figure that renders can still be wrong. Do not skip this step.

## Step 3: replace removed functions and trace types

### Functions

| Old | New | Removed in |
|---|---|---|
| `Plotly.plot(gd, data, layout)` | `Plotly.newPlot(gd, data, layout)` for a new plot, `Plotly.react(gd, data, layout)` for updates | 2.0 |
| `Plotly.d3` | import `d3` in the app | 2.0 |
| `Plotly.Queue` | no replacement. Keep undo history in the app. | 2.0 |
| methods of `Plotly.Fx` and `Plotly.Plots` that the app calls | check that each one still exists. 2.0 removed many of them. | 2.0 |
| jQuery events, such as `$(gd).on('plotly_click', …)` | `gd.on('plotly_click', …)` | 3.0 |
| AMD `define`/`require` loading of the bundle | a script tag, CommonJS or ES module import | 3.0 |
| `Plotly.Plots.graphJson(gd, dataOnly, mode, …)` | drop the `mode` argument | 4.0 |
| `Plotly.react`, `Plotly.restyle` or `Plotly.update` in a frame loop | `Plotly.updateCanvas`, on canvas traces | this fork |
| `Plotly.extendTraces` in a frame loop | `Plotly.extendCanvas`, on canvas traces | this fork |

### Trace types

| Old | New | Removed in |
|---|---|---|
| `heatmapgl` | `heatmapcanvas`. It takes the same attributes. Use `heatmap` if the plot does not update often. | 3.0 |
| `pointcloud` | `scattergl` with `mode: 'markers'`, or `scattercanvas` for up to tens of thousands of points | 3.0 |
| `contourgl` | `contour` | 2.0 |
| `area` | `barpolar` | 2.0 |
| `scattermapbox`, `choroplethmapbox`, `densitymapbox` | `scattermap`, `choroplethmap`, `densitymap`. The `mapbox` subplot becomes `map`. | 4.0 |
| `transforms` on any trace | do the filter, groupby or aggregation in the app before plotting | 3.0 |

## Step 4: replace removed and renamed attributes

| Old | New | Removed in |
|---|---|---|
| `title: 'text'`, on layout, axes, colorbars and legends | `title: {text: 'text'}` | 3.0 |
| `titlefont` | `title.font` | 3.0 |
| `titleposition`, `titleside`, `titleoffset` | `title.position`, `title.side`, `title.offset` | 3.0 |
| `bar.bardir` | `bar.orientation` | 3.0 |
| `annotation.ref` | `annotation.xref` and `annotation.yref` | 3.0 |
| `error_x.opacity`, `error_y.opacity` | the alpha of `error_x.color`, `error_y.color`, such as `rgba(0, 0, 0, 0.5)` | 3.0 |
| `scene.cameraposition` | `scene.camera` | 3.0 |
| `surface.zmin`, `zmax`, `zauto` | `surface.cmin`, `cmax`, `cauto` | 3.0 |
| axis `autotick` | `tickmode: 'auto'` | 3.0 |
| config `plot3dPixelRatio` | no replacement | 3.0 |
| `bar.t`, `bar.r`, `scatter.t`, `scatter.r`, `layout.radialaxis`, `layout.angularaxis` | `barpolar`, `scatterpolar` and `layout.polar` | 2.0 |
| all `*src` attributes, such as `xsrc`, and `layout.hidesources` | the data arrays themselves | 4.0 |
| trace `stream` | no replacement | 4.0 |
| config `showLink`, `linkText`, `sendData`, `showSources`, `showEditInChartStudio` | no replacement | 4.0 |
| config `mapboxAccessToken` | no replacement. The `*map` traces do not need a token. | 4.0 |

MathJax: 2.0 stopped loading the MathJax config by default. 4.0 dropped MathJax 2. Use MathJax 3 or 4.

## Step 5: check the changed defaults

These do not cause errors. They change what the user sees. Compare screenshots before and after.

| Change | Since | To keep the old look |
|---|---|---|
| `hovermode` defaults to `'closest'` | 2.0 | set `layout.hovermode` to the old value, such as `'x'` |
| the hover and spike buttons leave the modebar | 2.0 | add them with `layout.modebar.add` |
| `spikedistance` is `-1` and `spikesnap` is `'hovered data'` | 2.0 | set them on the layout and axes |
| `textposition` defaults to `'auto'` on `bar`, `histogram` and `waterfall` | 2.0 | set `textposition: 'none'` |
| legend and colorbar title fonts are larger | 2.0 | set `legend.title.font` and `colorbar.title.font` |
| `scattergl` selection event data matches `scatter` | 2.0 | update the code that reads the selected points |
| colors go through culori instead of TinyColor | 4.0 | see the list below |
| an overlaying axis defaults to `tickmode: 'sync'` | 4.0 | set `tickmode: 'auto'` on that axis |
| `splom` axes default to `matches: true` | 4.0 | set `matches: false` |
| `geo.fitbounds` defaults to `'locations'` | 4.0 | set `fitbounds: false` |
| `hoveranywhere` and `clickanywhere` events give data values in `xvals` and `yvals`. Date and category axes give strings, not numbers. | 4.0 | convert the values in the event handler |
| the double-click delay is 500 ms, not 300 ms | 4.1 | set config `doubleClickDelay: 300` |

The color change in 4.0 affects color strings:

- `rgb(0.5, 0.2, 0.1)` with 0–1 fractions no longer means percentages. Use 0–255 values.
- `hsv()` strings are not valid.
- `rgb()` takes an alpha now, so `rgb(255, 0, 0, 0.5)` is half transparent.
- Strings that are not valid CSS are rejected, for example `hsl(120, 50% 50%)`.
- Automatic text and border colors follow the WCAG contrast ratio. Labels on mid-tone fills can switch from dark to white.

## Step 6: move the plots that update often to the canvas

Move a plot only if it updates often, such as a live trace, a spectrogram or a waterfall. Static plots gain nothing.

### Choose the trace type

| The app has | Use |
|---|---|
| `heatmapgl`, or `heatmap` that updates often | `heatmapcanvas` |
| `scattergl` or `scatter` lines that update often, with up to tens of thousands of points per trace | `scattercanvas` |
| `scattergl` with hundreds of thousands of points per trace | keep `scattergl` |
| many WebGL plots on one page, which hit the browser limit on WebGL contexts | `scattercanvas` and `heatmapcanvas`. They use no WebGL. |

Change `type` only. Keep every other attribute, so that the screenshots stay comparable.

### Change the update calls

| Old call in the frame loop | New call |
|---|---|
| `Plotly.react(gd, data, layout)` with new `y` | `Plotly.updateCanvas(gd, {y: [y0, y1]}, {}, [0, 1])` |
| `Plotly.react` with new `shapes` or `annotations` | `Plotly.updateCanvas(gd, {}, {shapes, annotations})` |
| `Plotly.extendTraces(gd, {y: [[v]]}, [0], max)` | `Plotly.extendCanvas(gd, {y: [[v]]}, [0], max)` |
| `Plotly.extendTraces(gd, {z: [[row]], y: [[t]]}, [0], max)` on a spectrogram | `Plotly.extendCanvas(gd, {z: [[row]], y: [[t]]}, [0], max)` |
| `Plotly.restyle(gd, {zmin, zmax})` from a dB range control | `Plotly.updateCanvas(gd, {zmin: [lo], zmax: [hi]}, {}, [0])` |
| `Plotly.restyle(gd, {colorscale: name})` from a colormap control | `Plotly.updateCanvas(gd, {colorscale: [name]}, {}, [0])` |
| a spectrum update and a waterfall append in one frame | both calls inside `Plotly.batchCanvas`, as shown below |
| `Plotly.react` that removes a trace while it has no points, or adds it back | keep the trace in the figure, and send empty arrays: `Plotly.updateCanvas(gd, {x: [[]], y: [[]]}, {}, [i])` |
| `Plotly.react` or `Plotly.restyle` that clears a waterfall | `Plotly.updateCanvas(gd, {z: [[]]}, {}, [i])`, then append rows with `extendCanvas` as before |

Keep style changes, titles and axis settings on `Plotly.update` or `Plotly.relayout`. Do not mix them into the frame loop, because they make the call fall back.

The fast paths emit no `plotly_afterplot`, `plotly_restyle` or `plotly_update` events. If the app listens to these events after each frame, call the listener code directly.

### Spectrum display with a waterfall

A spectrum analyzer shows the current spectrum as a line and appends each spectrum to a waterfall. Put both traces in one figure and share the frequency axis. Then zoom and pan move both. Update both in one batch, so the canvas paints once per frame:

```js
Plotly.newPlot(gd, [
    { type: 'scattercanvas', x: freq, y: spectrum, mode: 'lines', yaxis: 'y' },
    { type: 'heatmapcanvas', z: history, x0: f0, dx: df, zmin: -100, zmax: -40, yaxis: 'y2' }
], {
    xaxis: { anchor: 'y2' },
    yaxis: { domain: [0.62, 1], range: [-100, -40] },
    yaxis2: { domain: [0, 0.58] }
});

function onSpectrum(spectrum) {
    Plotly.batchCanvas(gd, () => {
        Plotly.updateCanvas(gd, { y: [spectrum] }, {}, [0]);
        Plotly.extendCanvas(gd, { z: [[spectrum]] }, [1], MAX_ROWS);
    });
}
```

- **Allocate a new array for each spectrum.** The waterfall keeps a reference to every row. If the app reuses one buffer, every row points at the latest spectrum. The screen looks right until a recolor or a hover, then it shows wrong values. The same array can go to both traces, as long as the app does not change it later.
- Send typed arrays, such as `Float32Array`, without a copy.
- Data that the server downsampled to the window width draws at full resolution.
- Wider data is handled in plotly. The line keeps the first, last, lowest and highest point of each pixel column, so peaks stay. The waterfall draws from max-reduced copies, so a one-bin carrier stays visible. With more than one bin per device pixel, each waterfall pixel shows the peak of its bins, as a spectrum analyzer's peak detector does. The noise floor then looks a little brighter and smoother.

### Spectrogram and waterfall setup

- Put time on the x axis: one spectrum per `z` row, with `transpose: true`. Send `x` with the rows.
- Prefer `x0` and `dx` to a growing `x` array. Then the time axis does not redraw each frame.
- Set `zmin` and `zmax` to the dB range. With `zauto`, a range change recolors the whole matrix.
- If spectra arrive faster than the display refreshes, collect them. Send one `extendCanvas` call per animation frame.
- For a time axis, keep a time window, not a row count. Pass the number of rows in the window as `maxPoints` on each call. Then the waterfall scrolls at the same speed at any row rate. The texture grows in steps, so a `maxPoints` that changes on each call is cheap.
- Labels on the waterfall in data coordinates: use line shapes with `label`, not annotations. Annotations pad the autorange by their text size, so the time axis wobbles when they enter or leave.

### App-side tips for the frame loop

These need no change to the fork. Each one was measured in the demo spectrum analyzer.

- **Send one `batchCanvas` call per display frame.** If data arrives faster, keep the latest spectrum and merge the waterfall rows (next item). Send them from `requestAnimationFrame`.
- **Cap the waterfall rows at a few per pixel.** A 330-pixel waterfall cannot show 7,200 rows. Keep about 1,200 rows: merge the spectra that arrive within one row interval into one row, with the peak of each bin. A 120 s window at 60 frames per second then needs 1,200 rows, not 7,200, and the texture stays small.
- **Keep a time window, not a row count** (see "Spectrogram and waterfall setup").
- **Keep traces that come and go in the figure, with empty arrays while they have no points.** A `scattercanvas` trace that empties or gets points again, or a `heatmapcanvas` waterfall that is cleared and gets rows again, stays on the fast path, in the same call as the other traces. Do not remove and add the trace, and do not split the call for it: each costs a full redraw. Remove old workarounds that do this. An empty trace keeps its legend item; report that to the user (see "Known differences").
- **Keep the shapes and annotations that do not change equal from frame to frame.** `updateCanvas` keeps the full item of an item that equals an old item, at any index, and skips its defaults (about 55 µs for each item). A new object with the same content counts as equal. A value that changes a little on each frame, such as a marker position, makes the item new.
- **Send fewer shapes and annotations per frame.** Each changed item costs its defaults, and each annotation costs a text layout. Update markers that move only when their value changes.
- **Use line shapes with `label` for labels in data coordinates on a scrolling axis.** Annotations pad the autorange by their text size.
- **Use `fixedrange` to limit zoom to one direction.** A drag on a subplot with a fixed y axis zooms in x only. Axes in one `matches` or `scaleanchor` group share `fixedrange`, so give a subplot its own axis if only it must be fixed.
- **Send typed arrays, and a new array for each spectrum.** The waterfall keeps a reference to every row.
- **Do not read layout in the frame loop**, such as `getBoundingClientRect` or `offsetWidth`. It forces the browser to lay out the page in the middle of the frame.
- **Stop the updates while the tab is hidden** (`document.hidden`). The browser throttles timers in a hidden tab, but each update that runs still costs a frame.
- Settings that did not help: `ticklabeloverflow: 'allow'` on the time axes made no measurable change.

### Reference numbers

Measured in headless Chrome. Use them to check that the fast paths are in use, not as targets.

| Plot | Old | New |
|---|---|---|
| 4 lines of 4,000 points, a fill, 30 shapes, 15 annotations: one frame | about 25 ms with `Plotly.react` | about 6 ms with `Plotly.updateCanvas` |
| 1024 × 1500 waterfall: one new row, scrolling time axis | about 420 ms with `heatmap` and `Plotly.extendTraces` | about 2–4 ms with `heatmapcanvas` and `Plotly.extendCanvas` |
| the same, with a fixed time axis (`x0` and `dx`) | — | about 0.7 ms |
| the same: dB range change | about 55 ms with `Plotly.restyle` | about 26 ms with `Plotly.updateCanvas` |
| the same: colormap change | — | about 14 ms with `Plotly.updateCanvas` |
| the same: hover right after a new row | about 55 ms | about 2 ms |

Spectrum line plus a 600-row waterfall in one figure, one spectrum per frame, in `Plotly.batchCanvas`:

| Bins | Both calls, separate | Both calls, in `batchCanvas` | One repaint, such as a pan frame |
|---|---|---|---|
| 1,024 | 1.9–3.4 ms | 0.8 ms | 0.4 ms |
| 8,192 | 5.8–16 ms | 3.3 ms | 1.4 ms |
| 32,768 | 13–24 ms | 8.9 ms | 4.7 ms |

The demo spectrum analyzer: spectrum, max hold, a waterfall of up to 1,200 rows with a time axis, a channel-power strip, about 30 shapes and 10 annotations, one `batchCanvas` call per frame. Plotly time per frame, median:

| Fork version | 60 frames per second | One frame per 250 ms |
|---|---|---|
| before the changes of December 2026 | 8.0 ms | 8.2 ms |
| batched autorange, translate-only tick label boxes | 6.0 ms | 6.5 ms |
| reused shapes and annotations, row runs, coordinate cache, tick label overflow check once per axis | 3.5 ms | 5.0 ms |
| reuse at any index, no `doAutoMargin` for an unchanged margin push, cached waterfall time edges | 3.3 ms | 4.2 ms |
| mip levels colored only when a paint uses them | 3.0 ms | 3.4 ms |
| line decimation without an allocation per point | 2.75 ms | 3.35 ms |

The rows are measured on different runs. The machine noise is about ±0.5 ms, so compare builds in the same run.

What is left: the axis redraw of the two scrolling time axes (about 1 ms), the repaint (about 2.5 ms, of which shape labels are about 0.5 ms), and layout defaults for the shapes and annotations that changed.

If a frame costs much more than these numbers, an update probably falls back. Count the `plotly_update` events, or set a breakpoint in `Plotly.update` and `Plotly.extendTraces`.

### Known differences from the SVG traces

- Shapes with `layer: 'below'` paint above the gridlines, not under them.
- The canvas sits above the axis lines, as the `scattergl` canvas does.
- Canvas text supports `<br>`, `<b>` and `<i>`. It drops other tags and keeps their text.
- Shapes and annotations that the user can edit stay in SVG. So do annotations with `hovertext`, `captureevents`, links or MathJax.
- `heatmapcanvas` with `zsmooth: 'best'` uses the browser's smoothing, as `'fast'` does.
- A `scattercanvas` line with more than two points per pixel column draws the first, last, lowest and highest point of each column. It covers the same pixels as the full line.
- A `heatmapcanvas` with more columns than device pixels shows the peak of the columns in each pixel.
- After a fast-path update, a lines-only `scattercanvas` trace keeps its coordinate arrays, not one calcdata item per point. Hover and selection build the full calcdata when they need it. Code that reads `gd.calcdata` directly must not expect one item per point.
- Range-slider previews do not show canvas traces.
- A `scattercanvas` trace with an empty `x` or `y` array stays visible, with no points, and keeps its legend item. In `scatter` and `scattergl`, it is hidden. This keeps a trace that empties and gets points again on the fast paths.
- A `heatmapcanvas` trace with an empty `z` array stays visible, with no cells, and keeps its colorbar. In `heatmap`, it is hidden. With `zauto`, its color range is -0.5 to 0.5 until it has values.
- When every trace on an autoranged axis is empty after a fast-path update, the axis keeps its last range. A full redraw shows the default range.

## Step 7: verify

- [ ] `Plotly.validate` returns no errors for any figure.
- [ ] Each changed plot matches its old screenshot, apart from the defaults in step 5 that the app accepted.
- [ ] After many fast-path updates, the plot matches a fresh `Plotly.newPlot` of the same final data.
- [ ] Hover, zoom, pan, double-click, legend clicks and `Plotly.toImage` work on each changed plot.
- [ ] The frame loop makes no `Plotly.react`, `Plotly.restyle` or `Plotly.extendTraces` calls.
- [ ] The frame times are close to the reference numbers.

## Rules for Claude during an upgrade

- Do steps 2 to 5 before step 6. Keep each step in its own commit.
- Change the trace type and the update calls only. Do not restyle a plot in the same change.
- Run `Plotly.validate` again after each step.
- Report every default from step 5 that changes what the user sees, and ask before keeping or reverting it.
- Report each update call that falls back to the full pipeline, and why.
- Report every item from "Known differences from the SVG traces" that affects the app.
- Never state that a plot matches or that a frame time improved unless you measured it.

# Notes for sessions that work on the canvas code

Read this before you change the canvas traces or the fast paths. Follow @AGENTS.md for the process. [CHANGELOG.md](CHANGELOG.md) lists the fork changes under "Unreleased (cms26 fork)".

## Where the code is

| File | Role |
|---|---|
| `src/plots/cartesian/canvas_layer/index.ts` | the canvas element, `repaint`, `requestRepaint` (one per microtask), `repaintOrDefer` (for `batchCanvas`), `flush` |
| `src/plots/cartesian/canvas_layer/eligibility.ts` | which shapes and annotations go on the canvas |
| `src/plots/cartesian/canvas_layer/draw_traces.ts` | the paint order per subplot, scatter geometry, markers, text, error bars |
| `src/plots/cartesian/canvas_layer/line_segments.ts` | the M4 decimation of dense linear lines. It maps linear and date axes with `_m` and `_b` and the rounding of `l2p`, not through `c2p`, and allocates arrays only for the points it draws. |
| `src/plots/cartesian/canvas_layer/draw_heatmap.ts` | the heatmap texture: lookup table, ring buffer, `Float32Array` values, column mip levels, hover view |
| `src/plots/cartesian/canvas_layer/draw_shapes.ts`, `draw_annotations.ts`, `text.ts` | shapes, annotations and text on the canvas |
| `src/plot_api/update_canvas.ts`, `extend_canvas.ts`, `batch_canvas.ts` | the fast paths |
| `src/plot_api/canvas_heatmap_edges.ts` | the heatmap cell edges for the fast paths |
| `src/traces/scattercanvas/lazy.ts` | the lazy calcdata of lines-only traces |
| `src/traces/heatmapcanvas/hover.ts` | heatmap hover without a `cd0.z` rebuild |

The trace folders keep a JavaScript `index.js`, because `tasks/generate_entry_point_types.mjs` reads it. Their other files are TypeScript. JavaScript callers require TypeScript defaults with `.default`.

## Invariants

- One `<canvas class="canvas-layer">` per figure, in `_glcontainer`. Plot code asks for a repaint. It never paints a trace by itself.
- Paint order per subplot: zorder, then heatmaps under scatter traces, then trace index. Shapes below, traces, shapes above, annotations.
- A heatmap texture with user rows keeps logical row `i` at texture row `(start + i) % capacity`. `trace.z[i]` is logical row `i`. The `values` array, the mip levels, `rowMin` and `rowMax` use the same rows.
- The mip levels keep their `values` up to date on each append, for every level. Their canvas is colored only when a paint picks the level (`paintMipLevel` in `pickMipLevel`). Rows that changed since then are in `dirty`; after a color change or a build, `allDirty` is set. So the canvas of a level that no paint uses can be out of date. Read the `values`, not the canvas.
- `cd0._canvasZStale` marks a heatmap `cd0.z` that appends left out of date. Hover uses `makeZView`. Cell labels call `refreshCalcdata`.
- `cd0._canvasLines` marks lazy scatter calcdata. `materialize` replaces it in `gd.calcdata` for hover and selection.
- A `scattercanvas` trace with an empty array has `visible: true` and `_length: 0` (`defaults.ts`). Only a trace with no `x` and no `y` gets `visible: false`: `handleXYDefaults` sets `_length` only when an array is there. Its calcdata is one `{x: BADNUM, y: BADNUM}` item, from `plots.doCalcdata`, `recalcTraces` or `materialize`. `applyTraceUpdate` takes a length of 0 as valid for these traces.
- A `heatmapcanvas` trace with an empty `z` array keeps `visible: true` (`heatmapcanvas/defaults.ts` runs the heatmap defaults with a one-cell stand-in `z`, then puts the empty array back). `heatmapcanvas/calc.ts` gives it empty `_extremes`, the color range of no values, and a calcdata item with empty `x`, `y` and `z`, and no texture. `extendCanvas` takes the first rows of an empty trace with a heatmap calc of that trace and a new texture, because an empty trace has no column edges. Use `isEmptyZ` to test for it.
- The fast paths call `repaintOrDefer`, not `repaint`, so that `batchCanvas` can merge repaints.
- In a batch, `updateRanges` only saves the ranges from before the batch. `batchCanvas` calls `flushRanges` at the end, then repaints. So axis ranges inside a batch are the old ones.
- Tick labels of a scrolling axis get a new `translate` on each draw. `Drawing.bBox` shifts the cached box for a translate-only transform. Without that, each label is cloned and measured on each frame.
- A fast path that cannot apply an update hands the whole update to `Plotly.update` or `Plotly.extendTraces`. It never applies part of it.
- `updateCanvas` sets `fullLayout._reuseItem` for the time of its shapes and annotations defaults. `handleArrayContainerDefaults` then keeps the old full item of an input item that is deeply equal to an old input item: first the item at the same index, then any item with the same JSON. Each old item is kept once. A kept item gets its new `_index` and `_input`, and joins the `_shapeIndices` or `_annIndices` of its old axes. Autorange and drawing still run for kept items.
- `applyRanges` sets `gd._canvasAxisDraw` while it redraws axes. Then `Plots.autoMargin` skips `doAutoMargin` when the push equals the old push and a `WeakSet` marks the full layout as up to date. The mark is not a private key, because `relinkPrivateKeys` would copy it to a new full layout. Other redraws, such as a zoom, call `doAutoMargin` as before.
- `heatmapcanvas` rows with uneven edges draw as runs: consecutive rows whose edges stay within half a device pixel of a straight line take one `drawImage` (`drawRowRuns`). A run stops where the ring buffer wraps. Rows that go towards lower pixels draw flipped.
- Lines-only `scattercanvas` traces, and the `heatmapcanvas` edges on the fast paths, convert their coordinates with `cachedCalcdata` (`src/plots/cartesian/cached_calcdata.ts`). It keeps a copy of the last input and output, and converts only the values that are not a run of the old values. This makes a sliding window on a date axis cheap.
- `_adjustTickLabelsOverflow` checks every label of an axis. `positionLabels` calls it once after its loop, not once for each label.
- New shapes and annotations get their private keys, such as `_extremes`, from the old items at the same index. A fast path that replaces them must compute their autorange again: shapes with `calcAutorange`, annotations with `calcAutorange.fromDrawn` after they draw.
- A color range change must redraw the colorbar. A bug once dropped this when every trace in the update took the heatmap z path.

## How to test

- Unit tests: `test/jasmine/tests/scattercanvas_test.js` and `heatmapcanvas_test.js`. Also run the `heatmap` suite after a change to `src/traces/heatmap/plot.js`.
- The karma config has no headless Chrome. Point `CHROME_BIN` at a wrapper that adds `--headless=new --no-sandbox` and drops empty arguments, then run `npm run test-jasmine -- <suite> --nowatch`.
- Under headless Chrome, about 74 `shapes` tests and about 11 `annotations` tests fail on drag-cover timeouts. The upstream code fails the same tests, so compare failing test names with an upstream checkout before you blame a change.
- `npm run schema` builds `build/plotly.js`, which browser checks can load. Never edit `dist/`, and do not run `npm run bundle`.
- `Plotly.Fx.hover` runs at most once per 50 ms. A hover benchmark must wait between calls, or most calls do nothing.
- Compare canvas output with the SVG trace pixel by pixel, and compare a plot after fast-path updates with a fresh plot of the same final data.
- Measure frame times from the call to a forced layout read, such as `gd.getBoundingClientRect()`, over many frames. Report medians.
