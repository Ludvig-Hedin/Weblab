'use client';

import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import { EDITOR_SCOPE } from '@/lib/editor-scope';
import {
    GroupShell,
    IconButtonSm,
    IconFlipH,
    IconFlipV,
    IconNumberInput,
    IconRotate,
    LabeledSelectInput,
    PairRow,
    PinPad,
} from '../controls';
import { useStyleBatchSetter, useStyleSetter } from '../hooks/use-style-setter';
import { useStyleValue } from '../hooks/use-style-value';
import { readFlip, toggleFlip } from '../hooks/transform-values';
import { Section } from './section';

// POSITION_OPTIONS defined inside PositionSection to use translations

/**
 * Position section — variant C (super-tight, Figma-approved).
 *
 * When `position === static`: only the Type select is shown.
 * Otherwise: PinPad + Type/Z-index pair + Rotate/Flip pair.
 *
 * Transform flip implementation is intentionally simple: reads the
 * current `transform` value and checks for `scaleX(-1)` / `scaleY(-1)`.
 * Composing with other transforms (rotate, translate) is a v4.1 follow-up.
 */
export const PositionSection = observer(function PositionSection() {
    const t = useTranslations('editor.stylePanel');

    const POSITION_OPTIONS = [
        { value: 'static', label: t('position.static') },
        { value: 'relative', label: t('position.relative') },
        { value: 'absolute', label: t('position.absolute') },
        { value: 'fixed', label: t('position.fixed') },
        { value: 'sticky', label: t('position.sticky') },
    ] as const;

    const position = useStyleValue('position');
    const top = useStyleValue('top');
    const right = useStyleValue('right');
    const bottom = useStyleValue('bottom');
    const left = useStyleValue('left');
    const zIndex = useStyleValue('z-index');
    const rotate = useStyleValue('rotate');
    const transform = useStyleValue('transform');

    const positionSetter = useStyleSetter('position');
    const rotateSetter = useStyleSetter('rotate');
    const transformSetter = useStyleSetter('transform');
    const { setMultiple } = useStyleBatchSetter();

    const positionValue = position.value || 'static';
    const isStatic = positionValue === 'static';

    // ── Pin-pad handlers ─────────────────────────────────────────────────

    const handleTogglePin = (side: 'top' | 'right' | 'bottom' | 'left') => {
        const current = {
            top: top.value,
            right: right.value,
            bottom: bottom.value,
            left: left.value,
        }[side];

        const isUnset = current === '' || current === 'auto';
        setMultiple([{ property: side, value: isUnset ? '0' : 'auto' }]);
    };

    const handleCommitSide = (side: 'top' | 'right' | 'bottom' | 'left', value: string) => {
        setMultiple([{ property: side, value: value.trim() === '' ? 'auto' : value }]);
    };

    // ── Flip helpers ─────────────────────────────────────────────────────

    // The browser reports `none` or a matrix, never the authored
    // `scaleX(-1)`, so flip state is read from the matrix and a toggle
    // mirrors it (see hooks/transform-values.ts).
    const flip = readFlip(transform.value);
    const isFlippedH = flip.horizontal;
    const isFlippedV = flip.vertical;

    const handleFlip = (axis: 'horizontal' | 'vertical') => {
        const next = toggleFlip(transform.value, axis);
        if (next !== null) transformSetter.set(next);
    };
    const handleFlipH = () => handleFlip('horizontal');
    const handleFlipV = () => handleFlip('vertical');

    // ── Rotate helper ────────────────────────────────────────────────────

    const handleRotateCommit = (value: string) => {
        rotateSetter.set(value);
    };

    // ── Render ───────────────────────────────────────────────────────────

    return (
        <Section id="position" title={t('section.position')}>
            <div className="flex flex-col gap-3 px-3 pt-1 pb-3">
                {isStatic ? (
                    <>
                        <GroupShell>
                            <LabeledSelectInput
                                label={t('position.type')}
                                value={positionValue}
                                options={POSITION_OPTIONS}
                                onCommit={positionSetter.set}
                            />
                        </GroupShell>
                        <p className="text-foreground-tertiary text-mini px-0.5">
                            {t('position.staticHint')}
                        </p>
                    </>
                ) : (
                    <>
                        {/* Pin-pad offsets */}
                        <GroupShell
                            label={t('position.offsets')} marks={['top', 'right', 'bottom', 'left']}
                            onReset={() =>
                                setMultiple([
                                    { property: 'top', value: '' },
                                    { property: 'right', value: '' },
                                    { property: 'bottom', value: '' },
                                    { property: 'left', value: '' },
                                ])
                            }
                        >
                            <PinPad
                                sides={{
                                    top: top.value,
                                    right: right.value,
                                    bottom: bottom.value,
                                    left: left.value,
                                }}
                                onTogglePin={handleTogglePin}
                                onCommitSide={handleCommitSide}
                                onClearAll={() =>
                                    setMultiple([
                                        { property: 'top', value: '' },
                                        { property: 'right', value: '' },
                                        { property: 'bottom', value: '' },
                                        { property: 'left', value: '' },
                                    ])
                                }
                            />
                        </GroupShell>

                        {/* Type · Z-index */}
                        <PairRow>
                            <GroupShell>
                                <LabeledSelectInput
                                    label={t('position.type')}
                                    value={positionValue}
                                    options={POSITION_OPTIONS}
                                    onCommit={positionSetter.set}
                                />
                            </GroupShell>
                            <GroupShell>
                                <IconNumberInput
                                    glyph={null}
                                    value={zIndex.value}
                                    onCommit={(v) =>
                                        setMultiple([{ property: 'z-index', value: v }])
                                    }
                                    units={[]}
                                    keywords={['auto']}
                                    defaultUnit=""
                                    allowKeywords
                                    placeholder="Z"
                                    aria-label={t('position.zIndex')}
                                />
                            </GroupShell>
                        </PairRow>

                        {/* Rotate · Flip */}
                        {EDITOR_SCOPE.advancedCss && (
                        <PairRow>
                            <GroupShell>
                                <IconNumberInput
                                    glyph={<IconRotate />}
                                    value={rotate.value}
                                    onCommit={handleRotateCommit}
                                    units={['deg', 'rad', 'turn']}
                                    defaultUnit="deg"
                                    allowKeywords={false}
                                    placeholder="0"
                                    aria-label={t('position.rotation')}
                                />
                            </GroupShell>
                            <div className="flex items-end gap-1">
                                <IconButtonSm
                                    label={t('position.flipHorizontal')}
                                    pressed={isFlippedH}
                                    onClick={handleFlipH}
                                >
                                    <IconFlipH />
                                </IconButtonSm>
                                <IconButtonSm
                                    label={t('position.flipVertical')}
                                    pressed={isFlippedV}
                                    onClick={handleFlipV}
                                >
                                    <IconFlipV />
                                </IconButtonSm>
                            </div>
                        </PairRow>
                        )}
                    </>
                )}
            </div>
        </Section>
    );
});
