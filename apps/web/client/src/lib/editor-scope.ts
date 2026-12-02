/**
 * Editor scope for the local release: a small visual editor for existing
 * Next.js App Router + Tailwind projects. Text, color, typography, spacing,
 * size, basic flex layout, borders, layers, and pages stay on.
 *
 * Features below are off because they are unfinished, unverified for local
 * projects, or write CSS the source writer cannot round-trip. Flip a flag only
 * after that feature passes a live desktop edit → reload → undo check.
 */
export const EDITOR_SCOPE = {
    /** AI chat panel and the canvas AI menu. Needs credits and multi-file writes. */
    aiChat: false,
    /** Interactions / animation tab. */
    interactions: false,
    /** Comment mode, pins, and panel. */
    comments: false,
    /** CMS mode, bindings, and data pusher. */
    cms: false,
    /** Component masters/instances, chips, and edit mode. */
    components: false,
    /** Brand tab (theme token manager). */
    brand: false,
    /** Variables tab: design tokens in globals.css, plus bind/detach in the style panel. */
    variables: true,
    /** Branch tab and branch chips. */
    branches: false,
    /** Image upload tab and background-image picker. Local writes are text-only. */
    imageUpload: false,
    /** Version history and diff buttons in the top bar. */
    versionHistory: false,
    /** Members / sharing. */
    members: false,
    /** First-run onboarding tour. */
    onboardingTour: false,
    /** Remote cursors and presence. */
    presence: false,
    /** Frame layout guides. */
    layoutGuides: false,
    /**
     * Rare CSS: effects, filters, transitions, transforms, rotate/flip, cursor,
     * text shadow, float/clear, custom properties, grow/overflow behavior.
     * Every value these controls write is compiled with Tailwind v4 in
     * `code/advanced-css-roundtrip.test.ts` and must declare the same CSS.
     */
    advancedCss: true,
    /**
     * Custom properties list in Advanced. Off until the preload reads rules
     * inside `@layer utilities`; until then a saved `[--x:…]` disappears from
     * the list after a reload and cannot be edited or removed there.
     */
    customProperties: false,
    /**
     * Grid display option, column/row tracks and the Grid child section.
     * Track and placement values are compiled with Tailwind v4 in
     * `code/advanced-css-roundtrip.test.ts`.
     */
    gridLayout: true,
    /** Gradient background editor (linear and radial, angle, stops). */
    gradientBackground: true,
} satisfies Record<string, boolean>;

export type EditorScopeFeature = keyof typeof EDITOR_SCOPE;

export function isEditorFeatureEnabled(feature: EditorScopeFeature): boolean {
    return EDITOR_SCOPE[feature];
}
