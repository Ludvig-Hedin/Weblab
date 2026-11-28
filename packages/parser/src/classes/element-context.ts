import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export type ContextState =
    | 'base'
    | 'hover'
    | 'focus-visible'
    | 'active'
    | 'current:aria'
    | 'current:aria-page'
    | 'current:webflow';
export type ContextSheet = string | { path: string; source: string; tree?: 'document' | 'shadow' };
export function stylesheetRevision(sources: readonly ContextSheet[]) {
    const entries = sources.map((s) =>
        typeof s === 'string' ? ['', 'document', s] : [s.path, s.tree ?? 'document', s.source],
    );
    return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(entries))));
}
declare const runtimeIdentity: unique symbol;
type RuntimeId = string & { readonly [runtimeIdentity]: true };

/** Confirm that the document-wide handle lookup selects exactly this live node. */
export function verifyRuntimeId<T extends object>(
    handle: string | null,
    selected: T,
    resolved: readonly T[],
): RuntimeId | null {
    return handle?.trim() && resolved.length === 1 && resolved[0] === selected
        ? (handle as RuntimeId)
        : null;
}

export interface SnapshotKey {
    documentId: string;
    runtimeId: RuntimeId | null;
    sourceId: string | null;
    domRevision: string;
    treeScope: 'document' | 'shadow' | 'slotted' | 'host';
    classes: readonly string[];
    viewportWidth: number;
    state: ContextState;
    stylesheetRevision: string;
}
export interface ElementQuery {
    path: string;
    ruleStart: number;
    selector: string;
    subject?: string;
    scoped: boolean;
    states: Partial<Record<ContextState, boolean | string | null>>;
    needsAriaValue?: Partial<Record<ContextState, boolean>>;
}
export interface ElementPlan {
    queries: ElementQuery[];
    stylesheetRevision: string;
}
export interface ElementContext {
    key: SnapshotKey;
    matches: Record<string, boolean>;
    scopedMatches: Record<string, boolean>;
}
export function validSnapshot(key: SnapshotKey | undefined): key is SnapshotKey {
    return (
        !!key &&
        [key.runtimeId, key.documentId, key.domRevision, key.stylesheetRevision].every(
            (s) => typeof s === 'string' && s.length > 0,
        ) &&
        [
            'base',
            'hover',
            'focus-visible',
            'active',
            'current:aria',
            'current:aria-page',
            'current:webflow',
        ].includes(key.state) &&
        ['document', 'shadow', 'slotted', 'host'].includes(key.treeScope) &&
        Array.isArray(key.classes) &&
        key.classes.every((c) => typeof c === 'string') &&
        Number.isFinite(key.viewportWidth) &&
        key.viewportWidth > 0
    );
}
export function sameSnapshot(a: SnapshotKey | undefined, b: SnapshotKey | undefined) {
    return (
        validSnapshot(a) &&
        validSnapshot(b) &&
        a.documentId === b.documentId &&
        a.runtimeId === b.runtimeId &&
        a.sourceId === b.sourceId &&
        a.domRevision === b.domRevision &&
        a.treeScope === b.treeScope &&
        a.state === b.state &&
        a.viewportWidth === b.viewportWidth &&
        a.stylesheetRevision === b.stylesheetRevision &&
        a.classes.length === b.classes.length &&
        a.classes.every((c, i) => c === b.classes[i])
    );
}
export function buildElementContext(
    plan: ElementPlan,
    matches: (selector: string) => boolean | undefined,
    key: SnapshotKey,
    verifyScope?: (
        path: string,
        selector: string,
        state: ContextState,
        ruleStart: number,
    ) => boolean | undefined,
): ElementContext {
    if (!validSnapshot(key)) throw Error('Selector capture requires a verified selection snapshot');
    if (key.stylesheetRevision !== plan.stylesheetRevision)
        throw Error('Selector plan and selection snapshot must have the same stylesheet revision');
    const context: ElementContext = {
        key: { ...key, classes: [...key.classes] },
        matches: Object.create(null) as Record<string, boolean>,
        scopedMatches: Object.create(null) as Record<string, boolean>,
    };
    const cache = new Map<string, boolean | undefined>();
    function check(selector: string) {
        if (!cache.has(selector)) {
            try {
                cache.set(selector, matches(selector));
            } catch {
                cache.set(selector, undefined);
            }
        }
        return cache.get(selector);
    }
    for (const query of plan.queries) {
        if (query.scoped || key.treeScope !== 'document') {
            const id = JSON.stringify([query.path, query.ruleStart, query.selector]);
            try {
                const verified = verifyScope?.(
                    query.path,
                    query.selector,
                    key.state,
                    query.ruleStart,
                );
                if (typeof verified === 'boolean') context.scopedMatches[id] = verified;
            } catch {
                /* The bridge could not verify this scope. */
            }
            continue;
        }
        const test = query.states[key.state];
        const result =
            query.subject && check(query.subject) === false
                ? false
                : query.needsAriaValue?.[key.state] && check('[aria-current]') !== true
                  ? undefined
                  : typeof test === 'string'
                    ? check(test)
                    : test;
        if (typeof result === 'boolean') context.matches[query.selector] = result;
    }
    return context;
}
