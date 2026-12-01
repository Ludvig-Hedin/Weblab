import { describe, expect, test } from 'bun:test';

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
} from './gradient-values';
import {
    computedTrackCount,
    decodeArbitrary,
    formatPlacement,
    formatTracks,
    parseTracks,
    readPlacement,
    trackValueFromClass,
} from './grid-values';
import {
    effectiveFromClasses,
    isSetHere,
    overridesProbe,
    prefixMinWidth,
    splitVariant,
} from './source-scope';

describe('gradients', () => {
    test('round-trips what the browser reports', () => {
        const css = 'linear-gradient(90deg, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)';
        const g = parseGradient(css);
        expect(g).not.toBeNull();
        expect(g!.stops.map((s) => s.color)).toEqual(['rgb(255, 0, 0)', 'rgb(0, 0, 255)']);
        expect(formatGradient(g!)).toBe(css);
    });

    test('keeps radial shape and position, repeating and double stops', () => {
        const radial = 'radial-gradient(circle at 30% 40%, #fff 0%, #000 100%)';
        expect(formatGradient(parseGradient(radial)!)).toBe(radial);
        const repeating = 'repeating-linear-gradient(45deg, red 0% 10%, blue 10% 20%)';
        expect(formatGradient(parseGradient(repeating)!)).toBe(repeating);
    });

    test('refuses what it cannot model rather than guessing', () => {
        expect(parseGradient('url("a.png")')).toBeNull();
        expect(parseGradient('linear-gradient(red)')).toBeNull();
        expect(splitTopCommas('linear-gradient(red, blue), url(a.png)')).toHaveLength(2);
    });

    test('drops colour hints instead of making them black stops', () => {
        const g = parseGradient('linear-gradient(red, 30%, blue)')!;
        expect(g.stops.map((s) => s.color)).toEqual(['red', 'blue']);
    });

    test('reads angles in every unit and side keyword', () => {
        expect(angleOf(parseGradient('linear-gradient(to right, red, blue)')!)).toBe(90);
        expect(angleOf(parseGradient('linear-gradient(0.25turn, red, blue)')!)).toBe(90);
        expect(angleOf(parseGradient('linear-gradient(-90deg, red, blue)')!)).toBe(270);
        expect(angleOf(parseGradient('linear-gradient(red, blue)')!)).toBe(180);
        expect(angleOf(parseGradient('radial-gradient(red, blue)')!)).toBeNull();
        expect(withAngle(parseGradient('conic-gradient(from 10deg, red, blue)')!, 45).geometry).toBe('from 45deg');
    });

    test('stop edits keep the ramp ordered and at least two stops', () => {
        const g = withExplicitPositions(parseGradient('linear-gradient(90deg, red, blue)')!);
        expect(g.stops.map((s) => s.position)).toEqual(['0%', '100%']);
        const added = addStop(g);
        expect(added.stops).toHaveLength(3);
        expect(formatGradient(added)).toBe('linear-gradient(90deg, red 0%, rgb(128, 0, 128) 50%, blue 100%)');
        const hex = addStop(parseGradient('linear-gradient(90deg, #ffffff 0%, #000000 100%)')!);
        expect(hex.stops[2]!.color).toBe('rgb(128, 128, 128)');
        expect(removeStop(g, 0).stops).toHaveLength(2);
        const moved = updateStop(g, 1, { position: '20%' });
        expect(sortedStops(moved).map((s) => s.color)).toEqual(['red', 'blue']);
        const crossed = updateStop(g, 0, { position: '100%' });
        expect(formatGradient(updateStop(crossed, 1, { position: '0%' }))).toBe('linear-gradient(90deg, blue 0%, red 100%)');
    });

    test('switching shape keeps the stops', () => {
        const linear = parseGradient('linear-gradient(45deg, red 0%, blue 100%)')!;
        const radial = withKind(linear, 'radial');
        expect(formatGradient(radial)).toBe('radial-gradient(red 0%, blue 100%)');
        expect(formatGradient(withKind(radial, 'linear'))).toBe('linear-gradient(180deg, red 0%, blue 100%)');
    });

    test('a new gradient starts from the current colour', () => {
        expect(formatGradient(defaultGradient('rgb(30, 64, 175)'))).toBe(
            'linear-gradient(180deg, rgb(30, 64, 175) 0%, #000000 100%)',
        );
        expect(defaultGradient('rgba(0, 0, 0, 0)').stops[0]!.color).toBe('#ffffff');
        expect(barCss(defaultGradient())).toBe('linear-gradient(to right, #ffffff 0%, #000000 100%)');
    });
});

describe('grid tracks and placement', () => {
    test('reads and writes repeat() tracks', () => {
        expect(parseTracks('repeat(3, 1fr)')).toEqual({ count: 3, size: '1fr' });
        expect(parseTracks('repeat(2, minmax(80px, 1fr))')).toEqual({ count: 2, size: 'minmax(80px, 1fr)' });
        expect(parseTracks('none')).toEqual({ count: 0, size: '1fr' });
        expect(parseTracks('100px 1fr')).toBeNull();
        expect(parseTracks('repeat(auto-fill, minmax(200px, 1fr))')).toBeNull();
        expect(formatTracks({ count: 4, size: '120px' })).toBe('repeat(4, 120px)');
        expect(formatTracks({ count: 0, size: '1fr' })).toBe('');
    });

    test('decodes the classes the source writer saves', () => {
        expect(trackValueFromClass('grid-cols-[repeat(3,_1fr)]', 'columns')).toBe('repeat(3, 1fr)');
        expect(trackValueFromClass('grid-rows-[repeat(2,_minmax(80px,_1fr))]', 'rows')).toBe('repeat(2, minmax(80px, 1fr))');
        expect(trackValueFromClass('grid-cols-3', 'columns')).toBe('repeat(3, minmax(0, 1fr))');
        expect(trackValueFromClass('grid-cols-none', 'columns')).toBe('none');
        expect(trackValueFromClass('grid-cols-3', 'rows')).toBeNull();
        expect(trackValueFromClass('gap-4', 'columns')).toBeNull();
        expect(decodeArbitrary('a\\_b_c')).toBe('a_b c');
    });

    test('counts resolved tracks, ignoring line names', () => {
        expect(computedTrackCount('320px 320px 320px')).toBe(3);
        expect(computedTrackCount('[a] 100px [b] minmax(10px, 1fr)')).toBe(2);
        expect(computedTrackCount('none')).toBe(0);
    });

    test('placement reads computed start/end and writes the shortest form', () => {
        expect(readPlacement('span 2', 'span 2')).toEqual({ start: 'auto', span: 2 });
        expect(readPlacement('2', 'span 3')).toEqual({ start: '2', span: 3 });
        expect(readPlacement('2', '5')).toEqual({ start: '2', span: 3 });
        expect(readPlacement('auto', 'auto')).toEqual({ start: 'auto', span: 1 });
        expect(formatPlacement('auto', 2)).toBe('span 2 / span 2');
        expect(formatPlacement('auto', 1)).toBe('');
        expect(formatPlacement('2', 3)).toBe('2 / span 3');
    });
});

describe('set here', () => {
    test('splits variants outside brackets only', () => {
        expect(splitVariant('[@media(min-width:1440px)]:text-[#1E40AF]')).toEqual({
            prefix: '[@media(min-width:1440px)]:',
            utility: 'text-[#1E40AF]',
        });
        expect(splitVariant('bg-[url(a:b)]')).toEqual({ prefix: '', utility: 'bg-[url(a:b)]' });
    });

    test('maps prefixes to min-widths; other variants are not breakpoints', () => {
        expect(prefixMinWidth('')).toBe(0);
        expect(prefixMinWidth('[@media(min-width:1440px)]:')).toBe(1440);
        expect(prefixMinWidth('md:')).toBe(768);
        expect(prefixMinWidth('hover:')).toBeNull();
        expect(prefixMinWidth('md:hover:')).toBeNull();
        expect(prefixMinWidth('tablet:', { tablet: 900 })).toBe(900);
    });

    test('a class overrides a probe only in the same property family', () => {
        expect(overridesProbe('text-[#1E40AF]', 'text-[#123456]')).toBe(true);
        expect(overridesProbe('text-2xl', 'text-[#123456]')).toBe(false);
        expect(overridesProbe('px-4', 'pl-[0px]')).toBe(true);
        expect(overridesProbe('pt-4', 'pl-[0px]')).toBe(false);
        expect(overridesProbe('flex', 'grid')).toBe(true);
        expect(overridesProbe('col-span-2', 'col-span-2')).toBe(true);
        expect(overridesProbe('bg-[linear-gradient(90deg,_red_0%,_blue_100%)]', 'bg-[linear-gradient(90deg,_#000_0%,_#fff_100%)]')).toBe(true);
        expect(overridesProbe('bg-red-500', 'bg-[linear-gradient(90deg,_#000_0%,_#fff_100%)]')).toBe(false);
    });

    test('marks only fields changed for the breakpoint being edited', () => {
        const classes = ['text-2xl', 'pt-4', '[@media(min-width:1440px)]:text-[#1E40AF]', 'md:pl-2'];
        const colour = ['text-[#123456]'];
        expect(isSetHere(classes, 1440, colour)).toBe(true);
        expect(isSetHere(classes, 0, colour)).toBe(false);
        expect(isSetHere(classes, 0, ['pt-[0px]'])).toBe(true);
        expect(isSetHere(classes, 1440, ['pt-[0px]'])).toBe(false);
        expect(isSetHere(classes, 768, ['pl-[0px]'])).toBe(true);
        expect(isSetHere(['hover:text-red-500'], 0, colour)).toBe(false);
        expect(isSetHere(classes, 1440, [])).toBe(false);
    });

    test('the effective class is the widest breakpoint at or below the frame', () => {
        const read = (u: string) => trackValueFromClass(u, 'columns');
        const classes = ['grid-cols-[repeat(2,_1fr)]', '[@media(min-width:1440px)]:grid-cols-[repeat(4,_1fr)]', 'md:grid-cols-3'];
        expect(effectiveFromClasses(classes, 0, read)).toBe('repeat(2, 1fr)');
        expect(effectiveFromClasses(classes, 1024, read)).toBe('repeat(3, minmax(0, 1fr))');
        expect(effectiveFromClasses(classes, 1440, read)).toBe('repeat(4, 1fr)');
        expect(effectiveFromClasses(['gap-4'], 1440, read)).toBeNull();
    });
});
