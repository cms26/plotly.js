import heatmapHover from '../heatmap/hover';
import { refreshCalcdata, makeZView } from '../../plots/cartesian/canvas_layer/draw_heatmap';

/**
 * Hover on a heatmapcanvas trace. Appended rows leave `cd0.z` stale. If the
 * texture holds the user rows, hover reads the hovered cell from them
 * through a view, so it does not rebuild `cd0.z` for every frame. Otherwise
 * it brings `cd0.z` up to date first.
 */
export default function hoverPoints(pointData: any, xval: number, yval: number, hovermode: string, opts: any) {
    const cd0 = pointData.cd[0];
    const trace = cd0.trace;
    const state = trace._canvasHeatmap;

    if (!cd0._canvasZStale || !state || state.cd0 !== cd0 || !state.userRows) {
        refreshCalcdata(cd0, pointData.xa, pointData.ya);
        return (heatmapHover as any)(pointData, xval, yval, hovermode, opts);
    }

    const stale = cd0.z;
    cd0.z = makeZView(trace, state);
    cd0.text = trace.text;
    cd0.hovertext = trace.hovertext;
    try {
        return (heatmapHover as any)(pointData, xval, yval, hovermode, opts);
    } finally {
        cd0.z = stale;
    }
}
