'use client';

import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import { EDITOR_SCOPE } from '@/lib/editor-scope';
import {
    AlignPad,
    FlowSegment,
    GroupShell,
    IconBlock,
    IconFlexCol,
    IconFlexRow,
    IconGap,
    IconGrid,
    IconGridColumns,
    IconGridRows,
    IconMarginH,
    IconMarginV,
    IconNumberInput,
    IconPadH,
    IconPadV,
    IconPerSide,
    IconPerSideDashed,
    IconTrackSize,
    IconTrackSizeV,
    LabeledTextInput,
    PerSidePopover,
} from '../controls';
import type { TrackKind } from '../hooks/grid-values';
import {
    formatTracks,
    parseTracks,
    trackProperty,
    trackValueFromClass,
} from '../hooks/grid-values';
import { useEffectiveClassValue } from '../hooks/use-source-scope';
import { useStyleBatchSetter, useStyleSetter } from '../hooks/use-style-setter';
import { useStyleValue } from '../hooks/use-style-value';
import { Section } from './section';

/** Segmented flow options: Block / Flex col / Flex row / Grid — moved inside component to use translations */
// FLOW_OPTIONS defined inside LayoutSection below

/**
 * Derive the FlowSegment active value from the current display + flex-direction.
 * Returns one of: 'block' | 'flex-col' | 'flex-row' | 'grid' | ''.
 */
function resolveFlowValue(display: string, direction: string): string {
    const d = display === 'inline-flex' ? 'flex' : display === 'inline-grid' ? 'grid' : display;
    if (d === 'flex') {
        const isCol = direction === 'column' || direction === 'column-reverse';
        return isCol ? 'flex-col' : 'flex-row';
    }
    if (d === 'grid') return 'grid';
    if (d === 'block' || d === 'inline-block' || d === 'inline') return 'block';
    return '';
}

const PAD_UNITS = ['px', 'rem', 'em', '%'] as const;
const NO_UNITS: readonly string[] = [];

const readColumnsClass = (utility: string) => trackValueFromClass(utility, 'columns');
const readRowsClass = (utility: string) => trackValueFromClass(utility, 'rows');
const PADDING_PROPS = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'] as const;
const MARGIN_PROPS = ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'] as const;
const FLOW_PROPS = ['display', 'flex-direction'] as const;
const GAP_PROPS = ['gap', 'row-gap', 'column-gap'] as const;
const ALIGN_PROPS = ['justify-content', 'align-items'] as const;

/**
 * Columns or Rows of a grid: a count and the size of each track, Studio's
 * Layout Grid vocabulary (`repeat(3, 1fr)`). A hand-written track list that is
 * not a plain `repeat()` is shown and edited as text instead of being rewritten.
 */
const GridTrackRow = observer(function GridTrackRow({ kind }: { kind: TrackKind }) {
    const t = useTranslations('editor.stylePanel');
    const property = trackProperty(kind);
    const computed = useStyleValue(property);
    const setter = useStyleSetter(property);
    const authored = useEffectiveClassValue(kind === 'rows' ? readRowsClass : readColumnsClass);
    // What the field shows, in order:
    // 1. a value just edited (the panel's optimistic copy, until the saved
    //    class is read back), so the field never snaps back for a moment;
    // 2. the saved class for this breakpoint (the browser only reports
    //    resolved pixels for a laid-out grid, which would turn 1fr into 320px);
    // 3. nothing set: empty, reading "Auto", rather than counting the
    //    browser's automatic tracks as if the designer had set them.
    const justEdited = computed.isSet ? parseTracks(computed.value) : null;
    const spec = justEdited && justEdited.count > 0
        ? justEdited
        : authored !== null
          ? parseTracks(authored)
          : { count: 0, size: '1fr' };
    const label = kind === 'rows' ? t('layout.rows') : t('layout.columns');
    const glyph = kind === 'rows' ? <IconGridRows /> : <IconGridColumns />;

    return (
        <GroupShell label={label} marks={[property]} onReset={() => setter.set('')}>
            {spec ? (
                <div className="grid grid-cols-2 gap-1.5">
                    <IconNumberInput
                        glyph={glyph}
                        value={spec.count > 0 ? String(spec.count) : ''}
                        placeholder={t('layout.auto')}
                        onCommit={(raw) => {
                            const n = Number.parseInt(raw, 10);
                            setter.set(formatTracks({ ...spec, count: Number.isNaN(n) ? 0 : Math.max(0, n) }));
                        }}
                        units={NO_UNITS}
                        defaultUnit=""
                        allowKeywords={false}
                        hidePill
                        aria-label={kind === 'rows' ? t('layout.numberOfRows') : t('layout.numberOfColumns')}
                    />
                    <LabeledTextInput
                        glyph={kind === 'rows' ? <IconTrackSizeV /> : <IconTrackSize />}
                        value={spec.size}
                        onCommit={(raw) =>
                            setter.set(formatTracks({ count: Math.max(1, spec.count), size: raw.trim() || '1fr' }))
                        }
                        placeholder="1fr"
                        aria-label={kind === 'rows' ? t('layout.rowSize') : t('layout.columnSize')}
                    />
                </div>
            ) : (
                <LabeledTextInput
                    glyph={glyph}
                    value={authored ?? ''}
                    onCommit={(raw) => setter.set(raw.trim())}
                    mono
                    aria-label={kind === 'rows' ? t('layout.customRows') : t('layout.customColumns')}
                />
            )}
        </GroupShell>
    );
});

/**
 * Layout — v4 rewrite.
 *
 * Rows (top to bottom):
 *   1. Flow segmented (always visible): Block / Flex col / Flex row / Grid
 *   2. Alignment + Gap (visible only when display===flex / inline-flex)
 *   3. Padding group (H+V inputs + per-side popover)
 *   4. Margin group (H+V inputs + per-side popover)
 */
export const LayoutSection = observer(function LayoutSection() {
    const t = useTranslations('editor.stylePanel');

    const FLOW_OPTIONS = [
        { value: 'block', label: t('layout.block'), icon: <IconBlock /> },
        { value: 'flex-col', label: t('layout.flexColumn'), icon: <IconFlexCol /> },
        { value: 'flex-row', label: t('layout.flexRow'), icon: <IconFlexRow /> },
        ...(EDITOR_SCOPE.gridLayout
            ? [{ value: 'grid', label: t('layout.grid'), icon: <IconGrid /> }]
            : []),
    ] as const;

    // ── Read current values ───────────────────────────────────────────────
    const display = useStyleValue('display');
    const direction = useStyleValue('flex-direction');
    const justifyContent = useStyleValue('justify-content');
    const alignItems = useStyleValue('align-items');
    const gap = useStyleValue('gap');

    const padTop = useStyleValue('padding-top');
    const padRight = useStyleValue('padding-right');
    const padBottom = useStyleValue('padding-bottom');
    const padLeft = useStyleValue('padding-left');

    const marginTop = useStyleValue('margin-top');
    const marginRight = useStyleValue('margin-right');
    const marginBottom = useStyleValue('margin-bottom');
    const marginLeft = useStyleValue('margin-left');

    // ── Setters ───────────────────────────────────────────────────────────
    const gapSetter = useStyleSetter('gap');
    const { setMultiple } = useStyleBatchSetter();

    // ── Derived state ─────────────────────────────────────────────────────
    const flowValue = resolveFlowValue(display.value, direction.value);
    const isFlex = display.value === 'flex' || display.value === 'inline-flex';
    const isGrid = display.value === 'grid' || display.value === 'inline-grid';

    // setCount removed in v4 — section dot hidden per design brief.

    // ── Flow commit ───────────────────────────────────────────────────────
    function commitFlow(value: string) {
        if (value === 'block') {
            // Clear flex/grid-only properties so switching away from a flex
            // container doesn't leave orphan classes (flex-row/-col, justify-*,
            // items-*, gap-*) on a block element. Empty value ⇒ the parser
            // strips the class (same idiom as position.tsx / size.tsx).
            setMultiple([
                { property: 'display', value: 'block' },
                { property: 'flex-direction', value: '' },
                { property: 'justify-content', value: '' },
                { property: 'align-items', value: '' },
                { property: 'gap', value: '' },
            ]);
        } else if (value === 'flex-col') {
            setMultiple([
                { property: 'display', value: 'flex' },
                { property: 'flex-direction', value: 'column' },
            ]);
        } else if (value === 'flex-row') {
            setMultiple([
                { property: 'display', value: 'flex' },
                { property: 'flex-direction', value: 'row' },
            ]);
        } else if (value === 'grid') {
            // justify-content / align-items / gap stay valid on a grid
            // container; only flex-direction is flex-only and would orphan.
            setMultiple([
                { property: 'display', value: 'grid' },
                { property: 'flex-direction', value: '' },
            ]);
        }
    }

    // ── Align + Gap commits ───────────────────────────────────────────────
    function commitAlign(justify: string, align: string) {
        setMultiple([
            { property: 'justify-content', value: justify },
            { property: 'align-items', value: align },
        ]);
    }

    // ── Padding commits ───────────────────────────────────────────────────
    function commitPadH(value: string) {
        setMultiple([
            { property: 'padding-left', value },
            { property: 'padding-right', value },
        ]);
    }
    function commitPadV(value: string) {
        setMultiple([
            { property: 'padding-top', value },
            { property: 'padding-bottom', value },
        ]);
    }
    function commitPadSide(side: 'top' | 'right' | 'bottom' | 'left', value: string) {
        setMultiple([{ property: `padding-${side}`, value }]);
    }

    // ── Margin commits ────────────────────────────────────────────────────
    function commitMarginH(value: string) {
        setMultiple([
            { property: 'margin-left', value },
            { property: 'margin-right', value },
        ]);
    }
    function commitMarginV(value: string) {
        setMultiple([
            { property: 'margin-top', value },
            { property: 'margin-bottom', value },
        ]);
    }
    function commitMarginSide(side: 'top' | 'right' | 'bottom' | 'left', value: string) {
        setMultiple([{ property: `margin-${side}`, value }]);
    }

    // ── Padding / margin display values ──────────────────────────────────
    // Always read left (for H) and top (for V). The per-side popover exposes
    // individual overrides; the H/V fields show the "representative" side.
    const padHValue = padLeft.value;
    const padVValue = padTop.value;
    const marginHValue = marginLeft.value;
    const marginVValue = marginTop.value;

    return (
        <Section id="layout" title={t('section.layout')}>
            <div className="flex flex-col gap-3 px-3 pb-3">
                {/* 1. Flow */}
                <GroupShell label={t('layout.flow')} marks={FLOW_PROPS}>
                    <FlowSegment
                        value={flowValue}
                        options={FLOW_OPTIONS}
                        onCommit={commitFlow}
                        ariaLabel={t('layout.displayFlow')}
                    />
                </GroupShell>

                {/* 2. Alignment + Gap (flex only) */}
                {isFlex && (
                    <div
                        className="grid items-end gap-2"
                        style={{ gridTemplateColumns: '130px 1fr' }}
                    >
                        <GroupShell label={t('layout.alignment')} marks={ALIGN_PROPS}>
                            <AlignPad
                                justify={justifyContent.value}
                                align={alignItems.value}
                                onCommit={commitAlign}
                            />
                        </GroupShell>
                        <GroupShell label={t('layout.gap')} marks={GAP_PROPS}>
                            <IconNumberInput
                                glyph={<IconGap />}
                                value={gap.value}
                                onCommit={(v) => gapSetter.set(v)}
                                units={PAD_UNITS}
                                defaultUnit="px"
                                aria-label={t('layout.gap')}
                                mixed={gap.mixed}
                            />
                        </GroupShell>
                    </div>
                )}

                {/* 2b. Grid: columns, rows, gap */}
                {isGrid && (
                    <>
                        <GridTrackRow kind="columns" />
                        <GridTrackRow kind="rows" />
                        <GroupShell label={t('layout.gap')} marks={GAP_PROPS}>
                            <IconNumberInput
                                glyph={<IconGap />}
                                value={gap.value === 'normal' ? '' : gap.value}
                                placeholder="0"
                                onCommit={(v) => gapSetter.set(v)}
                                units={PAD_UNITS}
                                defaultUnit="px"
                                aria-label={t('layout.gap')}
                                mixed={gap.mixed}
                            />
                        </GroupShell>
                    </>
                )}

                {/* 3. Padding */}
                <GroupShell
                    label={t('layout.padding')}
                    marks={PADDING_PROPS}
                    onReset={() =>
                        setMultiple([
                            { property: 'padding-top', value: '' },
                            { property: 'padding-right', value: '' },
                            { property: 'padding-bottom', value: '' },
                            { property: 'padding-left', value: '' },
                        ])
                    }
                    actions={
                        <PerSidePopover
                            triggerIcon={<IconPerSide />}
                            triggerLabel={t('layout.perSidePadding')}
                            values={{
                                top: padTop.value,
                                right: padRight.value,
                                bottom: padBottom.value,
                                left: padLeft.value,
                            }}
                            onCommit={commitPadSide}
                            units={PAD_UNITS}
                        />
                    }
                >
                    <div className="grid grid-cols-2 gap-1.5">
                        <IconNumberInput
                            glyph={<IconPadH />}
                            value={padHValue}
                            onCommit={commitPadH}
                            units={PAD_UNITS}
                            defaultUnit="px"
                            aria-label={t('layout.horizontalPadding')}
                            mixed={padLeft.mixed}
                        />
                        <IconNumberInput
                            glyph={<IconPadV />}
                            value={padVValue}
                            onCommit={commitPadV}
                            units={PAD_UNITS}
                            defaultUnit="px"
                            aria-label={t('layout.verticalPadding')}
                            mixed={padTop.mixed}
                        />
                    </div>
                </GroupShell>

                {/* 4. Margin */}
                <GroupShell
                    label={t('layout.margin')}
                    marks={MARGIN_PROPS}
                    onReset={() =>
                        setMultiple([
                            { property: 'margin-top', value: '' },
                            { property: 'margin-right', value: '' },
                            { property: 'margin-bottom', value: '' },
                            { property: 'margin-left', value: '' },
                        ])
                    }
                    actions={
                        <PerSidePopover
                            triggerIcon={<IconPerSideDashed />}
                            triggerLabel={t('layout.perSideMargin')}
                            values={{
                                top: marginTop.value,
                                right: marginRight.value,
                                bottom: marginBottom.value,
                                left: marginLeft.value,
                            }}
                            onCommit={commitMarginSide}
                            units={PAD_UNITS}
                            keywords={['auto']}
                        />
                    }
                >
                    <div className="grid grid-cols-2 gap-1.5">
                        <IconNumberInput
                            glyph={<IconMarginH />}
                            value={marginHValue}
                            onCommit={commitMarginH}
                            units={PAD_UNITS}
                            keywords={['auto']}
                            defaultUnit="px"
                            aria-label={t('layout.horizontalMargin')}
                            mixed={marginLeft.mixed}
                        />
                        <IconNumberInput
                            glyph={<IconMarginV />}
                            value={marginVValue}
                            onCommit={commitMarginV}
                            units={PAD_UNITS}
                            keywords={['auto']}
                            defaultUnit="px"
                            aria-label={t('layout.verticalMargin')}
                            mixed={marginTop.mixed}
                        />
                    </div>
                </GroupShell>
            </div>
        </Section>
    );
});
