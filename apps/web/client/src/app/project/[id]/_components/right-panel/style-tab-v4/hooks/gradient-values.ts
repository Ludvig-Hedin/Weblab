/**
 * CSS gradients for the Background section: parse, edit, serialise.
 *
 * Ported from Weblab Studio (`apps/desktop-local/packages/overlay/src/inspector/gradient.ts`,
 * #37). Studio is its own workspace, so the logic is copied rather than
 * imported; keep the two in step.
 *
 * The rule is lossless round-tripping: `parseGradient` returns null rather than
 * guess, and the caller then leaves the original text alone (the panel shows it
 * as raw text). Shape, `at` position, repeating, angle units and double-position
 * stops all survive. Colour hints (a bare position between two stops) are the
 * one thing dropped, as in Studio.
 */

export type GradientKind = 'linear' | 'radial' | 'conic';

export interface GradientStop {
    color: string;
    /** Position as authored, with its unit (`50%`, `2rem`). Empty when omitted. */
    position: string;
    /** Second position of a double-position stop (`red 20% 40%`). */
    positionEnd?: string;
}

export interface Gradient {
    /** `45deg`, `to right`, `circle at 30% 40%`, `from 90deg`, or empty. */
    geometry: string;
    kind: GradientKind;
    repeating: boolean;
    stops: GradientStop[];
}

const GRADIENT_FN = /^(repeating-)?(linear|radial|conic)-gradient\s*\(([\s\S]*)\)$/i;
const GEOMETRY =
    /^\s*(to\s+[a-z\s]+|from\s+[-\d.]+(?:deg|rad|grad|turn)|[-\d.]+(?:deg|rad|grad|turn)|(?:circle|ellipse)[^,]*|at\s+[^,]+|closest-\w+|farthest-\w+)\s*$/i;
const LENGTH_OR_PERCENT = /^[-\d.]+(%|px|r?em|v[hw]|ch|ex|pt|cm|mm|in|pc)$/i;
const ANGLE = /^([-\d.]+)(deg|rad|grad|turn)$/i;
const FROM_KEYWORD = /^from\s+/;
const PERCENT_POSITION = /^([-\d.]+)%$/;

const SIDE_ANGLES: Record<string, number> = {
    'to bottom': 180,
    'to bottom left': 225,
    'to bottom right': 135,
    'to left': 270,
    'to left bottom': 225,
    'to left top': 315,
    'to right': 90,
    'to right bottom': 135,
    'to right top': 45,
    'to top': 0,
    'to top left': 315,
    'to top right': 45,
};

/** Split on a separator at the top level only (not inside parentheses). */
function splitTopLevel(value: string, isSeparator: (ch: string) => boolean): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of value) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        if (depth === 0 && isSeparator(ch)) {
            if (current.trim()) parts.push(current.trim());
            current = '';
            continue;
        }
        current += ch;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
}

/** Top-level comma list: `a, rgb(1, 2, 3), b` → three parts. */
export function splitTopCommas(value: string): string[] {
    return splitTopLevel(value, (ch) => ch === ',');
}

function splitWords(value: string): string[] {
    return splitTopLevel(value, (ch) => /\s/.test(ch));
}

export function isGradient(value: string): boolean {
    return GRADIENT_FN.test(value.trim());
}

/**
 * Parse one gradient function. Null when it is not a gradient or its stops do
 * not survive parsing, so the caller keeps the original text.
 */
export function parseGradient(css: string): Gradient | null {
    const match = GRADIENT_FN.exec(css.trim());
    if (!match) return null;
    const [, repeating, rawKind, inner = ''] = match;
    const parts = splitTopCommas(inner);
    if (parts.length === 0) return null;

    let geometry = '';
    if (GEOMETRY.test(parts[0] ?? '')) {
        geometry = (parts.shift() ?? '').trim();
    }
    const stops = parts.map(parseStop).filter((s): s is GradientStop => s !== null);
    if (stops.length < 2) return null;
    return {
        geometry,
        kind: (rawKind ?? 'linear').toLowerCase() as GradientKind,
        repeating: Boolean(repeating),
        stops,
    };
}

function parseStop(text: string): GradientStop | null {
    const words = splitWords(text.trim());
    if (words.length === 0) return null;
    // Only positions: a colour hint. Dropped (see the header).
    if (words.every((word) => LENGTH_OR_PERCENT.test(word))) return null;
    const positions: string[] = [];
    const colorWords: string[] = [];
    for (const word of words) {
        if (LENGTH_OR_PERCENT.test(word) && colorWords.length > 0) positions.push(word);
        else colorWords.push(word);
    }
    const color = colorWords.join(' ');
    if (!color) return null;
    return { color, position: positions[0] ?? '', positionEnd: positions[1] };
}

/** Serialise, stops in ascending rendered order (CSS clamps out-of-order stops). */
export function formatGradient(gradient: Gradient): string {
    const parts: string[] = [];
    if (gradient.geometry) parts.push(gradient.geometry);
    for (const stop of sortedStops(gradient)) {
        parts.push([stop.color, stop.position, stop.positionEnd].filter(Boolean).join(' '));
    }
    const prefix = gradient.repeating ? 'repeating-' : '';
    return `${prefix}${gradient.kind}-gradient(${parts.join(', ')})`;
}

function toDegrees(value: number, unit: string): number {
    switch (unit.toLowerCase()) {
        case 'rad':
            return (value * 180) / Math.PI;
        case 'grad':
            return value * 0.9;
        case 'turn':
            return value * 360;
        default:
            return value;
    }
}

export function normalizeAngle(degrees: number): number {
    return ((degrees % 360) + 360) % 360;
}

/** The angle in degrees (0–360), or null for radial / unreadable geometry. */
export function angleOf(gradient: Gradient): number | null {
    if (gradient.kind === 'radial') return null;
    const geometry = gradient.geometry.trim().toLowerCase();
    if (!geometry) return gradient.kind === 'linear' ? 180 : 0;
    const side = SIDE_ANGLES[geometry.replace(/\s+/g, ' ')];
    if (side !== undefined) return side;
    const angle = ANGLE.exec(geometry.replace(FROM_KEYWORD, ''));
    if (!angle) return null;
    const [, magnitude = '0', unit = 'deg'] = angle;
    return normalizeAngle(toDegrees(Number.parseFloat(magnitude), unit));
}

/** Write a new angle, keeping the `from` keyword a conic gradient needs. */
export function withAngle(gradient: Gradient, degrees: number): Gradient {
    const rounded = Math.round(normalizeAngle(degrees) * 100) / 100;
    const value = `${rounded}deg`;
    return { ...gradient, geometry: gradient.kind === 'conic' ? `from ${value}` : value };
}

/** A stop's position as a 0–1 fraction (even spread when it has none). */
export function stopFraction(stop: GradientStop, index: number, total: number): number {
    const percent = PERCENT_POSITION.exec(stop.position.trim());
    if (percent) return Math.min(1, Math.max(0, Number.parseFloat(percent[1] ?? '0') / 100));
    return total <= 1 ? 0 : index / (total - 1);
}

/** Stops sorted by rendered position; equal positions keep their order. */
export function sortedStops(gradient: Gradient): GradientStop[] {
    return gradient.stops
        .map((stop, index) => ({ key: stopFraction(stop, index, gradient.stops.length), index, stop }))
        .sort((a, b) => a.key - b.key || a.index - b.index)
        .map((entry) => entry.stop);
}

/** Every stop with an explicit percentage, so rows show and edit a number. */
export function withExplicitPositions(gradient: Gradient): Gradient {
    const total = gradient.stops.length;
    return {
        ...gradient,
        stops: gradient.stops.map((stop, i) =>
            stop.position
                ? stop
                : { ...stop, position: `${Math.round(stopFraction(stop, i, total) * 100)}%` },
        ),
    };
}

/** A left-to-right preview of the stops, for the editor's bar. */
export function barCss(gradient: Gradient): string {
    const all = sortedStops(gradient);
    const stops = all
        .map((stop, i) => `${stop.color} ${Math.round(stopFraction(stop, i, all.length) * 100)}%`)
        .join(', ');
    return `linear-gradient(to right, ${stops})`;
}

/** The default a designer gets when switching Background to Gradient. */
export function defaultGradient(fromColor?: string): Gradient {
    const start = fromColor && fromColor !== 'rgba(0, 0, 0, 0)' && fromColor !== 'transparent'
        ? fromColor
        : '#ffffff';
    return {
        geometry: '180deg',
        kind: 'linear',
        repeating: false,
        stops: [
            { color: start, position: '0%' },
            { color: '#000000', position: '100%' },
        ],
    };
}

const NAMED: Record<string, [number, number, number]> = {
    black: [0, 0, 0],
    white: [255, 255, 255],
    red: [255, 0, 0],
    blue: [0, 0, 255],
    green: [0, 128, 0],
};

/** `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()` and a few names → RGBA. */
function readColor(color: string): [number, number, number, number] | null {
    const value = color.trim().toLowerCase();
    const named = NAMED[value];
    if (named) return [...named, 1];
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value);
    if (hex?.[1]) {
        const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
        const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
        return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
    }
    const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(value);
    if (rgb) {
        const alphaRaw = rgb[4];
        const alpha = alphaRaw === undefined ? 1 : alphaRaw.endsWith('%') ? Number.parseFloat(alphaRaw) / 100 : Number(alphaRaw);
        return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alpha];
    }
    return null;
}

/** The colour halfway between two stops; the nearer one when either is unreadable. */
export function mixColors(a: string, b: string, t = 0.5): string {
    const ca = readColor(a);
    const cb = readColor(b);
    if (!(ca && cb)) return t < 0.5 ? a : b;
    const ch = (i: number) => ca[i]! + (cb[i]! - ca[i]!) * t;
    const [r, g, bl, alpha] = [0, 1, 2, 3].map(ch) as [number, number, number, number];
    const rgb = `${Math.round(r)}, ${Math.round(g)}, ${Math.round(bl)}`;
    return alpha >= 0.999 ? `rgb(${rgb})` : `rgba(${rgb}, ${Math.round(alpha * 1000) / 1000})`;
}

/** Add a stop halfway into the widest gap between neighbouring stops. */
export function addStop(gradient: Gradient): Gradient {
    const explicit = withExplicitPositions(gradient);
    const sorted = sortedStops(explicit);
    let at = 50;
    let color = sorted[0]?.color ?? '#000000';
    let widest = -1;
    for (let i = 0; i < sorted.length - 1; i++) {
        const a = stopFraction(sorted[i]!, i, sorted.length) * 100;
        const b = stopFraction(sorted[i + 1]!, i + 1, sorted.length) * 100;
        if (b - a > widest) {
            widest = b - a;
            at = Math.round((a + b) / 2);
            color = mixColors(sorted[i]!.color, sorted[i + 1]!.color);
        }
    }
    return { ...explicit, stops: [...explicit.stops, { color, position: `${at}%` }] };
}

/** Remove a stop; a gradient keeps at least two. */
export function removeStop(gradient: Gradient, index: number): Gradient {
    if (gradient.stops.length <= 2) return gradient;
    return { ...gradient, stops: gradient.stops.filter((_, i) => i !== index) };
}

export function updateStop(gradient: Gradient, index: number, patch: Partial<GradientStop>): Gradient {
    return {
        ...gradient,
        stops: gradient.stops.map((stop, i) => (i === index ? { ...stop, ...patch } : stop)),
    };
}

/** Switch linear ↔ radial, keeping the stops. */
export function withKind(gradient: Gradient, kind: GradientKind): Gradient {
    if (gradient.kind === kind) return gradient;
    if (kind === 'radial') return { ...gradient, kind, geometry: '' };
    const angle = angleOf(gradient) ?? 180;
    return withAngle({ ...gradient, kind }, angle);
}
