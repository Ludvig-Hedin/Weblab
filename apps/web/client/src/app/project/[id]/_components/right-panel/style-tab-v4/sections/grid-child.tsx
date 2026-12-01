'use client';

import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import { GroupShell, IconGridStart, IconNumberInput, IconSpanH, IconSpanV } from '../controls';
import { formatPlacement, readPlacement } from '../hooks/grid-values';
import { useStyleSetter } from '../hooks/use-style-setter';
import { useSourceScope } from '../hooks/use-source-scope';
import { useStyleValue } from '../hooks/use-style-value';
import { Section } from './section';

const NO_UNITS: readonly string[] = [];

/** One axis (column or row): start line and span, Studio's Grid child lane. */
const PlacementRow = observer(function PlacementRow({ axis }: { axis: 'column' | 'row' }) {
    const t = useTranslations('editor.stylePanel.gridChild');
    const property = axis === 'column' ? 'grid-column' : 'grid-row';
    const start = useStyleValue(`${property}-start`);
    const end = useStyleValue(`${property}-end`);
    const setter = useStyleSetter(property);
    const placement = readPlacement(start.value, end.value);
    const label = axis === 'column' ? t('column') : t('row');

    const commitStart = (raw: string) => {
        const value = raw.trim();
        const line = value === '' || value === 'auto' ? 'auto' : String(Math.max(1, Math.round(Number(value))));
        if (line !== 'auto' && Number.isNaN(Number(line))) return;
        setter.set(formatPlacement(line, placement.span));
    };
    const commitSpan = (raw: string) => {
        const n = Number.parseInt(raw, 10);
        if (Number.isNaN(n)) return;
        setter.set(formatPlacement(placement.start, Math.max(1, n)));
    };

    return (
        <GroupShell
            label={label}
            marks={[property]}
            onReset={() => setter.set('')}
        >
            <div className="grid grid-cols-2 gap-1.5">
                <IconNumberInput
                    glyph={<IconGridStart />}
                    value={placement.start === 'auto' ? '' : placement.start}
                    placeholder={t('auto')}
                    onCommit={commitStart}
                    units={NO_UNITS}
                    keywords={['auto']}
                    defaultUnit=""
                    hidePill
                    aria-label={axis === 'column' ? t('columnStart') : t('rowStart')}
                />
                <IconNumberInput
                    glyph={axis === 'column' ? <IconSpanH /> : <IconSpanV />}
                    value={String(placement.span)}
                    onCommit={commitSpan}
                    units={NO_UNITS}
                    defaultUnit=""
                    allowKeywords={false}
                    hidePill
                    aria-label={axis === 'column' ? t('columnSpan') : t('rowSpan')}
                />
            </div>
        </GroupShell>
    );
});

/**
 * Grid child: where an element sits in its parent grid. Shown only when the
 * parent is a grid. Writes `grid-column` / `grid-row` (`span 2 / span 2`,
 * `2 / span 3`); a plain one-cell item clears the property.
 */
export const GridChildSection = observer(function GridChildSection() {
    const t = useTranslations('editor.stylePanel');
    const { parentDisplay } = useSourceScope();
    if (parentDisplay !== 'grid' && parentDisplay !== 'inline-grid') return null;
    return (
        <Section id="grid-child" title={t('section.gridChild')}>
            <div className="flex flex-col gap-3 px-3 pb-3">
                <PlacementRow axis="column" />
                <PlacementRow axis="row" />
            </div>
        </Section>
    );
});
