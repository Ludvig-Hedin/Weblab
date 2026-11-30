import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

import { StyleChangeType } from '@weblab/models/style';
import { removeMatchingClasses } from '@weblab/parser';
import { compile } from 'tailwindcss';

import type { CodeDiffRequest } from '@weblab/models/code';

import { addTailwindToRequest, getTailwindClasses } from './tailwind';

const require = createRequire(import.meta.url);
const tailwindDir = dirname(require.resolve('tailwindcss/package.json'));

async function compileUtilities(classes: string[]): Promise<string> {
    const compiler = await compile('@import "tailwindcss";', {
        base: tailwindDir,
        loadStylesheet: async (id: string, base: string) => {
            const path = id === 'tailwindcss' ? resolve(tailwindDir, 'index.css') : resolve(base, id);
            return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
        },
    });
    const css = compiler.build(classes);
    return css.replace(/\s+/g, ' ');
}

/**
 * Every value a style-panel control in the "rare CSS" group (effects,
 * transitions, transforms, cursor, overflow, grid, text shadow) can send to
 * the source writer. Each one must become a Tailwind utility whose compiled
 * CSS declares the same property and value, otherwise a reload would show
 * something different from what the canvas showed while editing.
 */
const SAMPLES: Array<[property: string, value: string, expected: string[]]> = [
    // Effects
    ['mix-blend-mode', 'multiply', ['mix-blend-mode: multiply']],
    ['outline-style', 'dashed', ['outline-style: dashed']],
    ['outline-width', '2px', ['outline-width: 2px']],
    ['outline-color', '#ff0000', ['outline-color: #ff0000']],
    ['outline-offset', '4px', ['outline-offset: 4px']],
    ['box-shadow', '0 4px 12px rgba(0,0,0,0.25)', ['0 4px 12px rgba(0,0,0,0.25)']],
    ['filter', 'blur(2px)', ['--tw-blur: blur(2px)']],
    ['filter', 'blur(4px)', ['--tw-blur: blur(var(--blur-xs))', '--blur-xs: 4px']],
    ['filter', 'blur(8px)', ['--tw-blur: blur(var(--blur-sm))', '--blur-sm: 8px']],
    ['filter', 'drop-shadow(0 4px 3px rgba(0,0,0,0.07))', ['filter: drop-shadow(0 4px 3px rgba(0,0,0,0.07))']],
    ['backdrop-filter', 'blur(12px)', ['--tw-backdrop-blur: blur(var(--blur-md))', '--blur-md: 12px']],
    // Transitions
    ['transition-property', 'opacity', ['transition-property: opacity']],
    ['transition-duration', '300ms', ['transition-duration: 300ms']],
    ['transition-timing-function', 'ease-in-out', ['transition-timing-function: ease-in-out']],
    ['transition-timing-function', 'ease-out', ['transition-timing-function: ease-out']],
    ['transition-timing-function', 'linear', ['transition-timing-function: linear']],
    ['transition-delay', '100ms', ['transition-delay: 100ms']],
    // Transforms
    ['perspective', '800px', ['perspective: 800px']],
    ['rotate', '45deg', ['rotate: 45deg']],
    ['transform', 'scaleX(-1)', ['transform: scaleX(-1)']],
    ['transform', 'rotate(12deg) scaleY(-1)', ['transform: rotate(12deg) scaleY(-1)']],
    ['transform', 'none', ['transform: none']],
    // `top left` and `0 0` are the same origin; the browser reports both as `0px 0px`.
    ['transform-origin', 'top left', ['transform-origin: 0 0']],
    ['perspective-origin', 'center', ['perspective-origin: center']],
    ['transform-style', 'preserve-3d', ['transform-style: preserve-3d']],
    ['backface-visibility', 'hidden', ['backface-visibility: hidden']],
    // Cursor
    ['cursor', 'pointer', ['cursor: pointer']],
    ['pointer-events', 'none', ['pointer-events: none']],
    ['user-select', 'none', ['user-select: none']],
    ['touch-action', 'manipulation', ['touch-action: manipulation']],
    // Size → Behavior
    ['flex-grow', '1', ['flex-grow: 1']],
    ['overflow', 'hidden', ['overflow: hidden']],
    // Layout → Grid
    ['display', 'grid', ['display: grid']],
    // Text shadow
    ['text-shadow', '0 1px 2px rgba(0,0,0,0.2)', ['0 1px 2px rgba(0,0,0,0.2)']],
    // Advanced → Float / Clear
    ['float', 'left', ['float: left']],
    ['clear', 'both', ['clear: both']],
    // Advanced → Variables (custom properties)
    ['--card-gap', '12px', ['--card-gap: 12px']],
];

describe('rare CSS controls round-trip through Tailwind', () => {
    for (const [property, value, expected] of SAMPLES) {
        test(`${property}: ${value}`, async () => {
            const classes = getTailwindClasses('element', {
                [property]: { type: StyleChangeType.Value, value },
            });
            const css = await compileUtilities(classes);
            expect(classes.length).toBeGreaterThan(0);
            for (const fragment of expected) {
                expect(css.replace(/, /g, ',')).toContain(fragment.replace(/, /g, ','));
            }
        });
    }
});

describe('rare CSS controls can be cleared again', () => {
    const CLEARS: Array<[property: string, value: string]> = [
        ['transform', 'rotate(12deg) scaleY(-1)'],
        ['--card-gap', '12px'],
        ['touch-action', 'manipulation'],
        ['transition-timing-function', 'ease-in-out'],
        ['filter', 'blur(4px)'],
        ['text-shadow', '0 1px 2px rgba(0,0,0,0.2)'],
    ];
    for (const [property, value] of CLEARS) {
        test(`${property} written then reset leaves no utility`, () => {
            const written: CodeDiffRequest = {
                oid: 'element',
                branchId: 'branch',
                attributes: { className: 'p-2' },
                tagName: null,
                textContent: null,
                overrideClasses: null,
                structureChanges: [],
            };
            addTailwindToRequest(written, { [property]: { type: StyleChangeType.Value, value } });
            expect(written.attributes.className).not.toBe('p-2');

            const cleared: CodeDiffRequest = { ...written, attributes: { ...written.attributes } };
            addTailwindToRequest(
                cleared,
                { [property]: { type: StyleChangeType.Remove, value: '' } },
                '',
                { [property]: { type: StyleChangeType.Value, value } },
            );
            const next = removeMatchingClasses(written.attributes.className, cleared.classRemovals ?? []);
            expect(next).toBe('p-2');
        });
    }
});
