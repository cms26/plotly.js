import Lib from '../../../lib';
import Color from '../../../components/color';
import Drawing from '../../../components/drawing';
import { BADNUM } from '../../../constants/numerical';
import errorBarsPlot from '../../../components/errorbars/plot';
import subTypes from '../../../traces/scatter/subtypes';
import linePoints from '../../../traces/scatter/line_points';
import linkTraces from '../../../traces/scatter/link_traces';
import type { CalcData } from '../../../types/core/data.internal';
import type { GraphDiv } from '../../../types/core/graph-div.internal';
import * as text from './text';
import { drawHeatmap } from './draw_heatmap';
import { lineSegments, isDense } from './line_segments';

/** The calcdata of one trace: cd[0].trace is the full trace. */
type CalcTrace = CalcData[];
type Point = [number, number];
type PathFn = (pts: Point[]) => string;

/** The pixel geometry of one trace on its subplot. */
interface TraceGeometry {
    cd: CalcTrace;
    trace: any;
    segments: Point[][];
    linePaths: string[] | null;
    fullpath: string;
    revpath: string;
    ownFillPath: string;
    nextFillPath: string;
}

interface BatchStyle {
    fill: string | null;
    stroke: string;
    lineWidth: number;
    alpha: number;
}

const errorCoords: (d: CalcData, xa: any, ya: any) => any = (errorBarsPlot as any).errorCoords;
const STEP_SHAPES: Record<string, true> = { hv: true, vh: true, hvh: true, vhv: true };

/**
 * Convert a plotly dash value to a canvas line dash array.
 *
 * @param dash - a plotly dash name or a dash length list
 * @param lineWidth - the line width in px
 * @returns the segment lengths for ctx.setLineDash
 */
export function dashArray(dash: string | undefined, lineWidth: number): number[] {
    const str = Drawing.dashStyle(dash || 'solid', lineWidth);
    if (!str) return [];

    const parts = String(str).split(/[\s,]+/);
    const out = [];
    for (let i = 0; i < parts.length; i++) {
        const v = parseFloat(parts[i]);
        if (isFinite(v)) out.push(v);
    }
    return out;
}

/**
 * Make the path builders for one line shape. The builders match the ones
 * that the SVG scatter plot uses, so fills join the same way.
 */
function makePathFns(line: { shape: string; smoothing?: number }): { pathfn: PathFn; revpathfn: PathFn } {
    let pathfn: PathFn;
    let revpathbase: PathFn;

    if (STEP_SHAPES[line.shape]) {
        pathfn = Drawing.steps(line.shape);
        revpathbase = Drawing.steps(line.shape.split('').reverse().join(''));
    } else if (line.shape === 'spline') {
        pathfn = revpathbase = (pts: Point[]) => {
            const pLast = pts[pts.length - 1];
            if (pts.length > 1 && pts[0][0] === pLast[0] && pts[0][1] === pLast[1]) {
                return Drawing.smoothclosed(pts.slice(1), line.smoothing);
            }
            return Drawing.smoothopen(pts, line.smoothing);
        };
    } else {
        pathfn = revpathbase = (pts: Point[]) => 'M' + pts.join('L');
    }

    // reverses pts in place
    const revpathfn: PathFn = (pts) => revpathbase(pts.reverse());

    return { pathfn, revpathfn };
}

/**
 * Get the segments of a linear line from coordinate arrays: the lazy
 * calcdata of the fast path, or a dense line, which gets decimated per
 * pixel column. Returns null for the other lines, which take linePoints.
 */
function linearSegments(cd: CalcTrace, trace: any, xa: any, ya: any, shape: string): Point[][] | null {
    if (shape !== 'linear') return null;
    const lazy = (cd[0] as any)._canvasLines;
    const n = lazy ? lazy.n : cd.length;
    const dense = isDense(n, xa);
    if (!lazy && !dense) return null;

    let xs: ArrayLike<any>;
    let ys: ArrayLike<any>;
    if (lazy) {
        xs = lazy.xs;
        ys = lazy.ys;
    } else {
        const cx = new Float64Array(n);
        const cy = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            const d: any = cd[i];
            cx[i] = d.x === undefined ? NaN : d.x;
            cy[i] = d.y === undefined ? NaN : d.y;
        }
        xs = cx;
        ys = cy;
    }

    const connect = !!trace.connectgaps;
    if (dense) {
        const out = lineSegments(xs, ys, n, xa, ya, connect, true);
        if (out) return out;
        // not monotonic in x: a lazy line draws every point, a full one takes linePoints
        if (!lazy) return null;
    }
    return lineSegments(xs, ys, n, xa, ya, connect, false);
}

/**
 * Compute the pixel geometry of one trace: the line segments, and the
 * path strings that fills need.
 */
function computeGeometry(cd: CalcTrace, plotinfo: any): TraceGeometry {
    const trace: any = cd[0].trace;
    const xa = plotinfo.xaxis;
    const ya = plotinfo.yaxis;
    const line = trace.line || {};
    const hasLines = subTypes.hasLines(trace);
    const hasFill = trace.fill && trace.fill !== 'none';

    const geom: TraceGeometry = {
        cd,
        trace,
        segments: [],
        linePaths: null,
        fullpath: '',
        revpath: '',
        ownFillPath: '',
        nextFillPath: ''
    };

    if (!hasLines && !hasFill) {
        trace._prevRevpath = null;
        return geom;
    }

    const shape = line.shape || 'linear';
    const segments =
        linearSegments(cd, trace, xa, ya, shape) ||
        linePoints(cd, {
            xaxis: xa,
            yaxis: ya,
            trace,
            connectGaps: trace.connectgaps,
            baseTolerance: Math.max(line.width || 1, 3) / 4,
            shape,
            simplify: line.simplify,
            fill: trace.fill
        });
    geom.segments = segments;

    let ownFillDir = trace.fill ? trace.fill.charAt(trace.fill.length - 1) : '';
    if (ownFillDir !== 'x' && ownFillDir !== 'y') ownFillDir = '';

    const isLinear = shape === 'linear';
    // a trace that the next trace fills to must give that trace its reversed path
    const needRevpath = hasFill || !!trace._nexttrace;
    const needPaths = needRevpath || !isLinear;

    if (needPaths && segments.length) {
        const { pathfn, revpathfn } = makePathFns({ shape, smoothing: line.smoothing });
        const linePaths = !isLinear && hasLines ? new Array(segments.length) : null;
        let fullpath = '';
        let revpath = '';

        for (let i = 0; i < segments.length; i++) {
            const pts = segments[i];
            const thispath = pathfn(pts);
            if (linePaths) linePaths[i] = thispath;

            if (needRevpath) {
                const thisrevpath = revpathfn(pts.slice());
                if (!fullpath) {
                    fullpath = thispath;
                    revpath = thisrevpath;
                } else if (ownFillDir) {
                    fullpath += 'L' + thispath.slice(1);
                    revpath = thisrevpath + ('L' + revpath.slice(1));
                } else {
                    fullpath += 'Z' + thispath;
                    revpath = thisrevpath + 'Z' + revpath;
                }
            }
        }

        geom.linePaths = linePaths;
        geom.fullpath = fullpath;
        geom.revpath = revpath;
    }

    if (hasFill && segments.length && geom.fullpath) {
        const prevtrace = trace._prevtrace;
        const prevRevpath = prevtrace ? prevtrace._prevRevpath || '' : '';

        if (trace._ownfill) {
            if (ownFillDir) {
                const pt0 = segments[0][0].slice();
                const lastSegment = segments[segments.length - 1];
                const pt1 = lastSegment[lastSegment.length - 1].slice();
                const fillAxisIndex = ownFillDir === 'y' ? 1 : 0;
                const fillAxisZero = ownFillDir === 'y' ? ya.c2p(0, true) : xa.c2p(0, true);
                pt0[fillAxisIndex] = pt1[fillAxisIndex] = fillAxisZero;
                geom.ownFillPath = 'M' + pt1 + 'L' + pt0 + 'L' + geom.fullpath.slice(1);
            } else {
                geom.ownFillPath = geom.fullpath + 'Z';
            }
        } else if (prevtrace && trace.fill.slice(0, 6) === 'tonext' && prevRevpath) {
            if (trace.fill === 'tonext') {
                geom.nextFillPath = geom.fullpath + 'Z' + prevRevpath + 'Z';
            } else {
                geom.nextFillPath = geom.fullpath + 'L' + prevRevpath.slice(1) + 'Z';
            }
        }
        trace._prevRevpath = geom.revpath;
    } else {
        trace._prevRevpath = segments.length ? geom.revpath || null : null;
    }

    return geom;
}

function fillPath(ctx: CanvasRenderingContext2D, d: string, color: string | undefined): void {
    if (!d || !color) return;
    ctx.fillStyle = color;
    ctx.fill(new Path2D(d));
}

function strokeLines(ctx: CanvasRenderingContext2D, geom: TraceGeometry): void {
    const trace = geom.trace;
    const line = trace.line;
    const segments = geom.segments;
    if (!segments.length || !line.width || !line.color) return;

    ctx.lineWidth = line.width;
    ctx.strokeStyle = line.color;
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 2;
    ctx.lineCap = 'butt';
    ctx.setLineDash(dashArray(line.dash, line.width));

    if (geom.linePaths) {
        for (let i = 0; i < geom.linePaths.length; i++) {
            ctx.stroke(new Path2D(geom.linePaths[i]));
        }
    } else {
        ctx.beginPath();
        for (let i = 0; i < segments.length; i++) {
            const pts = segments[i];
            ctx.moveTo(pts[0][0], pts[0][1]);
            for (let j = 1; j < pts.length; j++) ctx.lineTo(pts[j][0], pts[j][1]);
        }
        ctx.stroke();
    }
    ctx.setLineDash([]);
}

/**
 * Paint the markers of one trace. Consecutive markers with the same style
 * go into one path, so a uniform trace takes one fill call.
 */
function drawMarkers(ctx: CanvasRenderingContext2D, cd: CalcTrace, plotinfo: any, clipped: boolean): void {
    const trace: any = cd[0].trace;
    const marker = trace.marker;
    const xa = plotinfo.xaxis;
    const ya = plotinfo.yaxis;
    const fns: any = Drawing.makePointStyleFns(trace);
    const markerLine = marker.line || {};
    const markerColorIsArray = Lib.isArrayOrTypedArray(marker.color);
    const pathCache: Record<string, Path2D> = {};

    let batch: Path2D | null = null;
    let batchKey = '';
    let batchStyle: BatchStyle = { fill: null, stroke: '', lineWidth: 0, alpha: 1 };

    const flush = () => {
        if (!batch) return;
        ctx.globalAlpha = batchStyle.alpha;
        if (batchStyle.fill) {
            ctx.fillStyle = batchStyle.fill;
            ctx.fill(batch);
        }
        if (batchStyle.lineWidth) {
            ctx.lineWidth = batchStyle.lineWidth;
            ctx.strokeStyle = batchStyle.stroke;
            ctx.stroke(batch);
        }
        batch = null;
    };

    const baseAlpha = ctx.globalAlpha;
    ctx.setLineDash([]);
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 10;

    for (let i = 0; i < cd.length; i++) {
        const d = cd[i];
        if (d.x === BADNUM || d.y === BADNUM || d.x === undefined || d.y === undefined) continue;

        const px = xa.c2p(d.x);
        const py = ya.c2p(d.y);
        if (!isFinite(px) || !isFinite(py)) continue;
        if (!clipped && (px < 0 || px > xa._length || py < 0 || py > ya._length)) continue;

        let r = d.ms === 'various' || marker.size === 'various' ? 3 : fns.ms2mrc(d.ms);
        d.mrc = r;
        if (fns.selectedSizeFn) r = d.mrc = fns.selectedSizeFn(d);

        const symbol = Drawing.symbolNumber(d.mx || marker.symbol) || 0;
        const isOpen = symbol % 200 >= 100;
        d.om = isOpen;
        const angle = d.ma !== undefined ? d.ma : marker.angle || 0;

        const opacity = fns.selectedOpacityFn ? fns.selectedOpacityFn(d) : d.mo === undefined ? marker.opacity : d.mo;

        let fillColor;
        if ('mc' in d) fillColor = d.mcc = fns.markerScale(d.mc);
        else if (markerColorIsArray) fillColor = Color.defaultLine;
        else fillColor = marker.color || 'rgba(0,0,0,0)';
        if (fns.selectedColorFn) fillColor = fns.selectedColorFn(d);

        let lineWidth = (d.mlw + 1 || (markerLine.width || 0) + 1) - 1 || 0;
        let lineColor;
        if ('mlc' in d) lineColor = d.mlcc = fns.lineScale(d.mlc);
        else lineColor = markerLine.color;

        let fill = fillColor;
        if (isOpen) {
            lineColor = fillColor;
            lineWidth = lineWidth || 1;
            fill = null;
        }

        const pathKey = symbol + '_' + r + '_' + angle;
        let symPath = pathCache[pathKey];
        if (!symPath) {
            symPath = pathCache[pathKey] = new Path2D(Drawing.makePointPath(symbol, r, angle));
        }

        const key = pathKey + '|' + fill + '|' + lineColor + '|' + lineWidth + '|' + opacity;
        if (key !== batchKey) {
            flush();
            batchKey = key;
            batch = new Path2D();
            batchStyle = {
                fill,
                stroke: lineColor,
                lineWidth: lineWidth && lineColor ? lineWidth : 0,
                alpha: baseAlpha * (opacity === undefined ? 1 : opacity)
            };
        }
        batch!.addPath(symPath, { a: 1, b: 0, c: 0, d: 1, e: px, f: py });
    }

    flush();
    ctx.globalAlpha = baseAlpha;
}

function strokeErrorBars(ctx: CanvasRenderingContext2D, cd: CalcTrace, plotinfo: any): void {
    const trace: any = cd[0].trace;
    const yObj = trace.error_y || {};
    let xObj = trace.error_x || {};
    if (!yObj.visible && !xObj.visible) return;
    if (xObj.copy_ystyle) xObj = Lib.extendFlat({}, xObj, { color: yObj.color, thickness: yObj.thickness });
    const xw = (trace.error_x && trace.error_x.copy_ystyle ? yObj : xObj).width;
    const yw = yObj.width;

    const xa = plotinfo.xaxis;
    const ya = plotinfo.yaxis;
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';

    const pass = (obj: any, isY: boolean) => {
        if (!obj.visible || !obj.thickness) return;
        ctx.beginPath();
        for (let i = 0; i < cd.length; i++) {
            const c = errorCoords(cd[i], xa, ya);
            if (isY) {
                if (!isFinite(c.x) || !isFinite(c.yh) || !isFinite(c.ys)) continue;
                ctx.moveTo(c.x - yw, c.yh);
                ctx.lineTo(c.x + yw, c.yh);
                ctx.moveTo(c.x, c.yh);
                ctx.lineTo(c.x, c.ys);
                if (!c.noYS) {
                    ctx.moveTo(c.x - yw, c.ys);
                    ctx.lineTo(c.x + yw, c.ys);
                }
            } else {
                if (!isFinite(c.y) || !isFinite(c.xh) || !isFinite(c.xs)) continue;
                ctx.moveTo(c.xh, c.y - xw);
                ctx.lineTo(c.xh, c.y + xw);
                ctx.moveTo(c.xh, c.y);
                ctx.lineTo(c.xs, c.y);
                if (!c.noXS) {
                    ctx.moveTo(c.xs, c.y - xw);
                    ctx.lineTo(c.xs, c.y + xw);
                }
            }
        }
        ctx.lineWidth = obj.thickness;
        ctx.strokeStyle = obj.color;
        ctx.stroke();
    };

    pass(yObj, true);
    pass(xObj, false);
}

/**
 * Paint the text of each point, placed as SVG scatter places it.
 */
function drawText(
    ctx: CanvasRenderingContext2D,
    cd: CalcTrace,
    plotinfo: any,
    clipped: boolean,
    fullLayout: any
): void {
    const trace: any = cd[0].trace;
    const xa = plotinfo.xaxis;
    const ya = plotinfo.yaxis;
    const textfont = trace.textfont;
    const showMarkers = subTypes.hasMarkers(trace);
    const selectedTextColorFn = trace.selectedpoints
        ? Drawing.makeSelectedTextStyleFns(trace).selectedTextColorFn
        : null;

    for (let i = 0; i < cd.length; i++) {
        const d = cd[i];
        if (d.x === BADNUM || d.y === BADNUM) continue;

        const px = xa.c2p(d.x);
        const py = ya.c2p(d.y);
        if (!isFinite(px) || !isFinite(py)) continue;
        if (!clipped && (px < 0 || px > xa._length || py < 0 || py > ya._length)) continue;

        const str = Drawing.textPointText(d, trace, fullLayout);
        if (str === undefined) continue;

        const fontSize = +(d.ts || textfont.size);
        if (!(fontSize > 0)) continue;

        const font = {
            family: d.tf || textfont.family,
            weight: d.tw || textfont.weight,
            style: d.ty || textfont.style,
            variant: d.tv || textfont.variant,
            size: fontSize
        };
        const block = text.measure(str, font);
        const offset = Drawing.textPointOffset(
            d.tp || trace.textposition,
            fontSize,
            showMarkers ? d.mrc : 0,
            block.lines.length
        );
        const color = selectedTextColorFn ? selectedTextColorFn(d) : d.tc || textfont.color;
        const align = offset.anchor === 'start' ? 'left' : offset.anchor === 'end' ? 'right' : 'center';
        text.fillBlock(ctx, block, px + offset.dx, py + offset.dy, align, color);
    }
}

function getCanvasCalcdata(gd: GraphDiv, subplotId: string): CalcTrace[] {
    const calcdata = gd.calcdata || [];
    const out = [];
    for (let i = 0; i < calcdata.length; i++) {
        const cd = calcdata[i];
        const trace = cd && cd[0] && cd[0].trace;
        if (!trace || trace.visible !== true || !trace._module) continue;
        if (!trace._module.categories || !trace._module.categories.includes('canvas')) continue;
        if (trace.xaxis + trace.yaxis !== subplotId) continue;
        out.push(cd);
    }
    // stable sort, so equal zorder keeps the trace order
    out.sort((a, b) => {
        const ta: any = a[0].trace;
        const tb: any = b[0].trace;
        const layerA = isHeatmap(a) ? 0 : 1;
        const layerB = isHeatmap(b) ? 0 : 1;
        return (ta.zorder || 0) - (tb.zorder || 0) || layerA - layerB || ta.index - tb.index;
    });
    return out;
}

function isHeatmap(cd: CalcTrace): boolean {
    return (cd[0].trace as any)._module.categories.includes('2dMap');
}

/**
 * Paint one scatter-like trace. The paint order matches SVG scatter: own
 * fill, the fill of the next trace that fills to this one, error bars,
 * lines, markers, then text.
 */
function paintScatterTrace(
    ctx: CanvasRenderingContext2D,
    geom: TraceGeometry,
    byTrace: Map<any, TraceGeometry>,
    plotinfo: any,
    fullLayout: any
): void {
    const trace = geom.trace;
    const xa = plotinfo.xaxis;
    const ya = plotinfo.yaxis;
    const opacity = trace.opacity === undefined ? 1 : trace.opacity;
    if (!opacity) return;

    ctx.save();
    ctx.translate(xa._offset, ya._offset);
    ctx.globalAlpha = opacity;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, xa._length, ya._length);
    ctx.clip();

    fillPath(ctx, geom.ownFillPath, trace.fillcolor);

    const next = trace._nexttrace && byTrace.get(trace._nexttrace);
    if (next && next.nextFillPath) {
        const nextOpacity = next.trace.opacity === undefined ? 1 : next.trace.opacity;
        ctx.globalAlpha = nextOpacity;
        fillPath(ctx, next.nextFillPath, next.trace.fillcolor);
        ctx.globalAlpha = opacity;
    }

    strokeErrorBars(ctx, geom.cd, plotinfo);
    if (subTypes.hasLines(trace)) strokeLines(ctx, geom);

    const clipMarkers = trace.cliponaxis !== false;
    if (!clipMarkers) ctx.restore();

    // markers set d.mrc, which the text offset reads
    if (subTypes.hasMarkers(trace)) drawMarkers(ctx, geom.cd, plotinfo, clipMarkers);
    if (subTypes.hasText(trace)) drawText(ctx, geom.cd, plotinfo, clipMarkers, fullLayout);

    if (clipMarkers) ctx.restore();
    ctx.restore();
}

/**
 * Paint all canvas traces of the figure, subplot by subplot. In one zorder,
 * heatmaps go under scatter traces, as the SVG trace layers do.
 *
 * @param gd - the graph div
 * @param ctx - the 2D context, scaled to CSS pixels
 */
export default function drawTraces(gd: GraphDiv, ctx: CanvasRenderingContext2D): void {
    const fullLayout: any = gd._fullLayout;
    const subplots = fullLayout._subplots.cartesian || [];

    for (let s = 0; s < subplots.length; s++) {
        const plotinfo = fullLayout._plots[subplots[s]];
        if (!plotinfo || !plotinfo.xaxis || !plotinfo.yaxis) continue;

        const cdSubplot = getCanvasCalcdata(gd, subplots[s]);
        if (!cdSubplot.length) continue;

        const scatterCds = cdSubplot.filter((cd) => !isHeatmap(cd));
        const sorted: CalcTrace[] = scatterCds.length ? linkTraces(gd, plotinfo, scatterCds) : [];
        const byTrace = new Map<any, TraceGeometry>();
        for (let i = 0; i < sorted.length; i++) {
            byTrace.set(sorted[i][0].trace, computeGeometry(sorted[i], plotinfo));
        }

        for (let i = 0; i < cdSubplot.length; i++) {
            const cd = cdSubplot[i];
            if (isHeatmap(cd)) {
                drawHeatmap(ctx, gd, plotinfo, cd);
            } else {
                const geom = byTrace.get(cd[0].trace);
                if (geom) paintScatterTrace(ctx, geom, byTrace, plotinfo, fullLayout);
            }
        }
    }
}
