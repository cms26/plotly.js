# Converting `scattergl` plots to `scattercanvas`

This guide is for an agent that converts an app from `scattergl` to `scattercanvas`. Read it before you edit the app code.

## What `scattercanvas` is

`scattercanvas` is a cartesian trace type. It paints lines, markers, point text, fills and error bars on one 2D `<canvas>` per figure. On a figure that holds a `scattercanvas` trace, shapes and annotations also go on that canvas, unless they need mouse events.

`Plotly.updateCanvas` is the fast path for frequent updates. It skips the general `Plotly.react` pipeline. It recalculates only the traces it gets, repaints the canvas, and redraws axes only when autorange changes a range.

Use it for plots that redraw often, with up to tens of thousands of points per trace. Keep `scattergl` for hundreds of thousands of points per trace.

| Code | Role |
|---|---|
| `src/traces/scattercanvas/` | the trace module: `index.js` registers it, the `.ts` files hold attributes, defaults and plot |
| `src/plots/cartesian/canvas_layer/*.ts` | the canvas painter for traces, shapes and annotations |
| `src/plot_api/update_canvas.ts` | `Plotly.updateCanvas` |
| `lib/scattercanvas.md` | this guide |
| `test/jasmine/tests/scattercanvas_test.js` | the jasmine suite: `npm run test-jasmine -- scattercanvas --nowatch` |

## Step 1: change the trace type

Replace `type: 'scattergl'` with `type: 'scattercanvas'`. Change nothing else in the trace.

`scattercanvas` accepts every `scattergl` attribute. A jasmine test checks this against the plot schema. It also accepts these `scatter` attributes: `cliponaxis`, `line.simplify`, `line.smoothing` with `line.shape: 'spline'`, `zorder`, and the `textfont` options `lineposition`, `shadow` and `textcase`.

Search the app for every place that creates or compares the type string:

```bash
grep -rn "scattergl" <app-source-dir>
```

Watch for these cases:

- code that branches on `trace.type === 'scattergl'`, such as hover handlers, export code and test fixtures
- data from a backend or a saved figure JSON that carries the type
- the `plotly_hover`, `plotly_click` and `plotly_selected` events. They work, and the point data has the same fields.

If the app loads a partial bundle, such as `plotly-gl2d` or `plotly-cartesian`, make sure that the bundle registers `scattercanvas`. Only `lib/index.js` (the full bundle) registers it now. For a custom bundle, add `require('plotly.js/lib/scattercanvas')` to the `Plotly.register` list.

## Step 2: replace the per-frame update

The speed comes from the update call, not from the trace type. A `Plotly.react` call on every frame still rebuilds the whole figure.

Before:

```js
function onFrame(frame) {
    figure.data[0].y = frame.floor;
    figure.data[1].y = frame.psd;
    figure.layout.shapes = makeShapes(frame);
    figure.layout.annotations = makeAnnotations(frame);
    Plotly.react(gd, figure.data, figure.layout);
}
```

After:

```js
function onFrame(frame) {
    Plotly.updateCanvas(
        gd,
        { y: [frame.floor, frame.psd] }, // one array per trace, in the order of the indices
        { shapes: makeShapes(frame), annotations: makeAnnotations(frame) },
        [0, 1] // trace indices
    );
}
```

The arguments follow `Plotly.update(gd, traceUpdate, layoutUpdate, traces)`:

- `traceUpdate` uses the `Plotly.restyle` form, with one value per trace: `{y: [y0, y1]}`, not `{y: y0}`. Typed arrays are allowed.
- `layoutUpdate` holds whole `shapes` and/or `annotations` arrays. They replace the old arrays.
- `traces` holds the trace indices. If you omit it, the call updates all traces.
- The call returns a promise. You can ignore it inside an animation loop.

`updateCanvas` keeps `gd.data` and `gd.layout` up to date. So a later `Plotly.react` or `Plotly.relayout` call starts from the current state.

### Streaming points

To append points instead of replacing the arrays, replace `Plotly.extendTraces` with `Plotly.extendCanvas`. It takes the same arguments:

```js
Plotly.extendCanvas(gd, { x: [[t]], y: [[value]] }, [0], MAX_POINTS);
```

It appends to the data arrays, keeps the last `MAX_POINTS`, and takes the `updateCanvas` fast path. For heatmaps and waterfalls, read [heatmapcanvas.md](heatmapcanvas.md).

### Several updates in one frame

Put the calls for one frame inside `Plotly.batchCanvas(gd, fn)`. The canvas then paints once, after `fn` returns:

```js
Plotly.batchCanvas(gd, () => {
    Plotly.updateCanvas(gd, { y: [spectrum] }, {}, [0]);
    Plotly.updateCanvas(gd, {}, { shapes: markers });
});
```

Autorange and the axis redraw also run once, at the end. Inside `fn`, the axis ranges are the ranges from before the batch.

If `fn` returns a promise, the paint occurs when the promise settles. Batches can nest. Only the outermost batch paints.

### Shapes and annotations in the frame loop

`Plotly.updateCanvas` keeps a shape or annotation that equals an old one, at any index. Its defaults do not run again. A new object with the same content counts as equal, so the app can rebuild the arrays on each frame.

### Dense lines

A line with more than two points per pixel column draws the first, last, lowest and highest point of each column. Peaks stay visible, and the line covers the same pixels. This applies to lines with `line.shape: 'linear'` and x values in order. Other lines draw every point.

Data that the server downsampled to the plot width is not dense, so it draws every point.

### Traces that empty and get points again

A trace whose `x` or `y` is an empty array stays visible, with no points. It keeps its legend item, paints nothing, and stays out of autorange and hover. So a trace that loses all of its points, or gets its first points, stays on the fast path, with `updateCanvas` or `extendCanvas`. The other traces in the same call stay on the fast path too.

A trace with no `x` and no `y` at all is hidden, as in `scatter`.

### Lines-only traces and `gd.calcdata`

After a fast-path update, a trace with `mode: 'lines'`, no error bars and no `selectedpoints` keeps its coordinate arrays, not one calcdata item per point. Hover and selection build the full calcdata when they need it. Code that reads `gd.calcdata[i]` must not expect one item per point.

### What takes the fast path

| Update | Fast path |
|---|---|
| `x`, `y` | yes, including a new length and an empty array |
| other data arrays that are arrays already, such as `text`, `customdata`, `marker.color` and `marker.size` as arrays | yes |
| an attribute that switches between a scalar and an array | no |
| style attributes, such as `line.color`, `mode` and `fill` | no |
| `shapes`, `annotations` | yes, except shapes with `showlegend: true` |
| any other layout key, such as `title` or `xaxis.range` | no |
| a trace that is not `scattercanvas`, or `visible` is not `true` | no |

If any part of an update cannot take the fast path, the whole call goes to `Plotly.update`. The result is still correct, only slower. Put style changes in a separate, rare call, so that the per-frame call stays on the fast path.

To check that a call took the fast path, set a breakpoint in `Plotly.update`, or count `plotly_update` events. The fast path emits no events.

### Axis ranges

- An axis with a fixed range keeps it, and no axis redraws. This is the cheapest case. Set the ranges in the layout when the app knows them, such as a fixed frequency span or dB scale.
- An autoranged axis autoranges on every frame. Its ticks redraw only when the range changes.
- When the user zooms or pans, the axes stop autoranging, so the user's view stays. A double-click turns autorange back on, as in any plotly figure.

## Step 3: check shapes and annotations

These items stay in SVG, because they need DOM events. They still work, but each one costs SVG work on every frame:

- shapes with `editable: true`, and all shapes when the config sets `editable: true` or `edits.shapePosition`
- annotations with `hovertext` or `captureevents`, annotations that contain `<a href>` links or MathJax, and all annotations when the config enables `edits.annotationPosition`, `edits.annotationTail` or `edits.annotationText`

If the app adds hover text to many annotations only for decoration, think about removing it.

Canvas text supports `<br>`, `<b>`/`<strong>` and `<i>`/`<em>`. It ignores other tags, such as `<sup>`, `<sub>` and `<span style>`, and keeps their text.

## Known differences from SVG

- Shapes with `layer: 'below'` paint above the gridlines, not under them. Semi-transparent fills look almost the same.
- The canvas sits above the SVG axis lines, as the `scattergl` canvas does.
- A dense line draws four points per pixel column. See "Dense lines".
- `updateCanvas` emits no `plotly_afterplot` or `plotly_update` events. If the app listens to these events after each data update, call the listener code directly.
- Range-slider previews do not show `scattercanvas` traces.
- A trace with an empty `x` or `y` array stays visible and keeps its legend item. In `scatter` and `scattergl`, it is hidden and has no legend item.
- Hover on fills (`hoveron: 'fills'`) is not available. Hover always targets points, as in `scattergl`.
- When a trace has no explicit `mode`, `Plotly.updateCanvas` keeps the mode from the first draw. A full redraw switches to `lines+markers` when the trace has fewer than 20 points. Set `mode` explicitly if the point count can drop below 20.

## Verify the conversion

1. Render the old figure (`scattergl` or `scatter`) and the new one (`scattercanvas`) side by side. Compare them in a browser screenshot. Lines, fills, markers, error bars and shapes must match. Only the font rendering of annotations can differ slightly.
2. Check that the figure has one canvas and no SVG trace nodes:
   ```js
   gd.querySelectorAll('canvas.canvas-layer').length === 1;
   gd.querySelectorAll('.scatterlayer .trace').length === 0;
   ```
3. Hover a point, box-zoom, pan, double-click, and export with `Plotly.toImage`. Compare each result with the old figure.
4. Time the frame loop before and after the change. Measure from the update call to a forced layout read, such as `gd.getBoundingClientRect()`. As a reference, a figure with 4 traces of 4,000 points, a fill, 30 shapes and 15 annotations took about 25 ms per frame with `Plotly.react` and about 6 ms with `Plotly.updateCanvas` in headless Chrome.

## Rules for the agent

- Change the trace type and the update call only. Do not restyle the figure in the same change, so that the visual comparison stays valid.
- Do not keep `Plotly.react` in the frame loop, because it removes most of the gain.
- Report which `updateCanvas` calls fall back to `Plotly.update`, and why.
- Report every item from "Known differences from SVG" that affects the app.
