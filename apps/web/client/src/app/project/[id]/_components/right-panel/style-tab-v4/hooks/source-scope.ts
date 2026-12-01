/**
 * Which style fields are "set here": changed for the breakpoint you are
 * editing, read from the element's own classes.
 *
 * The approved rule (Studio, #37): only fields changed for the breakpoint you
 * are editing carry the mark. A value that comes from a smaller breakpoint (the
 * base) shows plainly. The web editor writes every edit as a Tailwind class
 * scoped to its frame (`[@media(min-width:1440px)]:pt-[24px]`, or unprefixed on
 * the smallest frame), so a field is set here when one of the element's classes
 * carries exactly this frame's prefix and writes that field's property.
 *
 * "Writes that property" uses the same test the source writer uses to find a
 * class to reset (`packages/parser` `matchesRemoval`): the class would override
 * a probe class the translator writes for the property.
 */
import { customTwMerge } from '@weblab/utility';

/** Tailwind v4's default screens, in px at a 16px root. */
export const DEFAULT_SCREENS: Readonly<Record<string, number>> = {
    sm: 640,
    md: 768,
    lg: 1024,
    xl: 1280,
    '2xl': 1536,
};

const ARBITRARY_MIN_WIDTH = /^\[@media\(min-width:(\d+(?:\.\d+)?)px\)\]:$/;

/** Split `md:hover:pt-4` into its variant prefix (`md:hover:`) and utility. */
export function splitVariant(token: string): { prefix: string; utility: string } {
    let depth = 0;
    let separator = -1;
    for (let i = 0; i < token.length; i++) {
        const ch = token[i];
        if (ch === '[' || ch === '(') depth++;
        else if (ch === ']' || ch === ')') depth--;
        else if (ch === ':' && depth === 0) separator = i;
    }
    return { prefix: token.slice(0, separator + 1), utility: token.slice(separator + 1) };
}

/**
 * The min-width a variant prefix applies from, or null when the prefix is not a
 * plain min-width breakpoint (`hover:`, `dark:`, `max-md:`, `md:hover:`).
 */
export function prefixMinWidth(
    prefix: string,
    screens: Readonly<Record<string, number>> = DEFAULT_SCREENS,
): number | null {
    if (prefix === '') return 0;
    const arbitrary = ARBITRARY_MIN_WIDTH.exec(prefix);
    if (arbitrary?.[1]) return Number(arbitrary[1]);
    const named = /^([A-Za-z0-9_-]+):$/.exec(prefix);
    if (named?.[1] && screens[named[1]] !== undefined) return screens[named[1]] ?? null;
    return null;
}

/** Project screens on top of Tailwind's defaults. */
export function mergeScreens(project: Readonly<Record<string, number>> | null | undefined): Record<string, number> {
    return { ...DEFAULT_SCREENS, ...(project ?? {}) };
}

function stripImportant(utility: string): string {
    return utility.replace(/^!|!$/g, '');
}

const BG_IMAGE = /^bg-(?:\[(?:image:|url\(|image-set\(|(?:repeating-)?(?:linear|radial|conic)-gradient\()|none$|linear-|radial-|conic-)/;

/**
 * The style writer's merge treats every `bg-[…]` as the background fill, so a
 * gradient and a colour replace each other on write (one fill at a time). For
 * the mark they are still two fields: a gradient is not "background colour".
 */
function sameBackgroundKind(utility: string, probe: string): boolean {
    if (!utility.startsWith('bg-') || !probe.startsWith('bg-')) return true;
    return BG_IMAGE.test(utility) === BG_IMAGE.test(probe);
}

/** True when `utility` would override `probe` (same property family). */
export function overridesProbe(utility: string, probe: string): boolean {
    const plain = stripImportant(utility);
    if (!plain || !probe) return false;
    if (!sameBackgroundKind(plain, probe)) return false;
    // tailwind-merge collapses identical classes, so compare directly first.
    if (plain === probe) return true;
    const merged = customTwMerge(probe, plain).split(/\s+/);
    return !merged.includes(probe);
}

/**
 * Is a property set for exactly this breakpoint? `minWidth` is the frame's
 * scope (0 for the smallest frame, which writes unprefixed classes).
 */
export function isSetHere(
    classes: readonly string[],
    minWidth: number,
    probes: readonly string[],
    screens: Readonly<Record<string, number>> = DEFAULT_SCREENS,
): boolean {
    if (probes.length === 0) return false;
    return classes.some((token) => {
        const { prefix, utility } = splitVariant(token);
        if (prefixMinWidth(prefix, screens) !== minWidth) return false;
        return probes.some((probe) => overridesProbe(utility, probe));
    });
}

/**
 * The class that wins for a frame at `minWidth`, mobile-first: the widest
 * breakpoint at or below it, and within one breakpoint the last class written.
 * `read` turns a utility into a value, or null when it does not apply.
 */
export function effectiveFromClasses<T>(
    classes: readonly string[],
    minWidth: number,
    read: (utility: string) => T | null,
    screens: Readonly<Record<string, number>> = DEFAULT_SCREENS,
): T | null {
    let best: { width: number; value: T } | null = null;
    for (const token of classes) {
        const { prefix, utility } = splitVariant(token);
        const width = prefixMinWidth(prefix, screens);
        if (width === null || width > minWidth) continue;
        const value = read(stripImportant(utility));
        if (value === null) continue;
        if (!best || width >= best.width) best = { width, value };
    }
    return best?.value ?? null;
}
