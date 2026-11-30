import heatmapHover from '../heatmap/hover';
import { refreshCalcdata } from '../../plots/cartesian/canvas_layer/draw_heatmap';

/**
 * Hover on a heatmapcanvas trace. Appended rows leave `cd0.z` stale until
 * something reads it, so bring it up to date first.
 */
export default function hoverPoints(pointData: any, xval: number, yval: number, hovermode: string, opts: any) {
    refreshCalcdata(pointData.cd[0], pointData.xa, pointData.ya);
    return (heatmapHover as any)(pointData, xval, yval, hovermode, opts);
}
