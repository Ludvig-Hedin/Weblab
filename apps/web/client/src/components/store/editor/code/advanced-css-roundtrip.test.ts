import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

import type { CodeDiffRequest } from '@weblab/models/code';
import { StyleChangeType } from '@weblab/models/style';
import { getAstFromContent, getContentFromAst, transformAst } from '@weblab/parser';
import { compile } from 'tailwindcss';

import { addTailwindToRequest, getTailwindClasses, probeValueFor } from './tailwind';

const require = createRequire(import.meta.url);
const tailwindDir = dirname(require.resolve('tailwindcss/package.json'));

/** Compile a class list with the real Tailwind v4 compiler. */
async function compileClasses(classes: string[]): Promise<string> {
    const compiler = await compile('@import "tailwindcss";', {
        base: tailwindDir,
        loadStylesheet: async (id: string, base: string) => {
            const path = id === 'tailwindcss' ? resolve(tailwindDir, 'index.css') : resolve(base, id);
            return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
        },
    });
    return compiler.build(classes).replace(/\s+/g, ' ').replace(/, /g, ',');
}

function request(): CodeDiffRequest {
    return {
        oid: 'element',
        branchId: 'branch',
        attributes: { className: '' },
        tagName: null,
        textContent: null,
        overrideClasses: null,
        structureChanges: [],
    };
}

/**
 * Save one style edit through the real source path (translator, removals,
 * JSX transform) onto an element with `startClasses`, and return the
 * element's classes afterwards. `previous` is the value the panel read
 * before the edit; an empty `value` clears the property.
 */
async function save(startClasses: string, property: string, value: string, previous?: string): Promise<string> {
    const source = `<div data-oid="element" className="${startClasses}" />`;
    const ast = getAstFromContent(source);
    if (!ast) throw new Error('Invalid fixture');
    const target = request();
    addTailwindToRequest(
        target,
        { [property]: { type: value ? StyleChangeType.Value : StyleChangeType.Remove, value } },
        '',
        previous ? { [property]: { type: StyleChangeType.Value, value: previous } } : {},
    );
    transformAst(ast, new Map([['element', target]]));
    const output = await getContentFromAst(ast, source);
    const match = /className="([^"]*)"/.exec(output);
    return match?.[1]?.trim() ?? '';
}

// The option lists the rare-CSS menus offer (sections/cursor.tsx,
// sections/effects.tsx, sections/size.tsx, sections/transitions.tsx,
// sections/transforms.tsx, sections/advanced.tsx). Every one must save.
const MENU_OPTIONS: Record<string, string[]> = {
    cursor: ['auto', 'default', 'pointer', 'wait', 'text', 'move', 'not-allowed', 'grab', 'grabbing', 'crosshair', 'help', 'zoom-in', 'zoom-out'],
    'pointer-events': ['auto', 'none'],
    'user-select': ['auto', 'none', 'text', 'all', 'contain'],
    'touch-action': ['auto', 'none', 'pan-x', 'pan-y', 'pinch-zoom', 'manipulation'],
    'mix-blend-mode': ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'],
    'outline-style': ['none', 'solid', 'dashed', 'dotted', 'double'],
    overflow: ['visible', 'hidden', 'auto', 'scroll', 'clip'],
    'transition-timing-function': ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'],
    'transform-style': ['flat', 'preserve-3d'],
    'backface-visibility': ['visible', 'hidden'],
    float: ['none', 'left', 'right'],
    clear: ['none', 'left', 'right', 'both'],
};

// Free values the text, number and slider fields send, with what the
// compiled CSS must contain.
const FREE_VALUES: Array<[property: string, value: string, expected: string[]]> = [
    ['outline-width', '2px', ['outline-width: 2px']],
    ['outline-color', '#ff0000', ['outline-color: #ff0000']],
    ['outline-offset', '4px', ['outline-offset: 4px']],
    ['box-shadow', '0 4px 12px rgba(0,0,0,0.25)', ['0 4px 12px rgba(0,0,0,0.25)']],
    ['filter', 'blur(2px)', ['--tw-blur: blur(2px)']],
    ['filter', 'blur(4px)', ['--tw-blur: blur(var(--blur-xs))', '--blur-xs: 4px']],
    ['filter', 'blur(8px)', ['--tw-blur: blur(var(--blur-sm))', '--blur-sm: 8px']],
    ['filter', 'drop-shadow(0 4px 3px rgba(0,0,0,0.07))', ['filter: drop-shadow(0 4px 3px rgba(0,0,0,0.07))']],
    ['backdrop-filter', 'blur(12px)', ['--tw-backdrop-blur: blur(var(--blur-md))', '--blur-md: 12px']],
    ['transition', 'all 200ms ease', ['transition: all 200ms ease']],
    ['transition-property', 'opacity', ['transition-property: opacity']],
    ['transition-duration', '300ms', ['transition-duration: 300ms']],
    ['transition-delay', '100ms', ['transition-delay: 100ms']],
    ['perspective', '800px', ['perspective: 800px']],
    ['rotate', '45deg', ['rotate: 45deg']],
    ['rotate', '12.5deg', ['rotate: 12.5deg']],
    ['transform', 'scaleX(-1)', ['transform: scaleX(-1)']],
    ['transform', 'scaleX(-1) scaleY(-1)', ['transform: scaleX(-1) scaleY(-1)']],
    ['transform', 'matrix(-1, 0, 0, 1, 10, 0)', ['transform: matrix(-1,0,0,1,10,0)']],
    ['transform', 'none', ['transform: none']],
    // `top left` and `0 0` are the same origin; the browser reports both as `0px 0px`.
    ['transform-origin', 'top left', ['transform-origin: 0 0']],
    ['perspective-origin', 'center', ['perspective-origin: center']],
    ['flex-grow', '1', ['flex-grow: 1']],
    ['text-shadow', '0 1px 2px rgba(0,0,0,0.2)', ['0 1px 2px rgba(0,0,0,0.2)']],
    ['--card-gap', '12px', ['--card-gap: 12px']],
];

describe('rare CSS controls save CSS that Tailwind v4 compiles back to the same value', () => {
    for (const [property, values] of Object.entries(MENU_OPTIONS)) {
        test(`${property}: every menu option`, async () => {
            for (const value of values) {
                const classes = await save('', property, value);
                expect(classes, `${property}: ${value}`).not.toBe('');
                const css = await compileClasses(classes.split(' '));
                // Tailwind composes pan-x/pan-y/pinch-zoom through variables.
                const expected = property === 'touch-action' && /^(pan-|pinch)/.test(value)
                    ? `--tw-${value}: ${value}` : `${property}: ${value}`;
                expect(css, `${property}: ${value} -> ${classes}`).toContain(expected);
            }
        });
    }

    for (const [property, value, expected] of FREE_VALUES) {
        test(`${property}: ${value}`, async () => {
            const classes = await save('', property, value);
            const css = await compileClasses(classes.split(' '));
            for (const fragment of expected) {
                expect(css, classes).toContain(fragment.replace(/, /g, ','));
            }
        });
    }
});

test('values Tailwind would misread are refused, not saved wrongly', async () => {
    await expect(save('', '--font', 'My_Font')).rejects.toThrow('No writable Tailwind class');
});

describe('changing a value leaves one class for the property', () => {
    const CHANGES: Array<[start: string, property: string, previous: string, next: string, expected: string, gone: string[]]> = [
        // An older translator wrote rotate-12; the edit must replace it.
        ['p-2 rotate-12', 'rotate', '12deg', '45deg', 'rotate: 45deg', ['rotate-12']],
        ['p-2 touch-pan-x', 'touch-action', 'pan-x', 'pan-y', 'touch-action: var(--tw-pan-x,) var(--tw-pan-y,)', ['touch-pan-x']],
        ['p-2 filter blur-xs', 'filter', 'blur(4px)', 'drop-shadow(0 4px 3px rgba(0,0,0,0.07))', 'filter: drop-shadow', ['blur-xs']],
        ['p-2 ease-in-out', 'transition-timing-function', 'cubic-bezier(0.4, 0, 0.2, 1)', 'ease-in', 'transition-timing-function: ease-in', ['ease-in-out']],
        ['p-2 transform-[scaleX(-1)]', 'transform', 'matrix(-1, 0, 0, 1, 0, 0)', 'scaleX(-1) scaleY(-1)', 'transform: scaleX(-1) scaleY(-1)', ['transform-[scaleX(-1)]']],
        ['p-2 cursor-pointer', 'cursor', 'pointer', 'grab', 'cursor: grab', ['cursor-pointer']],
        ['p-2 [--card-gap:12px]', '--card-gap', '12px', '16px', '--card-gap: 16px', ['[--card-gap:12px]']],
    ];
    for (const [start, property, previous, next, expected, gone] of CHANGES) {
        test(`${property}: ${previous} -> ${next}`, async () => {
            const classes = await save(start, property, next, previous);
            for (const old of gone) expect(classes.split(' ')).not.toContain(old);
            expect(classes.split(' ')).toContain('p-2');
            const css = await compileClasses(classes.split(' '));
            expect(css, classes).toContain(expected.replace(/, /g, ','));
        });
    }
});

describe('a written rare CSS value can be cleared again', () => {
    const CLEARS: Array<[property: string, value: string]> = [
        ['transform', 'rotate(12deg) scaleY(-1)'],
        ['rotate', '45deg'],
        ['--card-gap', '12px'],
        ['touch-action', 'manipulation'],
        ['transition-timing-function', 'ease-in-out'],
        ['filter', 'blur(4px)'],
        ['text-shadow', '0 1px 2px rgba(0,0,0,0.2)'],
        ['cursor', 'grab'],
        ['user-select', 'contain'],
        ['overflow', 'clip'],
    ];
    for (const [property, value] of CLEARS) {
        test(`${property}: ${value}`, async () => {
            const written = await save('p-2', property, value);
            expect(written).not.toBe('p-2');
            expect(await save(written, property, '', value)).toBe('p-2');
        });
    }
});

// ── Grid and gradients (style panel Layout › Grid, Grid child, Background › Gradient) ──

describe('grid and gradient values save CSS that Tailwind v4 compiles back to the same value', () => {
    const VALUES: Array<[property: string, value: string, expected: string]> = [
        ['display', 'grid', 'display: grid'],
        ['grid-template-columns', 'repeat(3, 1fr)', 'grid-template-columns: repeat(3,1fr)'],
        ['grid-template-columns', 'repeat(4, 120px)', 'grid-template-columns: repeat(4,120px)'],
        ['grid-template-columns', 'repeat(2, minmax(80px, 1fr))', 'grid-template-columns: repeat(2,minmax(80px,1fr))'],
        ['grid-template-rows', 'repeat(2, auto)', 'grid-template-rows: repeat(2,auto)'],
        ['grid-column', 'span 2 / span 2', 'grid-column: span 2 / span 2'],
        ['grid-column', '2 / span 3', 'grid-column: 2 / span 3'],
        ['grid-row', 'span 3 / span 3', 'grid-row: span 3 / span 3'],
        ['gap', '16px', 'gap: 16px'],
        ['background-image', 'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)', 'background-image: linear-gradient(90deg,#ff0000 0%,#0000ff 100%)'],
        ['background-image', 'linear-gradient(135deg, rgb(255, 0, 0) 0%, rgba(0, 0, 255, 0.5) 100%)', 'background-image: linear-gradient(135deg,rgb(255,0,0) 0%,rgba(0,0,255,0.5) 100%)'],
        ['background-image', 'radial-gradient(circle at 30% 40%, #ffffff 0%, #000000 100%)', 'background-image: radial-gradient(circle at 30% 40%,#ffffff 0%,#000000 100%)'],
        ['background-image', 'linear-gradient(180deg, rgb(30, 64, 175) 0%, rgb(15, 32, 88) 50%, #000000 100%)', 'background-image: linear-gradient(180deg,rgb(30,64,175) 0%,rgb(15,32,88) 50%,#000000 100%)'],
    ];
    for (const [property, value, expected] of VALUES) {
        test(`${property}: ${value}`, async () => {
            const classes = await save('', property, value);
            expect(classes).not.toBe('');
            expect(await compileClasses(classes.split(' ')), classes).toContain(expected);
        });
    }

    test('changing tracks, span or gradient leaves one class for the property', async () => {
        const cols = await save('p-2 grid-cols-[repeat(3,_1fr)]', 'grid-template-columns', 'repeat(4, 1fr)', 'repeat(3, 1fr)');
        expect(cols.split(' ').filter((c) => c.startsWith('grid-cols'))).toEqual(['grid-cols-[repeat(4,_1fr)]']);
        const span = await save('p-2 col-span-2', 'grid-column', 'span 3 / span 3', 'span 2 / span 2');
        expect(span.split(' ').filter((c) => c.startsWith('col'))).toEqual(['col-span-3']);
        const gradient = await save(
            'p-2 bg-[linear-gradient(90deg,_#ff0000_0%,_#0000ff_100%)]',
            'background-image',
            'linear-gradient(45deg, #ff0000 0%, #0000ff 100%)',
            'linear-gradient(90deg, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)',
        );
        expect(gradient.split(' ').filter((c) => c.startsWith('bg-'))).toEqual(['bg-[linear-gradient(45deg,_#ff0000_0%,_#0000ff_100%)]']);
    });

    test('grid and gradient values clear again, even when the panel read no previous value', async () => {
        // The panel's "previous" is empty when the value lives only in a
        // Tailwind v4 utility (the preload cannot see those yet), so the
        // writer must still find the right class family to remove.
        for (const [start, property] of [
            ['p-2 grid-cols-[repeat(3,_1fr)]', 'grid-template-columns'],
            ['p-2 grid-rows-[repeat(2,_auto)]', 'grid-template-rows'],
            ['p-2 col-span-2', 'grid-column'],
            ['p-2 col-[2_/_span_3]', 'grid-column'],
            ['p-2 row-span-2', 'grid-row'],
            ['p-2 bg-[linear-gradient(90deg,_#ff0000_0%,_#0000ff_100%)]', 'background-image'],
            ['p-2 text-[#1E40AF]', 'color'],
            ['p-2 bg-[#1E40AF]', 'background-color'],
        ] as const) {
            expect(await save(start, property, ''), `${property} from ${start}`).toBe('p-2');
        }
    });

    test('switching Background from Solid to Gradient keeps the new gradient', async () => {
        // The panel clears the colour and writes the gradient in one edit.
        const source = '<div data-oid="element" className="p-2 bg-[#1E40AF]" />';
        const ast = getAstFromContent(source);
        if (!ast) throw new Error('Invalid fixture');
        const target = request();
        target.attributes.className = 'p-2 bg-[#1E40AF]';
        addTailwindToRequest(target, {
            'background-color': { type: StyleChangeType.Remove, value: '' },
            'background-image': { type: StyleChangeType.Value, value: 'linear-gradient(180deg, #ffffff 0%, #000000 100%)' },
        });
        transformAst(ast, new Map([['element', target]]));
        const output = await getContentFromAst(ast, source);
        const classes = /className="([^"]*)"/.exec(output)?.[1]?.split(' ') ?? [];
        expect(classes).toContain('bg-[linear-gradient(180deg,_#ffffff_0%,_#000000_100%)]');
        expect(classes).not.toContain('bg-[#1E40AF]');
    });

    test('switching Background from Gradient to Solid keeps the new colour', async () => {
        const source = '<div data-oid="element" className="p-2 bg-[linear-gradient(180deg,_#ffffff_0%,_#000000_100%)]" />';
        const ast = getAstFromContent(source);
        if (!ast) throw new Error('Invalid fixture');
        const target = request();
        target.attributes.className = 'p-2 bg-[linear-gradient(180deg,_#ffffff_0%,_#000000_100%)]';
        addTailwindToRequest(target, {
            'background-image': { type: StyleChangeType.Remove, value: '' },
            'background-color': { type: StyleChangeType.Value, value: '#000000' },
        });
        transformAst(ast, new Map([['element', target]]));
        const output = await getContentFromAst(ast, source);
        const classes = /className="([^"]*)"/.exec(output)?.[1]?.split(' ') ?? [];
        expect(classes.filter((c) => c.startsWith('bg-'))).toEqual(['bg-[#000000]']);
    });

    test('clearing a colour with no previous value leaves the font size alone', async () => {
        expect(await save('text-2xl text-[#1E40AF]', 'color', '')).toBe('text-2xl');
    });

    test('a breakpoint edit is scoped and leaves the base class alone', async () => {
        const source = '<div data-oid="element" className="grid-cols-[repeat(2,_1fr)]" />';
        const ast = getAstFromContent(source);
        if (!ast) throw new Error('Invalid fixture');
        const target = request();
        target.attributes.className = 'grid-cols-[repeat(2,_1fr)]';
        addTailwindToRequest(
            target,
            { 'grid-template-columns': { type: StyleChangeType.Value, value: 'repeat(4, 1fr)' } },
            '[@media(min-width:1440px)]:',
        );
        transformAst(ast, new Map([['element', target]]));
        const output = await getContentFromAst(ast, source);
        expect(output).toContain('grid-cols-[repeat(2,_1fr)]');
        expect(output).toContain('[@media(min-width:1440px)]:grid-cols-[repeat(4,_1fr)]');
    });
});

// Every property a style panel group marks as "set here" (style-tab-v4
// sections, `marks`) must have a probe value the translator turns into a class
// for that property, or the mark can never light and clearing it would miss.
const MARKED_PROPERTIES = [
    'display', 'flex-direction', 'justify-content', 'align-items', 'gap', 'row-gap', 'column-gap',
    'padding-top', 'padding-left', 'margin-top', 'margin-right',
    'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row',
    'background-color', 'background-image',
    'top', 'left', 'width', 'height', 'min-width', 'max-height', 'aspect-ratio', 'object-fit', 'flex-grow', 'overflow',
    'color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line', 'text-shadow',
    'border-top-width', 'border-color', 'border-style', 'border-top-left-radius',
    'box-shadow', 'filter', 'backdrop-filter', 'mix-blend-mode', 'outline-style', 'outline-width', 'outline-color', 'outline-offset',
    'perspective', 'rotate', 'transform', 'transform-origin', 'perspective-origin', 'transform-style', 'backface-visibility',
    'transition', 'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
    'cursor', 'pointer-events', 'user-select', 'touch-action', 'float', 'clear',
];

describe('every marked property has a probe class for its own property', () => {
    for (const property of MARKED_PROPERTIES) {
        test(property, async () => {
            const classes = getTailwindClasses('probe', {
                [property]: { type: StyleChangeType.Value, value: probeValueFor(property) },
            }).filter(Boolean);
            expect(classes.length, `${property} → ${probeValueFor(property)}`).toBeGreaterThan(0);
            const css = await compileClasses(classes);
            const declared = css.includes(`${property}:`) || css.includes(`${property.replace(/-(top|left|right|bottom)(-|$)/, '$2')}:`) || /--tw-/.test(css);
            expect(declared, `${property}: ${classes.join(' ')} → ${css.slice(0, 200)}`).toBe(true);
        });
    }
});

describe('switching Flow back to Block clears the flex classes the panel could not read', () => {
    test('flex-col, justify and items are removed with empty previous values', async () => {
        let classes = 'flex flex-col justify-center items-center gap-4 p-2';
        for (const property of ['flex-direction', 'justify-content', 'align-items', 'gap']) {
            classes = await save(classes, property, '');
        }
        classes = await save(classes, 'display', 'block');
        expect(classes.split(' ').sort()).toEqual(['block', 'p-2']);
    });
});
