import { describe, expect, test } from 'bun:test';

import { readOriginalStyle } from './index';

describe('readOriginalStyle', () => {
    test('finds dashed properties in the camelCase computed map', () => {
        const styles = {
            defined: {},
            computed: { backgroundImage: 'linear-gradient(red, blue)', gridTemplateColumns: '10px 10px', color: 'red' },
        };
        expect(readOriginalStyle(styles, 'background-image')).toBe('linear-gradient(red, blue)');
        expect(readOriginalStyle(styles, 'grid-template-columns')).toBe('10px 10px');
        expect(readOriginalStyle(styles, 'color')).toBe('red');
    });

    test('prefers authored values and keeps custom properties as they are', () => {
        expect(readOriginalStyle({ defined: { 'padding-top': '8px' }, computed: { paddingTop: '9px' } }, 'padding-top')).toBe('8px');
        expect(readOriginalStyle({ defined: { '--gap': '4px' }, computed: {} }, '--gap')).toBe('4px');
        expect(readOriginalStyle(null, 'color')).toBe('');
        expect(readOriginalStyle({ defined: {}, computed: {} }, 'margin-top')).toBe('');
    });
});
