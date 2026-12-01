import { describe, expect, test } from 'bun:test';

import { readFlip, shorthandTimesInMs, timeInMs, toggleFlip, withUnit } from './transform-values';

describe('flip reads the computed transform', () => {
    test('none and identity are not flipped', () => {
        expect(readFlip('none')).toEqual({ horizontal: false, vertical: false });
        expect(readFlip('matrix(1, 0, 0, 1, 0, 0)')).toEqual({ horizontal: false, vertical: false });
    });

    test('computed matrices after a reload read back as flipped', () => {
        expect(readFlip('matrix(-1, 0, 0, 1, 0, 0)')).toEqual({ horizontal: true, vertical: false });
        expect(readFlip('matrix(1, 0, 0, -1, 0, 0)')).toEqual({ horizontal: false, vertical: true });
    });

    test('typed text still reads', () => {
        expect(readFlip('scaleX(-1)')).toEqual({ horizontal: true, vertical: false });
    });
});

describe('flip toggles write valid CSS', () => {
    test('from none writes scaleX(-1), never "none scaleX(-1)"', () => {
        expect(toggleFlip('none', 'horizontal')).toBe('scaleX(-1)');
        expect(toggleFlip('', 'vertical')).toBe('scaleY(-1)');
    });

    test('unflipping a reloaded flip clears the transform', () => {
        expect(toggleFlip('matrix(-1, 0, 0, 1, 0, 0)', 'horizontal')).toBe('');
        expect(toggleFlip('matrix(-1, 0, 0, 1, 0, 0)', 'vertical')).toBe('scaleX(-1) scaleY(-1)');
    });

    test('other transforms keep their parts', () => {
        expect(toggleFlip('matrix(1, 0, 0, 1, 10, 0)', 'horizontal')).toBe('matrix(-1, 0, 0, 1, 10, 0)');
    });

    test('unreadable values are left alone', () => {
        expect(toggleFlip('rotate(10deg)', 'horizontal')).toBeNull();
    });
});

test('slider numbers get their unit', () => {
    expect(withUnit('800', 'px')).toBe('800px');
    expect(withUnit('45', 'deg')).toBe('45deg');
    expect(withUnit('45deg', 'deg')).toBe('45deg');
    expect(withUnit('', 'px')).toBe('');
});

test('times read back in milliseconds', () => {
    expect(timeInMs('0s')).toBe('0ms');
    expect(timeInMs('0.3s')).toBe('300ms');
    expect(timeInMs('1.25s')).toBe('1250ms');
    expect(timeInMs('200ms')).toBe('200ms');
    expect(timeInMs('0.3s, 1s')).toBe('0.3s, 1s');
    expect(timeInMs('')).toBe('');
});

test('shorthand times read back in milliseconds', () => {
    expect(shorthandTimesInMs('all 0.3s ease 0s')).toBe('all 300ms ease 0ms');
    expect(shorthandTimesInMs('0.3s')).toBe('300ms');
    expect(shorthandTimesInMs('opacity 200ms, transform 1s')).toBe('opacity 200ms, transform 1000ms');
    expect(shorthandTimesInMs('all')).toBe('all');
});
