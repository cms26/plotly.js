# Converting `heatmapgl` and `heatmap` plots to `heatmapcanvas`

This guide is for an agent that converts an app's heatmaps, spectrograms or waterfalls to `heatmapcanvas`. Read it before you edit the app code. For line plots, read [scattercanvas.md](scattercanvas.md).

## What `heatmapcanvas` is

`heatmapcanvas` is a cartesian trace type with the attributes of `heatmap`. It paints on the same 2D canvas as `scattercanvas`, not into an SVG `<image>`.

plotly.js v3 removed `heatmapgl`. `heatmapcanvas` replaces it for plots that update often.

- **Color once.** Plotly colors each `z` cell once, through a 2048-color lookup table, into a texture with one texel per cell. Zoom and pan redraw the texture. They do not color the cells again.
- **Append rows only.** `Plotly.extendCanvas` writes the new `z` rows into a ring buffer. A waterfall frame colors one row, not the whole matrix.
- **No SVG pipeline per frame.** The fast paths skip `Plotly.react`. They update only the changed trace, autorange, and repaint the canvas.

| Code | Role |
|---|---|
| `src/traces/heatmapcanvas/` | the trace module: `index.js` registers it, the `.ts` files hold attributes, plot and hover |
| `src/plots/cartesian/canvas_layer/draw_heatmap.ts` | the texture, the lookup table, the ring buffer and the painting |
| `src/plot_api/extend_canvas.ts` | `Plotly.extendCanvas` |
| `src/plot_api/update_canvas.ts` | `Plotly.updateCanvas` |
| `test/jasmine/tests/heatmapcanvas_test.js` | the jasmine suite: `npm run test-jasmine -- heatmapcanvas --nowatch` |

## Step 1: change the trace type

Replace `type: 'heatmap'` or `type: 'heatmapgl'` with `type: 'heatmapcanvas'`. Change nothing else in the trace.

`heatmapcanvas` accepts every `heatmap` attribute. A jasmine test checks this against the plot schema. The `heatmapgl` attributes are a subset of the `heatmap` attributes, so old `heatmapgl` figures convert too.

If the app loads a partial bundle, register the trace: `Plotly.register(require('plotly.js/lib/heatmapcanvas'))`. Only `lib/index.js`, the full bundle, registers it now.

## Step 2: replace the per-frame update

### Waterfall or spectrogram: one new row per frame

Before:

```js
function onSpectrum(spectrum, time) {
    Plotly.extendTraces(gd, { z: [[spectrum]], y: [[time]] }, [0], MAX_ROWS);
}
```

After:

```js
function onSpectrum(spectrum, time) {
    Plotly.extendCanvas(gd, { z: [[spectrum]], y: [[time]] }, [0], MAX_ROWS);
}
```

The arguments follow `Plotly.extendTraces(gd, update, indices, maxPoints)`:

- `update.z` holds a list of new rows per trace: `{z: [[row1, row2]]}` for one trace.
- Append the row coordinate with the rows when the trace has one. That is `y` normally and `x` with `transpose: true`. With `y0` and `dy` instead of an array, send `z` only.
- `maxPoints` keeps the last rows. It must be a positive number, or one positive number per trace.
- Rows can be plain arrays or typed arrays, such as `Float32Array`.
- `text`, `hovertext` and `customdata` can grow with the rows, if the trace already has them as 2D arrays.

To put time on the x axis, keep one spectrum per `z` row and set `transpose: true`. Then send `x` with the rows.

- For a time axis, keep a time window, not a row count. Pass the number of rows in the window as `maxPoints` on each call. Then the waterfall scrolls at the same speed at any row rate. The texture grows in steps, so a `maxPoints` that changes on each call is cheap.
- Labels on the waterfall in data coordinates: use line shapes with `label`, not annotations. Annotations pad the autorange by their text size, so the time axis wobbles when they enter or leave.

**Allocate a new array for each row.** The trace keeps a reference to every row. If the app reuses one buffer, every row points at the latest data. The screen looks right until a recolor or a hover, then it shows wrong values.

### A spectrum line and a waterfall in one frame

Put both calls inside `Plotly.batchCanvas`, so the canvas paints once:

```js
Plotly.batchCanvas(gd, () => {
    Plotly.updateCanvas(gd, { y: [spectrum] }, {}, [0]);
    Plotly.extendCanvas(gd, { z: [[spectrum]] }, [1], MAX_ROWS);
});
```

The same array can go to both traces, if the app does not change it later.

### More columns than pixels

When a heatmap has more columns than device pixels, plotly draws from max-reduced copies of the texture. Each copy has half the columns of the one before. Each pixel then shows the peak of its columns, so a one-bin carrier stays visible. The noise floor looks a little brighter and smoother, as with a peak detector. Between one and two columns per pixel, columns show in pairs.

Data that the server downsampled to the plot width draws from the full texture.

`extendCanvas` also appends points to `scattercanvas` traces. That replaces `Plotly.extendTraces` for streaming lines.

### A waterfall that empties and gets rows again

A trace whose `z` is an empty array stays visible, with no cells. It keeps its colorbar and its legend item, and stays out of autorange and hover. With `zauto`, its color range is -0.5 to 0.5 until it has values. So a waterfall can start empty, be cleared with `Plotly.updateCanvas(gd, {z: [[]]}, {}, [i])`, and get rows again with `extendCanvas` or `updateCanvas`, all on the fast path. A trace with no `z` at all is hidden, as in `heatmap`.

When every trace on an autoranged axis is empty after a fast-path update, the axis keeps its last range. A full redraw shows the default range instead.

### Whole matrix per frame

Use `Plotly.updateCanvas(gd, {z: [newZ]}, {}, [0])`. It skips heatmap calc. It writes the new values into the texture, updates the cell edges, and repaints. A 1024 × 1500 matrix takes about 25 ms, against about 100 ms with `Plotly.react`. Use `extendCanvas` when the data arrives as rows.

### dB range and colormap controls

Send color changes to `Plotly.updateCanvas`, not `Plotly.restyle`:

```js
Plotly.updateCanvas(gd, { zmin: [-110], zmax: [-30] }, {}, [0]);
Plotly.updateCanvas(gd, { colorscale: ['Jet'] }, {}, [0]);
```

The keys are `zmin`, `zmax`, `zmid`, `zauto`, `colorscale` and `reversescale`. Wrap each value in a list with one value per trace, as `Plotly.restyle` does. One colorscale array, such as `[[0, 'black'], [1, 'red']]`, applies to every trace. Setting `zmin` or `zmax` turns `zauto` off, and setting `colorscale` turns `autocolorscale` off, as `Plotly.restyle` does.

Plotly keeps every cell value in a `Float32Array` next to the texture. A color change recolors from those values and redraws the colorbar. Nothing else changes. On a 1024 × 1500 spectrogram, a dB range change takes about 26 ms and a colormap change about 14 ms, against about 55 ms with `Plotly.restyle`. That is fast enough for a slider. Do not mix color keys with data keys in one call, because the mixed call goes to `Plotly.update`.

### What takes the fast path

| Update | Fast path |
|---|---|
| `extendCanvas` with `z` rows, plus the row coordinate and 2D `text`, `hovertext` or `customdata` | yes |
| `extendCanvas` that changes the column coordinate (`x`, or `y` with `transpose`) | no |
| `extendCanvas` without the row coordinate on a trace that has a row coordinate array | no |
| a trace with `connectgaps: true`, `xperiod` or `yperiod`, or 1D `z` with `x`, `y`, `z` columns | no |
| a trace on a shared `coloraxis` | no |
| `maxPoints` that is not positive | no |
| `updateCanvas` with `x`, `y`, `z` or other data arrays | yes |
| `updateCanvas` with color keys only (`zmin`, `zmax`, `zmid`, `zauto`, `colorscale`, `reversescale`) | yes |
| `updateCanvas` that mixes color keys with other keys | no |

If any part of an update cannot take the fast path, the call hands the whole update to `Plotly.extendTraces` or `Plotly.update`. The result is still correct, only slower.

## Step 3: choose the color range

- **Fixed `zmin` and `zmax`.** This is the fastest choice. New rows are colored, and nothing else changes.
- **`zauto`.** Plotly keeps the z range of each row, so the range is cheap to update. When a row changes the range, plotly colors the whole texture again and redraws the colorbar. With noisy data that can happen often. Prefer fixed ranges for live data.

## Hover while streaming

Hover reads the hovered cell straight from the `z` rows of the trace. It does not rebuild plotly's copy of `z` after each frame. A hover right after an append takes about 2 ms on a 1024 × 1500 spectrogram, against about 55 ms when plotly rebuilds that copy.

## Spectrogram setup

- Put time on x: one spectrum per `z` row, with `transpose: true`.
- Prefer `x0` and `dx` to a growing `x` array. The newest frame then lands at the same place, so the time axis does not redraw. A frame costs about 0.7 ms, against about 3.6 ms with a scrolling time axis.
- Fix `zmin` and `zmax` to the dB range, and give users `updateCanvas` color controls.
- If spectra arrive faster than the display refreshes, collect them and send one `extendCanvas` call per animation frame.

## Axis ranges

- An axis with a fixed range keeps it, and no axis redraws.
- An autoranged time axis follows the newest rows. Its ticks redraw every frame, which costs about 1 ms.
- When the user zooms or pans, the axes stop autoranging, so the user's view stays. A double-click turns autorange back on.

## Known differences from SVG `heatmap`

- `zsmooth: 'best'` uses the browser's bilinear smoothing, as `'fast'` does. SVG `heatmap` computes `'best'` per pixel. The two look almost the same, except at the outer cells.
- Cell labels (`texttemplate`) support `<br>`, `<b>` and `<i>`. Other tags drop and keep their text.
- `heatmapcanvas` paints above the axis lines, as the `scattergl` canvas does.
- With more columns than device pixels, each pixel shows the peak of its columns, not one sampled column.
- The fast paths emit no `plotly_afterplot`, `plotly_restyle` or `plotly_update` events.
- Range-slider previews do not show canvas traces.
- A trace with an empty `z` array stays visible, with its colorbar. In `heatmap`, it is hidden.

## Verify the conversion

1. Render the old `heatmap` and the new `heatmapcanvas` side by side. They must match pixel for pixel, apart from the text antialiasing of cell labels.
2. After many `extendCanvas` calls, plot the final data in a fresh figure and compare. The two must match.
3. Check that the figure has a canvas and no SVG heatmap image:
   ```js
   gd.querySelectorAll('canvas.canvas-layer').length === 1;
   gd.querySelectorAll('.heatmaplayer image').length === 0;
   ```
4. Hover a cell, zoom, pan, double-click, and export with `Plotly.toImage`.
5. Time the frame loop before and after the change. As a reference, a 1024 × 1500 waterfall with one new row per frame took about 420 ms per frame with `heatmap` and `Plotly.extendTraces`, and about 2 ms with `heatmapcanvas` and `Plotly.extendCanvas`, in headless Chrome.

## Rules for the agent

- Change the trace type and the update calls only. Do not restyle the figure in the same change, so that the visual comparison stays valid.
- Do not keep `Plotly.react` or `Plotly.extendTraces` in the frame loop, because they remove most of the gain.
- Report which calls fall back to the full pipeline, and why.
- Report every item from "Known differences from SVG `heatmap`" that affects the app.
