/**
 * CSS Grid values for the Layout and Grid item controls.
 *
 * Track and placement logic is ported from Weblab Studio
 * (`apps/desktop-local/packages/overlay/src/inspector/grid.ts` and the grid
 * child helpers in `inspector/sections/studio-style.ts`, #37); Studio is its own
 * workspace, so it is copied rather than imported.
 *
 * Reading tracks needs the *authored* value: the browser reports a laid-out
 * grid's `grid-template-columns` as resolved pixels (`320px 320px 320px`), which
 * would turn `1fr` into a fixed width on the next edit. The web panel cannot see
 * Tailwind v4 utilities in stylesheets yet, so the authored value is read from
 * the element's own classes (`trackValueFromClass`).
 */

export type TrackKind = 'columns' | 'rows';

export interface TrackSpec {
    count: number;
    /** A CSS track size: `1fr`, `120px`, `minmax(80px, 1fr)`, `auto`. */
    size: string;
}

const REPEAT = /^repeat\(\s*(\d+)\s*,\s*(.+)\s*\)$/;

/**
 * Read a `grid-template-*` value. `none` or empty is zero tracks. Anything that
 * is not `repeat(<n>, <size>)` (a hand-written track list, `auto-fill`, named
 * lines, `subgrid`) is null: the panel shows it as text instead of rewriting it.
 */
export function parseTracks(css: string): TrackSpec | null {
    const value = css.trim();
    if (!value || value === 'none') return { count: 0, size: '1fr' };
    const m = REPEAT.exec(value);
    if (!m) return null;
    const count = Number(m[1]);
    const size = (m[2] ?? '').trim();
    if (!Number.isInteger(count) || count < 1 || !size) return null;
    return { count, size };
}

/** The `grid-template-*` value for a spec; zero tracks clears it. */
export function formatTracks(spec: TrackSpec): string {
    if (spec.count < 1) return '';
    return `repeat(${Math.round(spec.count)}, ${spec.size.trim() || '1fr'})`;
}

export function trackProperty(kind: TrackKind): 'grid-template-columns' | 'grid-template-rows' {
    return kind === 'rows' ? 'grid-template-rows' : 'grid-template-columns';
}

/** How many tracks a resolved (computed) track list has. */
export function computedTrackCount(css: string): number {
    const value = css.trim();
    if (!value || value === 'none') return 0;
    let depth = 0;
    let count = 0;
    let inToken = false;
    for (const ch of value) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        // `[line-name]` blocks are not tracks.
        if (ch === '[' && depth === 0) {
            depth++;
            inToken = false;
            continue;
        }
        if (ch === ']' && depth === 1) {
            depth--;
            continue;
        }
        if (depth === 0 && /\s/.test(ch)) {
            inToken = false;
        } else if (depth === 0 && !inToken) {
            inToken = true;
            count++;
        }
    }
    return count;
}

/** Decode a Tailwind arbitrary value (`repeat(3,_1fr)` → `repeat(3, 1fr)`). */
export function decodeArbitrary(raw: string): string {
    return raw
        .replace(/\\_/g, '\u0000')
        .replace(/_/g, ' ')
        .replace(/\u0000/g, '_')
        .replace(/,(?=\S)/g, ', ')
        .trim();
}

/**
 * The `grid-template-*` value a Tailwind utility writes, or null when the
 * utility is not a track utility. Variant prefixes must already be stripped.
 */
export function trackValueFromClass(utility: string, kind: TrackKind): string | null {
    const base = kind === 'rows' ? 'grid-rows-' : 'grid-cols-';
    if (!utility.startsWith(base)) return null;
    const rest = utility.slice(base.length);
    if (rest === 'none') return 'none';
    if (rest === 'subgrid') return 'subgrid';
    if (/^\d+$/.test(rest)) return `repeat(${rest}, minmax(0, 1fr))`;
    const arbitrary = /^\[(.+)\]$/.exec(rest);
    if (arbitrary?.[1]) return decodeArbitrary(arbitrary[1]);
    const variable = /^\((--[\w-]+)\)$/.exec(rest);
    if (variable?.[1]) return `var(${variable[1]})`;
    return null;
}

// ── Grid item placement ────────────────────────────────────────────────

const SPAN = /^span\s+(\d+)$/;
const LINE = /^-?\d+$/;

export interface Placement {
    /** Start line as authored, or `auto`. */
    start: string;
    span: number;
}

/** Start and span for one axis of a grid item, from computed start/end. */
export function readPlacement(start: string, end: string): Placement {
    const s = start.trim() || 'auto';
    const e = end.trim() || 'auto';
    const spanMatch = SPAN.exec(e) ?? SPAN.exec(s);
    let span = spanMatch ? Number(spanMatch[1]) : 1;
    if (!spanMatch && LINE.test(s) && LINE.test(e)) {
        span = Math.max(1, Number(e) - Number(s));
    }
    return { span, start: LINE.test(s) ? s : 'auto' };
}

/** One `grid-column` / `grid-row` value; empty (cleared) for a plain one-cell item. */
export function formatPlacement(start: string, span: number): string {
    const n = Math.max(1, Math.round(Number.isFinite(span) ? span : 1));
    const from = start.trim();
    if (!from || from === 'auto') {
        return n === 1 ? '' : `span ${n} / span ${n}`;
    }
    return `${from} / span ${n}`;
}
