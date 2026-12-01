/**
 * Pure helpers for the rare-CSS transform controls (Position's flip buttons
 * and the Transforms sliders).
 *
 * The panel reads `transform` from the browser, which reports `none` or a
 * `matrix(a, b, c, d, e, f)` and never the authored `scaleX(-1)`. Flip state
 * is therefore read from the matrix, and toggling a flip mirrors the matrix
 * instead of editing text.
 */

type Matrix = [number, number, number, number, number, number];

function parseTransform(value: string): Matrix | null {
    const v = value.trim();
    if (!v || v === 'none') return [1, 0, 0, 1, 0, 0];
    const m = /^matrix\(([^)]+)\)$/.exec(v);
    if (m?.[1]) {
        const parts = m[1].split(',').map((p) => Number(p.trim()));
        return parts.length === 6 && parts.every(Number.isFinite) ? (parts as Matrix) : null;
    }
    // Authored text (an unsaved edit still shown as typed).
    const fns = [...v.matchAll(/(scaleX|scaleY|scale)\(([^)]+)\)/g)];
    if (fns.length === 0 || v.replace(/(scaleX|scaleY|scale)\([^)]+\)/g, '').trim()) return null;
    let a = 1;
    let d = 1;
    for (const [, fn, arg = ''] of fns) {
        const [x = Number.NaN, y] = arg.split(',').map((p) => Number(p.trim()));
        if (fn === 'scaleX') a *= x;
        else if (fn === 'scaleY') d *= x;
        else {
            a *= x;
            d *= y ?? x;
        }
    }
    return Number.isFinite(a) && Number.isFinite(d) ? [a, 0, 0, d, 0, 0] : null;
}

export function readFlip(value: string): { horizontal: boolean; vertical: boolean } {
    const m = parseTransform(value);
    return { horizontal: !!m && m[0] < 0, vertical: !!m && m[3] < 0 };
}

function format(n: number): string {
    return Number(n.toFixed(6)).toString();
}

/**
 * The transform to write after toggling a flip, or `null` when the current
 * value cannot be read (the control then stays as it is).
 */
export function toggleFlip(value: string, axis: 'horizontal' | 'vertical'): string | null {
    const m = parseTransform(value);
    if (!m) return null;
    const [a, b, c, d, e, f] = m;
    const next: Matrix = axis === 'horizontal' ? [-a, -b, c, d, e, f] : [a, b, -c, -d, e, f];
    const [na, nb, nc, nd, ne, nf] = next;
    const pureScale = nb === 0 && nc === 0 && ne === 0 && nf === 0 && Math.abs(na) === 1 && Math.abs(nd) === 1;
    if (pureScale) {
        const parts = [na < 0 ? 'scaleX(-1)' : '', nd < 0 ? 'scaleY(-1)' : ''].filter(Boolean);
        return parts.join(' ');
    }
    return `matrix(${next.map(format).join(', ')})`;
}

/** Slider values arrive as bare numbers; CSS needs the unit. */
export function withUnit(value: string, unit: 'px' | 'deg'): string {
    const v = value.trim();
    return /^-?\d+(\.\d+)?$/.test(v) ? `${v}${unit}` : v;
}

/**
 * Browsers report transition times in seconds (`0s`, `0.3s`), so a duration
 * field that took its unit from the computed value would turn a typed `300`
 * into 300 seconds. Show times in milliseconds instead.
 */
export function timeInMs(value: string): string {
    const v = value.trim();
    const match = /^(-?\d*\.?\d+)s$/.exec(v);
    if (!match) return v;
    return `${Number((Number(match[1]) * 1000).toFixed(3))}ms`;
}

/** Every time in a transition shorthand (`all 0.3s ease 0s`) in milliseconds. */
export function shorthandTimesInMs(value: string): string {
    return value.replace(/(^|[\s,(])(-?\d*\.?\d+)s(?=$|[\s,)])/g, (_m, lead: string, n: string) =>
        `${lead}${Number((Number(n) * 1000).toFixed(3))}ms`);
}
