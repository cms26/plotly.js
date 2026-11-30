type Point = [number, number];

/** A pixel column of a dense line: its first, last, lowest and highest points. */
interface Bucket {
    column: number;
    first: Point;
    last: Point;
    min: Point;
    max: Point;
    minIndex: number;
    maxIndex: number;
    firstIndex: number;
    lastIndex: number;
}

/** Lines with more points than this many per pixel column get decimated. */
export const DECIMATE_POINTS_PER_PIXEL = 2;

function emitBucket(b: Bucket, out: Point[]): void {
    // the points in index order, without duplicates: first, min/max, last
    const pts: [number, Point][] = [[b.firstIndex, b.first]];
    if (b.minIndex !== b.firstIndex) pts.push([b.minIndex, b.min]);
    if (b.maxIndex !== b.firstIndex && b.maxIndex !== b.minIndex) pts.push([b.maxIndex, b.max]);
    if (b.lastIndex !== b.firstIndex && b.lastIndex !== b.minIndex && b.lastIndex !== b.maxIndex) {
        pts.push([b.lastIndex, b.last]);
    }
    pts.sort((p, q) => p[0] - q[0]);
    for (let i = 0; i < pts.length; i++) out.push(pts[i][1]);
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

    let direction = 0; // +1 or -1 once known
    let prevPx = NaN;
    let bucket: Bucket | null = null;
    let before: Point | null = null; // the last point left of the view
    let leftView = false;

    const flush = () => {
        if (bucket) {
            emitBucket(bucket, current);
            bucket = null;
        }
    };
    const endSegment = () => {
        flush();
        if (current.length) segments.push(current);
        current = [];
        before = null;
    };

    for (let i = 0; i < n; i++) {
        const x = +xs[i];
        const y = +ys[i];
        if (x !== x || y !== y || xs[i] === undefined || ys[i] === undefined) {
            if (!connectGaps) endSegment();
            continue;
        }

        const px = xa.c2p(x);
        const py = ya.c2p(y);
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
        if (notYet && !current.length && !bucket) {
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

        const column = Math.floor(px);
        const point: Point = [px, py];
        if (!bucket || bucket.column !== column) {
            flush();
            bucket = {
                column,
                first: point,
                last: point,
                min: point,
                max: point,
                firstIndex: i,
                lastIndex: i,
                minIndex: i,
                maxIndex: i
            };
        } else {
            bucket.last = point;
            bucket.lastIndex = i;
            // pixel y grows downward: the highest value has the lowest py
            if (py > bucket.min[1]) {
                bucket.min = point;
                bucket.minIndex = i;
            }
            if (py < bucket.max[1]) {
                bucket.max = point;
                bucket.maxIndex = i;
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
