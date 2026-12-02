'use client';

import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import { Accordion } from '@weblab/ui/accordion';
import { ScrollArea } from '@weblab/ui/scroll-area';

import { useEditorEngine } from '@/components/store/editor';
import { transKeys } from '@/i18n/keys';
import { EDITOR_SCOPE } from '@/lib/editor-scope';
import { PropertySearch } from './controls';
import { useResetHotkey } from './hooks/use-reset-hotkey';
import { SourceScopeProvider } from './hooks/use-source-scope';
import { useSectionState } from './hooks/use-section-state';
import { AdvancedSection } from './sections/advanced';
import { BackgroundSection } from './sections/background';
import { BorderSection } from './sections/border';
import { ComponentInstanceSection } from './sections/component-instance';
import { ComponentMasterSection } from './sections/component-master';
import { ComponentClassSection } from './sections/component-class';
import { CursorSection } from './sections/cursor';
import { EffectsSection } from './sections/effects';
import { ElementSection } from './sections/element';
import { GridChildSection } from './sections/grid-child';
import { FrameSettingsPanel } from './sections/frame-settings';
import { LayoutSection } from './sections/layout';
import { PositionSection } from './sections/position';
import { SizeSection } from './sections/size';
import { StylesSection } from './sections/styles';
import { TextSection } from './sections/text';
import { TransformsSection } from './sections/transforms';
import { TransitionsSection } from './sections/transitions';

const DEFAULT_OPEN_SECTIONS = [
    'component-class',
    'component',
    'element',
    'position',
    'layout',
    'grid-child',
    'size',
    'text',
    'background',
    'border',
] as const;

const StyleTabV4Empty = () => {
    const t = useTranslations();
    return (
        <div className="flex h-full items-center justify-center px-6 text-center">
            <div className="space-y-2">
                <p className="text-foreground-primary text-small font-medium">
                    {t(transKeys.editor.panels.edit.tabs.styles.emptyState)}
                </p>
                <p className="text-foreground-tertiary text-mini">
                    {t(transKeys.editor.panels.edit.tabs.styles.emptyStateHint)}
                </p>
            </div>
        </div>
    );
};

/**
 * StyleTabV4 — designer-first, Figma/Cursor-inspired redesign of the
 * Style tab. Behind `NEXT_PUBLIC_STYLE_PANEL_V4` (defaults off). Reuses
 * v2/v3's StyleManager pipeline (read via `useStyleValue`, write via
 * `useStyleSetter`) so undo/redo, AST sync, write-target preferences,
 * and the in-canvas reflection keep working unchanged.
 *
 * Section order (top → bottom):
 *   Element → Position → Layout → Size → Text → Background → Border →
 *   Effects → Transitions → Transforms → Cursor → Styles → Advanced
 *
 * The v3 "Overlays" section is split into:
 *   - Background  (bg color + image + size + position + repeat)
 *   - Border      (stroke + radius + per-side / per-corner detail)
 */
export const StyleTabV4 = observer(function StyleTabV4() {
    const editorEngine = useEditorEngine();
    const selected = editorEngine.elements.selected[0];
    const selectedFrame = editorEngine.frames.selected[0];
    const { open, setOpen } = useSectionState(DEFAULT_OPEN_SECTIONS);
    useResetHotkey();

    // Frame selected (no element) → show the frame-level settings view that
    // hosts Layout guide controls. Mirrors Figma: selecting a frame swaps the
    // right panel from element-style to frame-style without unmounting the
    // whole tab.
    if (!selected && selectedFrame && EDITOR_SCOPE.layoutGuides) {
        return <FrameSettingsPanel frame={selectedFrame.frame} />;
    }

    if (!selected) return <StyleTabV4Empty />;

    return (
        // `w-full min-w-0` is load-bearing: this is a flex item inside the
        // RightPanel's Tabs column, and a flex item's default `min-width: auto`
        // refuses to shrink below its content — so any wide control would push
        // the whole column past the panel's right edge. `min-w-0` lets it
        // shrink to the container; `overflow-x-hidden` is the hard backstop so
        // the panel can NEVER scroll or clip horizontally at any resize width.
        <SourceScopeProvider>
        <div className="flex h-full w-full min-w-0 flex-col overflow-x-hidden">
            {/* Static header strip: the property search stays pinned above the
                scrolling accordion so it never scrolls out of reach. */}
            <div className="border-border/30 w-full min-w-0 border-b px-3 py-2">
                <PropertySearch
                    onNavigate={(sectionId) =>
                        setOpen((prev) => (prev.includes(sectionId) ? prev : [...prev, sectionId]))
                    }
                />
            </div>
            {/* Radix lays the viewport's content out as a table, so one wide row
                would stretch the whole panel past its right margin. Keep it a
                block so rows take the panel's width. */}
            <ScrollArea className="min-h-0 w-full min-w-0 flex-1 overflow-x-hidden [&>[data-radix-scroll-area-viewport]>div]:!block">
                <Accordion
                    type="multiple"
                    value={open}
                    onValueChange={setOpen}
                    className="w-full max-w-full min-w-0 px-0 pb-6"
                >
                    {EDITOR_SCOPE.components && <ComponentInstanceSection />}
                    {EDITOR_SCOPE.components && <ComponentMasterSection />}
                    <ComponentClassSection />
                    <ElementSection />
                    <PositionSection />
                    <LayoutSection />
                    {EDITOR_SCOPE.gridLayout && <GridChildSection />}
                    <SizeSection />
                    <TextSection />
                    <BackgroundSection />
                    <BorderSection />
                    {EDITOR_SCOPE.advancedCss && <EffectsSection />}
                    {EDITOR_SCOPE.advancedCss && <TransitionsSection />}
                    {EDITOR_SCOPE.advancedCss && <TransformsSection />}
                    {EDITOR_SCOPE.advancedCss && <CursorSection />}
                    <StylesSection />
                    {EDITOR_SCOPE.advancedCss && <AdvancedSection />}
                </Accordion>
            </ScrollArea>
        </div>
        </SourceScopeProvider>
    );
});
