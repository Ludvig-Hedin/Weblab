'use client';

import { useTranslations } from 'next-intl';

import { Icons } from '@weblab/ui/icons';

import type { Gradient, GradientKind } from '../hooks/gradient-values';
import {
    addStop,
    angleOf,
    barCss,
    defaultGradient,
    formatGradient,
    parseGradient,
    removeStop,
    sortedStops,
    splitTopCommas,
    updateStop,
    withAngle,
    withExplicitPositions,
    withKind,
} from '../hooks/gradient-values';
import { ColorRow } from './color-row';
import { GroupShell } from './group-shell';
import { IconRotate } from './glyphs';
import { IconButtonSm } from './icon-button-sm';
import { IconNumberInput } from './icon-number-input';
import { LabeledSelectInput, LabeledTextInput } from './labeled-inputs';

const ANGLE_UNITS = ['deg'] as const;
const PERCENT_UNITS = ['%'] as const;

export interface GradientEditorProps {
    /** The element's `background-image` (computed or authored). */
    value: string;
    /** The element's background colour, used as the first stop of a new gradient. */
    seedColor?: string;
    onCommit: (css: string) => void;
}

/**
 * The editable gradient for a `background-image`, or null when it is a
 * layered background or a gradient this editor cannot model (kept as text).
 */
export function readGradient(value: string): Gradient | null {
    const trimmed = value.trim();
    if (!trimmed || trimmed === 'none') return null;
    // Layered backgrounds (`a, b`) are kept as text.
    if (splitTopCommas(trimmed).length !== 1) return null;
    const parsed = parseGradient(trimmed);
    if (!parsed) return null;
    const explicit = withExplicitPositions(parsed);
    return { ...explicit, stops: sortedStops(explicit) };
}

/**
 * Gradient background editor: a preview bar, type (linear / radial), angle,
 * and one row per colour stop (colour, position, remove), plus Add stop.
 * Every change commits the whole gradient, which the source writer saves as
 * one `bg-[…]` class.
 */
export function GradientEditor({ value, seedColor, onCommit }: GradientEditorProps) {
    const t = useTranslations('editor.stylePanel.background');
    const trimmed = value.trim();
    const parsed = readGradient(trimmed);
    // A gradient the editor cannot model (layers, conic shapes it would lose)
    // stays editable as text instead of being replaced.
    if (!parsed && trimmed && trimmed !== 'none') {
        return (
            <GroupShell label={t('gradient')} marks={['background-image']}>
                <LabeledTextInput
                    value={trimmed}
                    onCommit={(next) => onCommit(next.trim())}
                    mono
                    aria-label={t('gradientCss')}
                />
            </GroupShell>
        );
    }
    const gradient = parsed ?? defaultGradient(seedColor);
    const commit = (next: Gradient) => onCommit(formatGradient(next));
    const angle = angleOf(gradient);
    const kindOptions = [
        { value: 'linear', label: t('linear') },
        { value: 'radial', label: t('radial') },
        ...(gradient.kind === 'conic' ? [{ value: 'conic', label: t('conic') }] : []),
    ] as const;

    return (
        <>
            <GroupShell label={t('gradient')} marks={['background-image']}>
                <div
                    aria-hidden
                    data-testid="gradient-preview"
                    className="border-foreground/10 h-[28px] w-full rounded-[10px] border"
                    style={{
                        backgroundImage: barCss(gradient),
                        // Paint under the 1px border too and never tile, or a
                        // sliver of the far end shows at the rounded edge.
                        backgroundOrigin: 'border-box',
                        backgroundRepeat: 'no-repeat',
                    }}
                />
                <div className="grid grid-cols-2 gap-1.5">
                    <LabeledSelectInput
                        label={t('gradientType')}
                        options={kindOptions}
                        value={gradient.kind}
                        onCommit={(kind) => commit(withKind(gradient, kind as GradientKind))}
                    />
                    {angle !== null ? (
                        <IconNumberInput
                            glyph={<IconRotate />}
                            value={`${Math.round(angle * 100) / 100}deg`}
                            onCommit={(raw) => {
                                const n = Number.parseFloat(raw);
                                if (!Number.isNaN(n)) commit(withAngle(gradient, n));
                            }}
                            units={ANGLE_UNITS}
                            defaultUnit="deg"
                            allowKeywords={false}
                            aria-label={t('angle')}
                        />
                    ) : (
                        <div />
                    )}
                </div>
            </GroupShell>
            <GroupShell
                label={t('stops')}
                actions={
                    <IconButtonSm label={t('addStop')} onClick={() => commit(addStop(gradient))}>
                        <Icons.Plus className="h-3 w-3" />
                    </IconButtonSm>
                }
            >
                <div className="flex flex-col gap-1.5">
                    {gradient.stops.map((stop, index) => (
                        <div
                            // Stops have no identity beyond their order on the ramp.
                            key={index}
                            className="grid items-center gap-1.5"
                            style={{ gridTemplateColumns: 'minmax(0, 1fr) 76px 22px' }}
                        >
                            <ColorRow
                                value={stop.color}
                                onCommit={(color) => commit(updateStop(gradient, index, { color }))}
                            />
                            <IconNumberInput
                                value={stop.position}
                                onCommit={(raw) => {
                                    const n = Number.parseFloat(raw);
                                    if (Number.isNaN(n)) return;
                                    const clamped = Math.min(100, Math.max(0, n));
                                    commit(updateStop(gradient, index, { position: `${clamped}%`, positionEnd: undefined }));
                                }}
                                units={PERCENT_UNITS}
                                defaultUnit="%"
                                allowKeywords={false}
                                aria-label={t('stopPosition', { index: String(index + 1) })}
                            />
                            <IconButtonSm
                                label={t('removeStop', { index: String(index + 1) })}
                                disabled={gradient.stops.length <= 2}
                                className="disabled:pointer-events-none disabled:opacity-30"
                                onClick={() => commit(removeStop(gradient, index))}
                            >
                                <Icons.Minus className="h-3 w-3" />
                            </IconButtonSm>
                        </div>
                    ))}
                </div>
            </GroupShell>
        </>
    );
}
