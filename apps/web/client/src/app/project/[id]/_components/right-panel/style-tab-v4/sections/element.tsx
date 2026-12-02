'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import type { ActionElement } from '@weblab/models/actions';
import { Popover, PopoverContent, PopoverTrigger } from '@weblab/ui/popover';
import { toast } from '@weblab/ui/sonner';
import { cn } from '@weblab/ui/utils';

import { useEditorEngine } from '@/components/store/editor';
import {
    ChipInput,
    GroupShell,
    IconButtonSm,
    IconPencil,
    LabeledTextInput,
    SelectField,
} from '../controls';
import { Section } from './section';

const COMMON_TAGS = [
    'div',
    'span',
    'section',
    'article',
    'header',
    'footer',
    'main',
    'nav',
    'aside',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'a',
    'button',
    'ul',
    'ol',
    'li',
    'img',
];

const TAG_OPTIONS = COMMON_TAGS.map((tag) => ({ value: tag, label: tag }));

/**
 * v4 Element section — Tag + ID paired columns, ChipInput classes group
 * with raw-edit popover. Links are edited in the right panel's Link tab.
 *
 * Commit pipeline and selection-guard (`isStillSelected`) are copied
 * directly from the v3 implementation to preserve correctness.
 */
export const ElementSection = observer(function ElementSection() {
    const t = useTranslations('editor.stylePanel');
    const editorEngine = useEditorEngine();
    const selected = editorEngine.elements.selected[0];
    const [actionElement, setActionElement] = useState<ActionElement | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [rawEditOpen, setRawEditOpen] = useState(false);
    const [rawDraft, setRawDraft] = useState('');

    // Reactive view-readiness signal: reading `.view` here (inside an
    // `observer`) subscribes to the observable FramesManager map, so when
    // `registerView` attaches the iframe view this reference flips from
    // `null` to a value and the effect below re-runs.
    const frameView = selected ? editorEngine.frames.get(selected.frameId)?.view : null;
    // Undo/redo/edits change the element's classes in the canvas without
    // changing the selection object, so the panel re-reads on every history
    // step and whenever the page's DOM is re-processed (a code write lands a
    // moment later via reload, which rebuilds the layer map). Before this the
    // Classes list lagged one step behind (after Undo it still showed the
    // undone class).
    const layerNode = selected
        ? editorEngine.ast.mappings.getLayerNode(selected.frameId, selected.domId)
        : undefined;
    const lastReadKeyRef = useRef<string | null>(null);
    const historyTick = `${editorEngine.history.length}:${editorEngine.history.canRedo ? 1 : 0}`;

    useEffect(() => {
        let cancelled = false;
        if (!selected) {
            setActionElement(null);
            setIsLoading(false);
            return;
        }
        // If the frame view isn't connected yet, stay in a loading state — the
        // effect re-runs once `frameView` flips to a live view (it's in deps).
        if (!frameView) {
            setActionElement(null);
            setIsLoading(true);
            return;
        }
        // Only a new selection shows the loading state; a history re-read
        // updates the fields in place without dimming them.
        const isNewSelection = lastReadKeyRef.current !== `${selected.frameId}:${selected.domId}`;
        lastReadKeyRef.current = `${selected.frameId}:${selected.domId}`;
        if (isNewSelection) setIsLoading(true);
        const read = async () => {
            try {
                const next = await frameView.getActionElement(selected.domId);
                if (!cancelled) setActionElement(next);
            } catch {
                if (!cancelled) setActionElement(null);
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        };
        void read();
        // The canvas applies a history step a moment after the store records
        // it; read once more after it settles so the list shows the result.
        const settle = window.setTimeout(() => void read(), 350);
        return () => {
            cancelled = true;
            window.clearTimeout(settle);
        };
    }, [frameView, selected, historyTick, layerNode]);

    const className = useMemo(
        () => actionElement?.attributes.className ?? actionElement?.attributes.class ?? '',
        [actionElement],
    );
    const idValue = useMemo(() => actionElement?.attributes.id ?? '', [actionElement]);
    const classes = useMemo(() => className.split(/\s+/).filter(Boolean), [className]);
    const tagName = actionElement?.tagName ?? selected?.tagName ?? '';

    // setCount removed in v4 — section dot hidden per design brief.

    // Each `commit*` callback does an optimistic `setActionElement` AFTER an
    // await. If the user changes selection mid-await, `current` would be the
    // NEW element's state and the patch would graft the old value onto it.
    // Guard: capture the target identity (oid + domId) before the await and
    // skip the optimistic update if the selection no longer matches — the
    // effect reloads fresh data for the new selection anyway.
    const isStillSelected = useCallback(
        (oid: string, domId: string) => {
            const current = editorEngine.elements.selected[0];
            return current?.oid === oid && current?.domId === domId;
        },
        [editorEngine.elements],
    );

    const commitTagName = useCallback(
        async (value: string) => {
            if (!selected?.oid) {
                toast.error("Can't retag this element from here yet.");
                return;
            }
            const next = value.trim().toLowerCase();
            if (!/^[a-z][a-z0-9-]*$/.test(next)) {
                toast.error('Use a lowercase HTML tag name.');
                return;
            }
            const targetOid = selected.oid;
            const targetDomId = selected.domId;
            try {
                await editorEngine.code.updateElementMetadata({
                    oid: targetOid,
                    branchId: selected.branchId,
                    tagName: next,
                });
            } catch (error) {
                console.error('Failed to update tag name:', error);
                toast.error(t('component.failedToUpdateProperty'));
                return;
            }
            if (!isStillSelected(targetOid, targetDomId)) return;
            setActionElement((current) => (current ? { ...current, tagName: next } : current));
        },
        [editorEngine.code, selected?.branchId, selected?.domId, selected?.oid, isStillSelected, t],
    );

    const commitClassName = useCallback(
        async (next: string) => {
            if (!selected?.oid) {
                toast.error("Can't edit this element from here yet.");
                return;
            }
            const targetOid = selected.oid;
            const targetDomId = selected.domId;
            try {
                await editorEngine.code.updateElementMetadata({
                    oid: targetOid,
                    branchId: selected.branchId,
                    attributes: { className: next.trim() },
                    overrideClasses: true,
                });
            } catch (error) {
                console.error('Failed to update className:', error);
                toast.error(t('component.failedToUpdateProperty'));
                return;
            }
            if (!isStillSelected(targetOid, targetDomId)) return;
            setActionElement((current) =>
                current
                    ? {
                          ...current,
                          attributes: { ...current.attributes, className: next.trim() },
                      }
                    : current,
            );
        },
        [editorEngine.code, selected?.branchId, selected?.domId, selected?.oid, isStillSelected, t],
    );

    const commitId = useCallback(
        async (next: string) => {
            if (!selected?.oid) {
                toast.error("Can't edit this element from here yet.");
                return;
            }
            const targetOid = selected.oid;
            const targetDomId = selected.domId;
            try {
                await editorEngine.code.updateElementMetadata({
                    oid: targetOid,
                    branchId: selected.branchId,
                    attributes: { id: next.trim() },
                });
            } catch (error) {
                console.error('Failed to update element id:', error);
                toast.error(t('component.failedToUpdateProperty'));
                return;
            }
            if (!isStillSelected(targetOid, targetDomId)) return;
            setActionElement((current) =>
                current
                    ? {
                          ...current,
                          attributes: { ...current.attributes, id: next.trim() },
                      }
                    : current,
            );
        },
        [editorEngine.code, selected?.branchId, selected?.domId, selected?.oid, isStillSelected, t],
    );

    if (!selected) return null;

    // While the async `getActionElement` read is in flight, non-chip groups
    // are rendered inert via pointer-events-none + opacity reduction.
    // ChipInput supports `readOnly` directly.
    const fieldLoadingClass = isLoading ? 'pointer-events-none opacity-50 select-none' : undefined;

    return (
        <Section id="element" title={t('section.element')}>
            <div className="flex flex-col gap-3 px-3 pb-3">
                {/* 1. Tag + ID — 2-col grid */}
                <div className={cn('grid grid-cols-2 gap-2', fieldLoadingClass)}>
                    <GroupShell label={t('element.tag')}>
                        <SelectField
                            value={tagName}
                            options={TAG_OPTIONS}
                            onCommit={(v) => void commitTagName(v)}
                        />
                    </GroupShell>
                    <GroupShell label={t('element.id')}>
                        <LabeledTextInput
                            glyph="#"
                            mono
                            value={idValue}
                            placeholder="hero-section"
                            aria-label={t('element.elementIdAriaLabel')}
                            onCommit={(v) => void commitId(v)}
                        />
                    </GroupShell>
                </div>

                {/* 2. Classes — chip input with raw-edit popover */}
                <GroupShell
                    label={t('element.classes')}
                    actions={
                        <Popover open={rawEditOpen} onOpenChange={setRawEditOpen}>
                            <PopoverTrigger asChild>
                                <IconButtonSm
                                    label={t('element.editRawClassName')}
                                    pressed={rawEditOpen}
                                    onClick={() => {
                                        setRawDraft(className);
                                        setRawEditOpen(true);
                                    }}
                                >
                                    <IconPencil size={12} />
                                </IconButtonSm>
                            </PopoverTrigger>
                            <PopoverContent
                                align="end"
                                side="bottom"
                                sideOffset={4}
                                className="w-[240px] rounded-md p-2"
                                onOpenAutoFocus={(e) => e.preventDefault()}
                            >
                                <textarea
                                    value={rawDraft}
                                    onChange={(e) => setRawDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            void commitClassName(rawDraft);
                                            setRawEditOpen(false);
                                        } else if (e.key === 'Escape') {
                                            e.preventDefault();
                                            setRawEditOpen(false);
                                        }
                                    }}
                                    onBlur={() => {
                                        void commitClassName(rawDraft);
                                        setRawEditOpen(false);
                                    }}
                                    rows={4}
                                    spellCheck={false}
                                    className="text-foreground-primary placeholder:text-muted-foreground bg-background-secondary hover:bg-background-tertiary focus-visible:border-foreground-brand w-full resize-none rounded-[10px] border border-transparent p-2 font-mono text-[11.5px] transition-colors outline-none"
                                    placeholder={t('element.rawClassPlaceholder')}
                                    aria-label={t('element.rawClassAriaLabel')}
                                />
                            </PopoverContent>
                        </Popover>
                    }
                >
                    <ChipInput
                        chips={classes}
                        onChange={(next) => void commitClassName(next.join(' '))}
                        ariaLabel={t('element.addAClass')}
                        readOnly={isLoading}
                    />
                </GroupShell>
            </div>
        </Section>
    );
});
