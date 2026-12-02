import { twMerge } from 'tailwind-merge';
import { RejectedSourceEdit } from './write-result';

import type { CodeDiffRequest } from '@weblab/models/code';
import type { StyleChange } from '@weblab/models/style';
import type { BreakpointEntry } from '@weblab/parser';
import { StyleChangeType } from '@weblab/models/style';
import { rebaseToMobileFirst, removeMatchingClasses, tailwindPrefixForWidth } from '@weblab/parser';
import { CssToTailwindTranslator, propertyMap } from '@weblab/utility';

/**
 * `prefix` scopes the classes to a breakpoint (e.g. `lg:`). The preview
 * applies a breakpoint edit with `@media (min-width)`, so source must too;
 * an unprefixed write at Desktop would leak into Phone after reload.
 */
export function addTailwindToRequest(
    request: CodeDiffRequest,
    styles: Record<string, StyleChange>,
    prefix = '',
    original: Record<string, StyleChange> = {},
): void {
    const newClasses: string[] = [];
    for (const [property, style] of Object.entries(styles)) {
        const clear = style.type === StyleChangeType.Remove || !style.value.trim();
        const previous = original[property];
        const probe = previous?.value.trim()
            ? previous
            : { value: probeValueFor(property), type: StyleChangeType.Value };
        const classes = writableClasses(request.oid, property, clear ? probe : style);
        if (!classes.length) throw new RejectedSourceEdit(`No writable Tailwind class for ${property}.`);
        if (clear) {
            request.classRemovals ??= [];
            request.classRemovals.push(...classes.map(probeClass => ({ prefix, probeClass })));
        } else {
            // Rare-CSS values can be written by several class shapes (an
            // older `rotate-12`, `touch-pan-x` next to `touch-pan-y`,
            // `filter blur-xs` next to `[filter:…]`) that tailwind-merge
            // keeps side by side. Remove whatever wrote the previous value
            // first so the new class is the only one left.
            if (RARE_CSS_PROPERTIES.has(property) || property.startsWith('--')) {
                const before = previous?.value.trim() ? writableClasses(request.oid, property, previous) : [];
                if (before.length) {
                    request.classRemovals ??= [];
                    request.classRemovals.push(...before.map(probeClass => ({ prefix, probeClass })));
                }
            }
            newClasses.push(...classes.map(cls => `${prefix}${cls}`));
        }
    }
    request.attributes.className = twMerge(request.attributes.className || '', newClasses);
}

const COLOR_PROPERTY = /color$|^fill$|^stroke$/;

/** Keyword or shaped sample values; anything else probes with a length. */
const PROBE_VALUES: Readonly<Record<string, string>> = {
    'align-items': 'center',
    'aspect-ratio': '16 / 9',
    'backdrop-filter': 'blur(2px)',
    'backface-visibility': 'hidden',
    'background-image': 'linear-gradient(90deg, #000 0%, #fff 100%)',
    'border-style': 'dashed',
    'box-shadow': '0 1px 2px #000',
    clear: 'both',
    cursor: 'pointer',
    display: 'grid',
    filter: 'blur(2px)',
    'flex-direction': 'column',
    'flex-grow': '7',
    float: 'left',
    'font-family': 'Inter',
    'font-weight': '600',
    'grid-column': 'span 2 / span 2',
    'grid-row': 'span 2 / span 2',
    'grid-template-columns': 'repeat(3, 1fr)',
    'grid-template-rows': 'repeat(3, 1fr)',
    'justify-content': 'center',
    'mix-blend-mode': 'multiply',
    'object-fit': 'cover',
    opacity: '0.7',
    'outline-style': 'dashed',
    overflow: 'hidden',
    'perspective-origin': 'center',
    'pointer-events': 'none',
    position: 'relative',
    rotate: '45deg',
    'text-align': 'center',
    'text-decoration-line': 'underline',
    'text-shadow': '0 1px 2px #000',
    'text-transform': 'uppercase',
    'touch-action': 'none',
    transform: 'scaleX(-1)',
    'transform-origin': 'center',
    'transform-style': 'preserve-3d',
    transition: 'all 200ms ease',
    'transition-delay': '100ms',
    'transition-duration': '300ms',
    'transition-property': 'opacity',
    'transition-timing-function': 'ease-in',
    'user-select': 'none',
    'z-index': '7',
};

/**
 * A sample value of the right type for a property, used to find the class
 * family that writes it (to clear it, or to tell whether it is set). A length
 * is right for sizes and spacing, but a colour probed with `0px` would find
 * `text-[0px]` (font size), `text-align` would too, and a gradient would find
 * a background position.
 */
export function probeValueFor(property: string): string {
    if (COLOR_PROPERTY.test(property)) return '#123456';
    return PROBE_VALUES[property] ?? '0px';
}

/**
 * Properties written by the style panel's rare-CSS sections (Effects,
 * Transitions, Transforms, Cursor, Advanced, rotate/flip, text shadow,
 * grow/overflow). When the translator has no utility for one of their
 * values, the value is written exactly as a Tailwind arbitrary property.
 */
export const RARE_CSS_PROPERTIES: ReadonlySet<string> = new Set([
    'mix-blend-mode', 'outline-style', 'outline-width', 'outline-color', 'outline-offset',
    'box-shadow', 'filter', 'backdrop-filter',
    'transition', 'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
    'perspective', 'rotate', 'transform', 'transform-origin', 'perspective-origin', 'transform-style',
    'backface-visibility',
    'cursor', 'pointer-events', 'user-select', 'touch-action',
    'text-shadow', 'float', 'clear', 'flex-grow', 'overflow',
]);

/**
 * `[property:value]`, with spaces written as `_`. Values that already hold an
 * underscore or a bracket are refused: Tailwind would read `_` as a space and
 * the JSX writer cannot keep its escape.
 */
export function arbitraryPropertyClass(property: string, value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed || /[[\]_]/.test(trimmed)) return null;
    return `[${property}:${trimmed.replace(/\s+/g, '_')}]`;
}

function writableClasses(oid: string, property: string, style: StyleChange): string[] {
    const classes = getTailwindClasses(oid, { [property]: style }).filter(Boolean);
    if (classes.length || !RARE_CSS_PROPERTIES.has(property) || style.type === StyleChangeType.Custom) return classes;
    const fallback = arbitraryPropertyClass(property, style.value);
    return fallback ? [fallback] : [];
}

export function getTailwindClasses(oid: string, styles: Record<string, StyleChange>): string[] {
    const customColors = Object.entries(styles).reduce(
        (acc, [key, style]) => {
            if (style.type === StyleChangeType.Custom) {
                acc[key] = style;
            }
            return acc;
        },
        {} as Record<string, StyleChange>,
    );
    // The translator has no rule for custom properties (`--card-gap`), so
    // write them as Tailwind arbitrary properties.
    const customPropertyClasses = Object.entries(styles)
        .filter(([key, style]) => key.startsWith('--') && style.type !== StyleChangeType.Custom)
        .map(([key, style]) => arbitraryPropertyClass(key, style.value))
        .filter((cls): cls is string => !!cls);
    const normalColors = Object.entries(styles).reduce(
        (acc, [key, style]) => {
            if (style.type !== StyleChangeType.Custom && !key.startsWith('--')) {
                acc[key] = style;
            }
            return acc;
        },
        {} as Record<string, StyleChange>,
    );

    const css = createCSSRuleString(oid, normalColors);
    const tw = CssToTailwindTranslator(css);
    const twClasses = tw.data.flatMap((res) => res.resultVal.split(/\s+/)).filter(Boolean);

    const customClasses = Object.entries(customColors)
        .map(([key, style]) => {
            const cssKey = key.replace(/([A-Z])/g, '-$1').toLowerCase();
            const css = propertyMap.get(cssKey.trim());
            if (typeof css === 'function') {
                return css(style.value, true);
            }
        })
        .filter((v) => v !== undefined);

    return [...twClasses, ...customPropertyClasses, ...customClasses];
}

export function createCSSRuleString(oid: string, styles: Record<string, StyleChange>) {
    const cssString = Object.entries(styles)
        .map(
            ([property, value]) =>
                `${property.replace(/([A-Z])/g, '-$1').toLowerCase()}: ${value.value.trim()};`,
        )
        .join(' ');
    return `${oid} { ${cssString} }`;
}

/**
 * Append a fully-rebased responsive className for a single property to a
 * code-diff request. The caller already computed the rebased mobile-first
 * emit set via `rebaseToMobileFirst`; this helper just translates each entry
 * to a Tailwind class fragment, prepends its breakpoint prefix, and merges
 * into the request's existing className. Stale variants for the same
 * utility family are removed first so cleared overrides don't leave behind
 * orphan `md:p-2`-style classes.
 */
export function addResponsiveTailwindToRequest(
    request: CodeDiffRequest,
    property: string,
    breakpointEntries: BreakpointEntry[],
    removedEntries: BreakpointEntry[] = [],
    options: { tailwindPrefixes?: Record<string, number>; exactThresholds?: boolean } = {},
): void {
    const rebased = rebaseToMobileFirst(breakpointEntries, options);
    const removals: { prefix: string; probeClass: string }[] = [];
    for (const entry of removedEntries) {
        if (entry.value === undefined) continue;
        const classes = getTailwindClasses(request.oid, {
            [property]: { type: StyleChangeType.Value, value: entry.value },
        });
        const prefix = !options.exactThresholds && entry.id === 'phone' ? '' : tailwindPrefixForWidth(entry.minWidth, options.tailwindPrefixes, options.exactThresholds);
        for (const cls of classes) removals.push({ prefix, probeClass: cls });
    }

    const additions: string[] = [];
    for (const entry of rebased) {
        const styleChange: Record<string, StyleChange> = {
            [property]: { type: StyleChangeType.Value, value: entry.value },
        };
        const classes = getTailwindClasses(request.oid, styleChange);
        for (const cls of classes) {
            additions.push(entry.tailwindPrefix ? `${entry.tailwindPrefix}${cls}` : cls);
        }
    }
    if (additions.length === 0 && removals.length === 0) return;
    request.classRemovals = [...(request.classRemovals ?? []), ...removals];

    // Strip any stale responsive variants for this property family before merging.
    // We don't have a reliable Tailwind utility prefix for every CSS property
    // (translator output varies), so we use twMerge's existing conflict-resolution
    // semantics — the additions go last so they win.
    const existing = removeMatchingClasses(request.attributes.className || '', removals);
    request.attributes.className = twMerge(existing, additions.join(' '));
}

export { tailwindPrefixForWidth };
