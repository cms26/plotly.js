type Point = [number, number];

/** Lines with more points than this many per pixel column get decimated. */
export const DECIMATE_POINTS_PER_PIXEL = 2;

/**
 * The calc-to-pixel function of an axis. Linear and date axes without
 * rangebreaks map with their scale directly, with the rounding of
 * `ax.l2p`: the same values as `ax.c2p`, without a call through it.
 */
function pixelFn(ax: any): (v: number) => number {
    if ((ax.type === 'linear' || ax.type === 'date') && !(ax.rangebreaks && ax.rangebreaks.length)) {
        const m = ax._m;
        const b = ax._b;
        return (v: number) => Math.round((b + m * v) * 100) / 100;
    }
    return (v: number) => ax.c2p(v);
}

/**
 * Build the pixel segments of a linear line from coordinate arrays.
 *
 * With `decimate`, each pixel column keeps its first, last, lowest and
 * highest point (the M4 method). The drawn line then covers the same pixels
 * as the full line, peaks included. Points beyond the visible x range drop,
 * except the ones that the line enters and leaves through.
 *
 * Decimation needs x in increasing or decreasing pixel order, as in a
 * spectrum. For other lines it returns null, and the caller draws every
 * point.
 *
 * @param xs - the x values in calc space; NaN or undefined is a gap
 * @param ys - the y values in calc space; NaN or undefined is a gap
 * @param n - the number of points
 * @param xa - the x axis
 * @param ya - the y axis
 * @param connectGaps - true to join the points around a gap
 * @param decimate - true to decimate per pixel column
 * @returns the segments in subplot pixels, or null
 */
export function lineSegments(
    xs: ArrayLike<any>,
    ys: ArrayLike<any>,
    n: number,
    xa: any,
    ya: any,
    connectGaps: boolean,
    decimate: boolean
): Point[][] | null {
    const segments: Point[][] = [];
    let current: Point[] = [];
    const width = xa._length;
    const toPx = pixelFn(xa);
    const toPy = pixelFn(ya);

    let direction = 0; // +1 or -1 once known
    let prevPx = NaN;
    let before: Point | null = null; // the last point left of the view
    let leftView = false;

    // the pixel column being collected: its first, last, lowest and highest
    // points, as plain numbers, so that no point allocates until it is drawn
    let hasBucket = false;
    let column = 0;
    let firstI = 0,
        firstX = 0,
        firstY = 0;
    let lastI = 0,
        lastX = 0,
        lastY = 0;
    let minI = 0,
        minX = 0,
        minY = 0;
    let maxI = 0,
        maxX = 0,
        maxY = 0;

    // the points in index order, without duplicates: first, min and max, last
    const flush = () => {
        if (!hasBucket) return;
        hasBucket = false;
        current.push([firstX, firstY]);
        const minNew = minI !== firstI;
        const maxNew = maxI !== firstI && maxI !== minI;
        if (minNew && maxNew) {
            if (minI < maxI) current.push([minX, minY], [maxX, maxY]);
            else current.push([maxX, maxY], [minX, minY]);
        } else if (minNew) current.push([minX, minY]);
        else if (maxNew) current.push([maxX, maxY]);
        if (lastI !== firstI && lastI !== minI && lastI !== maxI) current.push([lastX, lastY]);
    };
    const endSegment = () => {
        flush();
        if (current.length) segments.push(current);
        current = [];
        before = null;
    };

    for (let i = 0; i < n; i++) {
        const xi = xs[i];
        const yi = ys[i];
        const x = +xi;
        const y = +yi;
        if (x !== x || y !== y || xi === undefined || yi === undefined) {
            if (!connectGaps) endSegment();
            continue;
        }

        const px = toPx(x);
        const py = toPy(y);
        if (!isFinite(px) || !isFinite(py)) {
            if (!connectGaps) endSegment();
            continue;
        }

        if (!decimate) {
            current.push([px, py]);
            continue;
        }

        // decimation needs a monotonic x
        if (prevPx === prevPx && px !== prevPx) {
            const dir = px > prevPx ? 1 : -1;
            if (!direction) direction = dir;
            else if (dir !== direction) return null;
        }
        prevPx = px;

        // past the view: keep the first point there, then stop drawing this run
        const outside = direction >= 0 ? px > width + 1 : px < -1;
        const notYet = direction >= 0 ? px < -1 : px > width + 1;
        if (notYet && !current.length && !hasBucket) {
            before = [px, py];
            continue;
        }
        if (leftView) continue;
        if (outside) {
            flush();
            if (before) {
                current.push(before);
                before = null;
            }
            current.push([px, py]);
            leftView = true;
            continue;
        }
        if (before) {
            current.push(before);
            before = null;
        }

        const col = Math.floor(px);
        if (!hasBucket || col !== column) {
            flush();
            hasBucket = true;
            column = col;
            firstI = lastI = minI = maxI = i;
            firstX = lastX = minX = maxX = px;
            firstY = lastY = minY = maxY = py;
        } else {
            lastI = i;
            lastX = px;
            lastY = py;
            // pixel y grows downward: the highest value has the lowest py
            if (py > minY) {
                minI = i;
                minX = px;
                minY = py;
            }
            if (py < maxY) {
                maxI = i;
                maxX = px;
                maxY = py;
            }
        }
    }

    endSegment();
    return segments;
}

/**
 * Tell if a line has enough points to gain from decimation.
 *
 * @param n - the number of points
 * @param xa - the x axis
 * @returns true if the line has more points than its pixel columns can show
 */
export function isDense(n: number, xa: any): boolean {
    return n > DECIMATE_POINTS_PER_PIXEL * Math.max(1, xa._length);
}
