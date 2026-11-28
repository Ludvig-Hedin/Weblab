import { expect, test } from 'bun:test';

import type { ElementContext, SnapshotKey } from '../src/classes';
import {
    buildElementContext,
    editDeclaration,
    prepareElementContext,
    renameClass,
    resolveClassStylesheets,
    stylesheetRevision,
    verifyRuntimeId,
} from '../src/classes';

const target = { selector: '.a', width: 768, direction: 'min' } as const;
test('reports an unresolved ancestor and preserves the proposed edit in every case', () => {
    const css = '#wrapper .a{color:green} .a{color:red}';
    for (const [match, effect] of [
        [undefined, 'unknown'],
        [true, 'loses'],
        [false, 'applies'],
    ] as const) {
        const result = editDeclaration(
            css,
            {
                ...target,
                matchesSelector: match === undefined ? undefined : (s) => s === '.a' || match,
            },
            'color',
            'blue',
        );
        expect(result.effect).toBe(effect);
        expect(result.patch).not.toBeNull();
        if (effect !== 'applies') expect(result.competingRule?.selector).toBe('#wrapper .a');
    }
    expect(
        editDeclaration(
            '@media(max-width:479px){' + css + '} .a{color:red}',
            target,
            'color',
            'blue',
        ).effect,
    ).toBe('applies');
});
test('evaluates the requested state independently of live preview state', () => {
    for (const state of ['hover', 'active', 'focus-visible', 'current'] as const) {
        for (const css of ['.a{color:red}', '.a{display:block}']) {
            expect(
                editDeclaration(
                    css,
                    { ...target, state, matchesSelector: (s) => s === '.a' },
                    'color',
                    'blue',
                ).effect,
            ).toBe('applies');
        }
    }
});
test('reports unknown winning conditions or imported declarations', () => {
    for (const css of [
        '@supports(display:grid){#wrapper .a{color:green}}',
        '@media(width >= 48rem){#wrapper .a{color:green}}',
        '@scope (#wrapper){.a{color:green!important}}',
        '@import "./other.css";',
    ]) {
        expect(
            editDeclaration(
                css + ' .a{color:red}',
                { ...target, matchesSelector: () => true },
                'color',
                'blue',
            ).effect,
        ).toBe('unknown');
    }
});
test('limits markup edits to source ownership and stylesheet-defined classes', () => {
    const files = {
        'app/layout.tsx': 'import "./base.css"; export default <div className="a"/>',
        'app/base.css': '.a{}',
        'other/layout.tsx': 'import "./other.css"; export default <div className="a"/>',
        'other/other.css': '.a{}',
    };
    const set = resolveClassStylesheets(files, ['app/layout.tsx']);
    const result = renameClass('.a{}', files, 'a', 'action', 'app/base.css', set);
    expect(result.files['other/layout.tsx']).toBe(files['other/layout.tsx']);
    expect(result.patches['other/layout.tsx']).toBeUndefined();
    expect(() => renameClass('.a{}', files, 'absent', 'new', 'app/base.css', set)).toThrow(
        /defined/,
    );
});
test('resolves local aliases and literal dynamic imports or identifies the missing dependency', () => {
    for (const specifier of ['@/components/shell', './lazy']) {
        const entry = specifier.startsWith('@')
            ? 'import "@/components/shell"'
            : 'const pending=import("./lazy")';
        const path = specifier.startsWith('@') ? 'src/components/shell.tsx' : 'app/lazy.tsx';
        const sheet = path.replace(/[^/]+$/, 'shell.css');
        const files = { 'app/layout.tsx': entry, [path]: 'import "./shell.css";', [sheet]: '.a{}' };
        expect([
            ...resolveClassStylesheets(
                files,
                ['app/layout.tsx'],
                {},
                { paths: { '@/*': ['src/*'] } },
            ).paths,
        ]).toContain(sheet);
        expect(
            resolveClassStylesheets({ 'app/layout.tsx': entry }, ['app/layout.tsx']).unresolved,
        ).toEqual([{ importer: 'app/layout.tsx', specifier }]);
    }
});

test('leaves weaker unresolved rules below the requested winner and reports linked CSS evidence gaps', () => {
    for (const [css, effect] of [
        ['#wrapper :where(.a){color:green} .a{color:red}', 'unknown'],
        ['@supports(display:grid){.a{color:green}} .a{color:red}', 'applies'],
        ['@supports(display:grid){.a{color:green!important}} .a{color:red}', 'unknown'],
    ] as const)
        expect(editDeclaration(css, target, 'color', 'blue').effect).toBe(effect);
    expect(
        editDeclaration(
            '.a{color:red}',
            { ...target, linkedStylesheets: ['other.css'] },
            'color',
            'blue',
        ),
    ).toMatchObject({ effect: 'unknown', reason: 'Uninspected stylesheet: other.css' });
    expect(editDeclaration('.a{color:red}', { selector: '.a' }, 'color', 'red')).toMatchObject({
        patch: null,
        effect: 'applies',
    });
    expect(editDeclaration('.a{color:red}', { selector: '.a' }, 'color', null).effect).toBe(
        'applies',
    );
    expect(() =>
        renameClass('.other:not(.a){}', { 'page.tsx': '<div className="a"/>' }, 'a', 'action'),
    ).toThrow(/defined/);
});
test('uses structural ancestor evidence while simulating hover', () => {
    const css = '#wrapper .a:hover{color:green}.a{color:red}';
    for (const [inside, effect] of [
        [true, 'loses'],
        [false, 'applies'],
    ] as const) {
        const result = editDeclaration(
            css,
            { ...target, state: 'hover', matchesSelector: (s) => s === '#wrapper .a' && inside },
            'color',
            'blue',
        );
        expect(result.effect).toBe(effect);
        expect(result.patch).not.toBeNull();
    }
});

test('a nonliteral lazy dependency or ambiguous alias leaves the project inventory incomplete', () => {
    const files = {
        'app/layout.tsx': 'import "@/shell"; const pending=import(which);',
        'src/shell.tsx': 'export {}',
        'shell.tsx': 'export {}',
    };
    expect(resolveClassStylesheets(files, ['app/layout.tsx']).unresolved).toEqual([
        { importer: 'app/layout.tsx', specifier: '@/shell' },
        { importer: 'app/layout.tsx', specifier: 'import(which)' },
    ]);
});

test('pseudo-elements and excluded subjects do not compete for element color', () => {
    for (const selector of [
        'input::placeholder',
        'input:before',
        '.form_input::placeholder',
        '.other:weblab-unmodeled',
    ]) {
        const edit = editDeclaration(
            '.button{color:red}' + selector + '{color:gray!important}',
            { selector: '.button', width: 768, matchesSelector: () => false },
            'color',
            'blue',
        );
        expect(edit.effect).toBe('applies');
    }
});

test('builds serializable per-state evidence from structural matches on the selected element', () => {
    const css =
        'input.field#different[required]::placeholder{color:gray!important} .wrap a.button#cta[href]:hover{color:green!important} .button{color:red}';
    const queried: string[] = [];
    for (const state of ['base', 'hover'] as const) {
        const snapshotKey = keyFor(css, ['button'], state);
        const context = buildElementContext(
            prepareElementContext([css]),
            (selector) => {
                queried.push(selector);
                return ['a.button#cta[href]', '.wrap a.button#cta[href]', '.button'].includes(
                    selector,
                );
            },
            snapshotKey,
        );
        const elementContext = JSON.parse(JSON.stringify(context)) as ElementContext;
        expect(
            editDeclaration(
                css,
                {
                    selector: '.button',
                    state: state === 'base' ? undefined : state,
                    snapshotKey,
                    elementContext,
                },
                'color',
                'blue',
            ).effect,
        ).toBe(state === 'base' ? 'applies' : 'loses');
    }
    expect(queried).not.toContain('.wrap a.button#cta[href]:hover');
    expect(queried).toContain('.wrap a.button#cta[href]');
});
test('respects document order and identifies the winning source', () => {
    const css = '.a{color:red}';
    const linked = { path: 'linked.css', source: '.a{color:green}' };
    const edited = { path: 'authored.css', edited: true } as const;
    const sheets = [edited, linked];
    const apply = (stylesheets: typeof sheets) =>
        editDeclaration(
            css,
            { selector: '.a', stylesheets, linkedStylesheets: ['linked.css'] },
            'color',
            'blue',
        );
    expect(apply(sheets)).toMatchObject({
        effect: 'loses',
        competingRule: { path: 'linked.css', start: 3 },
    });
    expect(apply([linked, edited]).effect).toBe('applies');
    expect(
        editDeclaration(
            css,
            { selector: '.a', stylesheets: [edited], linkedStylesheets: ['missing.css'] },
            'color',
            'blue',
        ).effect,
    ).toBe('unknown');
});
test('unverified selector specificity cannot beat higher importance', () => {
    expect(
        editDeclaration(
            '.a:is(#x:unverified,.a){color:gray}.a{color:red!important}',
            { selector: '.a' },
            'color',
            'blue',
        ).effect,
    ).toBe('applies');
});

test('element evidence excludes other tags, classes, IDs and attributes while retaining class combinations', () => {
    const css = '.button{color:red}.other,h1,#other,[disabled]{color:gray!important}';
    const plan = prepareElementContext([css], ['base']);
    const target = { selector: '.button' };
    expect(editDeclaration(css, target, 'color', 'blue').effect).toBe('unknown');
    for (const extra of [false, true]) {
        const snapshotKey = keyFor(css, extra ? ['button', 'other'] : ['button']);
        const elementContext = buildElementContext(
            plan,
            (s) => s === '.button' || (s === '.other' && extra),
            snapshotKey,
        );
        expect(
            editDeclaration(css, { ...target, snapshotKey, elementContext }, 'color', 'blue')
                .effect,
        ).toBe(extra ? 'loses' : 'applies');
    }
});

test('a context without independently matching selection evidence cannot prove an edit', () => {
    const css = '.wrap .a{color:green!important}.a{color:red}';
    const stale = { matches: { base: { '.wrap .a': false, '.a': true } }, viewportWidth: 1440 };
    expect(
        editDeclaration(
            css,
            { selector: '.a', elementContext: stale as unknown as ElementContext },
            'color',
            'blue',
        ).effect,
    ).toBe('unknown');
});
test('element-relative callbacks cannot exclude document scope or slot selectors', () => {
    for (const selector of [
        ':scope .a',
        '::slotted(.a)',
        ':host(.a)',
        '.a:has(.child)',
        '.a:nth-child(2)',
    ]) {
        const css = selector + '{color:green!important}.a{color:red}';
        expect(
            editDeclaration(css, { selector: '.a', matchesSelector: () => false }, 'color', 'blue')
                .effect,
        ).toBe('unknown');
    }
});

function testHandle(id: string) {
    const node = {};
    return verifyRuntimeId(id, node, [node]);
}

function keyFor(css: string, classes: string[], state: SnapshotKey['state'] = 'base'): SnapshotKey {
    return {
        runtimeId: testHandle('a'),
        sourceId: 'source-a',
        documentId: 'frame/doc',
        domRevision: '1',
        treeScope: 'document',
        viewportWidth: 1440,
        classes,
        state,
        stylesheetRevision: stylesheetRevision([css]),
    };
}
test('snapshot validation includes document, DOM revision, selection, classes, viewport, state and ordered sources', () => {
    const css = '.a{color:red}';
    const key = keyFor(css, ['a']);
    const context = buildElementContext(prepareElementContext([css]), () => true, key);
    for (const change of [
        { runtimeId: testHandle('b') },
        { documentId: 'frame2' },
        { classes: ['a', 'x'] },
        { viewportWidth: 767 },
        { state: 'hover' as const },
        { domRevision: '2' },
        { treeScope: 'shadow' as const },
        { stylesheetRevision: stylesheetRevision(['.b{}']) },
    ]) {
        const edit = editDeclaration(
            css,
            { selector: '.a', elementContext: context, snapshotKey: { ...key, ...change } },
            'color',
            'blue',
        );
        expect(edit.effect).toBe('unknown');
        expect(edit.patch).not.toBeNull();
    }
    expect(
        editDeclaration(
            css + ' ',
            { selector: '.a', elementContext: context, snapshotKey: key },
            'color',
            'blue',
        ).effect,
    ).toBe('unknown');
    expect(
        editDeclaration(
            css,
            { selector: '.a', elementContext: context, snapshotKey: key, width: 767 },
            'color',
            'blue',
        ).effect,
    ).toBe('unknown');
    expect(
        stylesheetRevision([
            { path: 'a', source: css },
            { path: 'b', source: css },
        ]),
    ).not.toBe(
        stylesheetRevision([
            { path: 'b', source: css },
            { path: 'a', source: css },
        ]),
    );
});
test('required subject classes exclude impossible scope competitors', () => {
    const css = '.absent:has(.child){color:green!important}.a{color:red}';
    expect(
        editDeclaration(css, { selector: '.a', snapshotKey: keyFor(css, ['a']) }, 'color', 'blue')
            .effect,
    ).toBe('applies');
});
test('explicit document scope evidence can establish a competitor', () => {
    const css = ':scope .a{color:green!important}.a{color:red}';
    const snapshotKey = keyFor(css, ['a']);
    const elementContext = buildElementContext(
        prepareElementContext([css]),
        () => true,
        snapshotKey,
        (_path, s) => s === ':scope .a',
    );
    expect(
        editDeclaration(css, { selector: '.a', snapshotKey, elementContext }, 'color', 'blue')
            .effect,
    ).toBe('loses');
});

test('instances with one source id cannot share selector evidence', () => {
    const css = '.wrap .a{color:green!important}.a{color:red}';
    const plan = prepareElementContext([css]);
    const outside = {
        ...keyFor(css, ['a']),
        sourceId: 'button-source',
        runtimeId: testHandle('outside'),
    };
    const selected = { ...outside, runtimeId: testHandle('inside') };
    const elementContext = buildElementContext(plan, (selector) => selector === '.a', outside);
    const node = {};
    expect(verifyRuntimeId(null, node, [])).toBeNull();
    expect(verifyRuntimeId('duplicate', node, [node, {}])).toBeNull();
    expect(verifyRuntimeId('wrong', node, [{}])).toBeNull();
    for (const runtimeId of [selected.runtimeId, null]) {
        const snapshotKey = { ...selected, runtimeId };
        const edit = editDeclaration(
            css,
            { selector: '.a', snapshotKey, elementContext },
            'color',
            'blue',
        );
        expect(edit.effect).toBe('unknown');
        expect(edit.patch).not.toBeNull();
    }
    const fresh = buildElementContext(plan, () => true, selected);
    expect(
        editDeclaration(
            css,
            { selector: '.a', snapshotKey: selected, elementContext: fresh },
            'color',
            'blue',
        ).effect,
    ).toBe('loses');
});
