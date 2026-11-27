import { LINE_SPACING } from '../../../constants/alignment';

/** The plotly font fields the canvas uses. */
export interface CanvasFont {
    family: string;
    size: number;
    color?: string;
    weight?: string | number;
    style?: string;
    variant?: string;
}

/** One run of text with a single style, inside a line. */
export interface TextRun {
    text: string;
    bold: boolean;
    italic: boolean;
    /** The CSS font of the run. measure() sets it. */
    font?: string;
    /** The advance width of the run in px. measure() sets it. */
    width?: number;
}

/** A measured block of text lines. */
export interface TextBlock {
    lines: TextRun[][];
    lineWidths: number[];
    width: number;
    height: number;
    /** The distance from the block top to the first baseline. */
    ascent: number;
    lineHeight: number;
}

export type TextAlign = 'left' | 'center' | 'right';

const ENTITIES: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&nbsp;': ' '
};
const BOLD_TAGS: Record<string, true> = { b: true, strong: true };
const ITALIC_TAGS: Record<string, true> = { i: true, em: true };

function decode(str: string): string {
    return str.replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m] || m);
}

/**
 * Split plotly pseudo-HTML text into lines of styled runs for the canvas.
 * `<br>` breaks lines, `<b>`/`<strong>` and `<i>`/`<em>` style the runs.
 * The canvas ignores the other tags and keeps their text.
 *
 * @param text - the label text
 * @returns the lines, each a list of runs
 */
export function toLines(text: unknown): TextRun[][] {
    const source = text === undefined || text === null ? '' : String(text);
    const lines: TextRun[][] = [[]];
    let bold = 0;
    let italic = 0;

    const re = /<(\/?)([a-z]+)[^>]*>|[^<]+|</gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source))) {
        if (m[2] === undefined) {
            lines[lines.length - 1].push({ text: decode(m[0]), bold: bold > 0, italic: italic > 0 });
            continue;
        }
        const tag = m[2].toLowerCase();
        const step = m[1] ? -1 : 1;
        if (tag === 'br') lines.push([]);
        else if (BOLD_TAGS[tag]) bold = Math.max(0, bold + step);
        else if (ITALIC_TAGS[tag]) italic = Math.max(0, italic + step);
    }
    return lines;
}

/**
 * Make a CSS font string from a plotly font object.
 *
 * @param font - a plotly font
 * @param bold - true to force a bold weight
 * @param italic - true to force an italic style
 * @returns a font string for ctx.font
 */
export function fontString(font: CanvasFont, bold?: boolean, italic?: boolean): string {
    const fontStyle = italic ? 'italic' : font.style;
    const fontWeight = bold ? 'bold' : font.weight;
    const style = fontStyle && fontStyle !== 'normal' ? fontStyle + ' ' : '';
    const variant = font.variant === 'small-caps' ? 'small-caps ' : '';
    const weight = fontWeight && fontWeight !== 'normal' ? fontWeight + ' ' : '';
    return style + variant + weight + font.size + 'px ' + font.family;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureContext(): CanvasRenderingContext2D | null {
    if (!measureCtx && typeof document !== 'undefined') {
        measureCtx = document.createElement('canvas').getContext('2d');
    }
    return measureCtx;
}

// annotations measure once for autorange and again to paint, every frame
const MEASURE_CACHE_SIZE = 500;
const measureCache = new Map<string, TextBlock>();

/**
 * Measure a text block the way SVG lays it out: one line per `<br>`,
 * LINE_SPACING em between baselines.
 *
 * @param text - the label text
 * @param font - a plotly font
 * @returns the measured block
 */
export function measure(text: unknown, font: CanvasFont): TextBlock {
    const cacheKey = String(text) + '\u0000' + fontString(font);
    const cached = measureCache.get(cacheKey);
    if (cached) return cached;

    const lines = toLines(text);
    const ctx = getMeasureContext();
    const size = font.size;
    const lineWidths = new Array<number>(lines.length).fill(0);
    let width = 0;
    let ascent = size * 0.8;
    let descent = size * 0.2;

    for (let i = 0; i < lines.length; i++) {
        const runs = lines[i];
        for (let j = 0; j < runs.length; j++) {
            const run = runs[j];
            run.font = fontString(font, run.bold, run.italic);
            if (ctx) {
                ctx.font = run.font;
                run.width = ctx.measureText(run.text).width;
            } else {
                run.width = run.text.length * size * 0.6;
            }
            lineWidths[i] += run.width;
        }
        width = Math.max(width, lineWidths[i]);
    }

    if (ctx) {
        ctx.font = fontString(font);
        const m = ctx.measureText('Mg');
        if (m.fontBoundingBoxAscent !== undefined) {
            ascent = m.fontBoundingBoxAscent;
            descent = m.fontBoundingBoxDescent;
        }
    }

    const lineHeight = LINE_SPACING * size;
    const height = (lines.length - 1) * lineHeight + ascent + descent;

    const block: TextBlock = { lines, lineWidths, width, height, ascent, lineHeight };
    if (ctx) {
        if (measureCache.size >= MEASURE_CACHE_SIZE) measureCache.clear();
        measureCache.set(cacheKey, block);
    }
    return block;
}

/**
 * Paint a measured text block.
 *
 * @param ctx - the 2D context
 * @param block - the result of measure()
 * @param x - the x position of the anchor
 * @param y - the y position of the first baseline
 * @param align - the side of the text that x marks
 * @param color - the text color
 */
export function fillBlock(
    ctx: CanvasRenderingContext2D,
    block: TextBlock,
    x: number,
    y: number,
    align: TextAlign | string,
    color: string
): void {
    ctx.fillStyle = color;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    for (let i = 0; i < block.lines.length; i++) {
        const runs = block.lines[i];
        const lineWidth = block.lineWidths[i];
        let runX = x;
        if (align === 'center') runX -= lineWidth / 2;
        else if (align === 'right') runX -= lineWidth;

        const baseline = y + i * block.lineHeight;
        for (let j = 0; j < runs.length; j++) {
            ctx.font = runs[j].font || '';
            ctx.fillText(runs[j].text, runX, baseline);
            runX += runs[j].width || 0;
        }
    }
}
