'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';

import type { ReactNode } from 'react';
import { StyleChangeType } from '@weblab/models/style';

import { useEditorEngine } from '@/components/store/editor';
import { readProjectBreakpoints } from '@/components/store/editor/code/project-breakpoints';
import { getTailwindClasses, probeValueFor } from '@/components/store/editor/code/tailwind';
import { effectiveFromClasses, isSetHere, mergeScreens } from './source-scope';

/**
 * What the selected element's source says, for the breakpoint being edited:
 * its classes (as rendered on the canvas, i.e. as saved), the frame's scope
 * (`minWidth`, 0 on the smallest frame) and the parent's display (for the Grid
 * item controls).
 */
export interface SourceScope {
    classes: readonly string[];
    minWidth: number;
    screens: Readonly<Record<string, number>>;
    parentDisplay: string;
    /** True once the classes for the current selection have been read. */
    ready: boolean;
}

const EMPTY: SourceScope = {
    classes: [],
    minWidth: 0,
    screens: mergeScreens(null),
    parentDisplay: '',
    ready: false,
};

const SourceScopeContext = createContext<SourceScope>(EMPTY);

// The canvas shows a saved class only after the source write lands and the
// preview reloads, so the classes are read again a few times after a change.
const REREAD_DELAYS_MS = [0, 1500, 4000, 8000] as const;

/** Project screens per branch; read once, they rarely change. */
const screensByBranch = new Map<string, Promise<Record<string, number>>>();

export const SourceScopeProvider = observer(function SourceScopeProvider({
    children,
}: {
    children: ReactNode;
}) {
    const editorEngine = useEditorEngine();
    const selected = editorEngine.elements.selected[0];
    const frameView = selected ? editorEngine.frames.get(selected.frameId)?.view : null;
    const minWidth = selected
        ? editorEngine.style.activeBreakpointContext(selected)?.minWidth ?? 0
        : 0;
    const [state, setState] = useState<Omit<SourceScope, 'minWidth'>>(EMPTY);

    const branchId = selected?.branchId;
    useEffect(() => {
        if (!branchId) return;
        let cancelled = false;
        let pending = screensByBranch.get(branchId);
        if (!pending) {
            const codeEditor = editorEngine.branches.getBranchDataById(branchId)?.codeEditor;
            pending = codeEditor
                ? readProjectBreakpoints((path) => codeEditor.readFile(path)).catch(() => ({}))
                : Promise.resolve({});
            screensByBranch.set(branchId, pending);
        }
        void pending.then((project) => {
            if (!cancelled) setState((prev) => ({ ...prev, screens: mergeScreens(project) }));
        });
        return () => {
            cancelled = true;
        };
    }, [branchId, editorEngine.branches]);

    // `selected` is a new object after every style write, Undo and Redo
    // (the action re-selects the element), so this effect re-runs then.
    useEffect(() => {
        if (!selected || !frameView) {
            setState((prev) => ({ ...prev, classes: [], parentDisplay: '', ready: false }));
            return;
        }
        let cancelled = false;
        const read = async () => {
            try {
                const [element, parentStyle] = await Promise.all([
                    frameView.getActionElement(selected.domId),
                    selected.parent?.domId
                        ? frameView.getComputedStyleByDomId(selected.parent.domId)
                        : Promise.resolve({} as Record<string, string>),
                ]);
                if (cancelled) return;
                const className = element?.attributes.className ?? element?.attributes.class ?? '';
                const classes = className.split(/\s+/).filter(Boolean);
                const parentDisplay = String(parentStyle?.display ?? '');
                setState((prev) =>
                    prev.ready &&
                    prev.parentDisplay === parentDisplay &&
                    prev.classes.join(' ') === classes.join(' ')
                        ? prev
                        : { ...prev, classes, parentDisplay, ready: true },
                );
            } catch {
                // The frame may be reloading; the next read picks it up.
            }
        };
        const timers = REREAD_DELAYS_MS.map((delay) => setTimeout(() => void read(), delay));
        return () => {
            cancelled = true;
            timers.forEach(clearTimeout);
        };
    }, [selected, frameView]);

    const value = useMemo<SourceScope>(() => ({ ...state, minWidth }), [state, minWidth]);
    return <SourceScopeContext.Provider value={value}>{children}</SourceScopeContext.Provider>;
});

export function useSourceScope(): SourceScope {
    return useContext(SourceScopeContext);
}

/** Probe classes the translator writes for a property; cached per value. */
const probeCache = new Map<string, string[]>();

export function probeClassesFor(property: string): string[] {
    const cached = probeCache.get(property);
    if (cached) return cached;
    let classes: string[] = [];
    try {
        classes = getTailwindClasses('probe', {
            [property]: { type: StyleChangeType.Value, value: probeValueFor(property) },
        }).filter(Boolean);
    } catch {
        classes = [];
    }
    probeCache.set(property, classes);
    return classes;
}

/**
 * True when any of `properties` is set for exactly the breakpoint being edited.
 * Drives the "set here" dot on a field group's label.
 */
export function useSetHere(properties: readonly string[] | undefined): boolean {
    const scope = useSourceScope();
    return useMemo(() => {
        if (!properties?.length || !scope.ready) return false;
        return properties.some((property) =>
            isSetHere(scope.classes, scope.minWidth, probeClassesFor(property), scope.screens),
        );
    }, [properties, scope]);
}

/** The value a class sets for this frame, mobile-first, or null. */
export function useEffectiveClassValue<T>(read: (utility: string) => T | null): T | null {
    const scope = useSourceScope();
    return useMemo(
        () => (scope.ready ? effectiveFromClasses(scope.classes, scope.minWidth, read, scope.screens) : null),
        // `read` is a stable module-level function at every call site.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [scope],
    );
}
