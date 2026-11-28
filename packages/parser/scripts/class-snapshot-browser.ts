import assert from 'node:assert/strict';
import type { Browser } from 'playwright';

import type { CascadeSheet } from '../src/classes';
import { applyPatch, editDeclaration, prepareElementContext } from '../src/classes';
import { installElementContext } from './class-element-preview';

export async function snapshotProbes(browser: Browser) {
    const shapes = [
        'wrong-element',
        'shared-source-id',
        'class-change',
        'viewport-change',
        'ancestor-change',
        'stylesheet-change',
        'document-scope',
        'slotted',
        'host',
        'has',
        'nth-sibling',
        'absent-required-class',
        'shadow-boundary',
        'outside-shadow',
    ] as const;
    const outcomes = [];
    for (const shape of shapes) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 700 } });
        try {
            const selectors = {
                'wrong-element': '.wrap .a',
                'shared-source-id': '.wrap .a',
                'class-change': '.a.extra',
                'viewport-change': '.a.compact',
                'ancestor-change': '.wrap .a',
                'stylesheet-change': '.a.live',
                'document-scope': ':scope .a',
                slotted: 'slot.special::slotted(.a)',
                host: ':host(.a)',
                has: '.a:has(.child)',
                'nth-sibling': '.a:nth-child(2)',
                'absent-required-class': '.absent:has(.child)',
                'shadow-boundary': '.a',
                'outside-shadow': '.a',
            };
            const shadow = ['slotted', 'host', 'shadow-boundary', 'outside-shadow'].includes(shape);
            const stale = [
                'wrong-element',
                'shared-source-id',
                'class-change',
                'viewport-change',
                'ancestor-change',
                'stylesheet-change',
            ].includes(shape);
            const override = selectors[shape] + '{color:green!important}';
            const base = '.a{color:red}';
            const original = shadow ? base : override + base;
            const docCss = shape === 'stylesheet-change' ? base : original;
            const shadowCss = shape === 'shadow-boundary' ? base : override;
            // The document important rule cannot style the shadow-internal button.
            const documentSource = shape === 'shadow-boundary' ? override : docCss;
            const authored = shape === 'shadow-boundary' ? shadowCss : original;
            const sheets: CascadeSheet[] | undefined = shadow
                ? shape === 'shadow-boundary'
                    ? [
                          { path: 'doc', source: documentSource },
                          { path: 'shadow', tree: 'shadow' as const, edited: true },
                      ]
                    : [
                          { path: 'doc', edited: true },
                          { path: 'shadow', tree: 'shadow' as const, source: shadowCss },
                      ]
                : undefined;
            const sources = shadow
                ? [
                      { path: 'doc', source: documentSource },
                      { path: 'shadow', tree: 'shadow' as const, source: shadowCss },
                  ]
                : [docCss];
            const plan = prepareElementContext(sources);
            await page.setContent(
                '<!doctype html><style id="doc"></style><div id="outside" class="a"></div><section><i></i><div id="chosen" class="a"><span class="child"></span></div></section>',
            );
            await installElementContext(page);
            await page.evaluate(
                ({ shape, documentSource, shadowCss, shadow }) => {
                    document.querySelector('#doc')!.textContent = documentSource;
                    const el = document.querySelector('#chosen')!;
                    if (shape === 'shared-source-id') {
                        el.setAttribute('data-oid', 'repeated-component');
                        document
                            .querySelector('#outside')!
                            .setAttribute('data-oid', 'repeated-component');
                    }
                    if (shape === 'wrong-element' || shape === 'shared-source-id')
                        el.parentElement!.className = 'wrap';
                    if (shape === 'stylesheet-change') el.classList.add('live');
                    if (shadow) {
                        const host =
                            shape === 'outside-shadow'
                                ? document.querySelector('#outside')!
                                : shape === 'host'
                                  ? el
                                  : el.parentElement!;
                        const root = host.attachShadow({ mode: 'open' });
                        root.innerHTML = '<style></style><slot class="special"></slot>';
                        root.querySelector('style')!.textContent = shadowCss;
                        if (shape === 'shadow-boundary') root.append(el);
                    }
                },
                { shape, documentSource, shadowCss, shadow },
            );
            const capture = async (before: boolean, queries: typeof plan) =>
                page.evaluate(
                    ({ shape, before, queries }) => {
                        const el =
                            shape === 'shadow-boundary'
                                ? document
                                      .querySelector('section')!
                                      .shadowRoot!.querySelector('#chosen')!
                                : document.querySelector(
                                      before &&
                                          (shape === 'wrong-element' ||
                                              shape === 'shared-source-id')
                                          ? '#outside'
                                          : '#chosen',
                                  )!;
                        const key = window.classSnapshot(el, 'base', queries.stylesheetRevision);
                        return window.classElementContext(queries, (s) => el.matches(s), key);
                    },
                    { shape, before, queries },
                );
            const captured = await capture(true, plan);
            if (shape === 'viewport-change')
                await page.setViewportSize({ width: 767, height: 700 });
            await page.evaluate(
                ({ shape, original }) => {
                    const el = document.querySelector('#chosen');
                    if (shape === 'ancestor-change') el!.parentElement!.className = 'wrap';
                    if (shape === 'class-change') el!.classList.add('extra');
                    if (shape === 'viewport-change' && innerWidth === 767)
                        el!.classList.add('compact');
                    if (shape === 'stylesheet-change')
                        document.querySelector('#doc')!.textContent = original;
                },
                { shape, original },
            );
            const currentPlan =
                shape === 'stylesheet-change' ? prepareElementContext([original]) : plan;
            const snapshotKey = await page.evaluate(
                ({ shape, revision }) => {
                    const el =
                        shape === 'shadow-boundary'
                            ? document
                                  .querySelector('section')!
                                  .shadowRoot!.querySelector('#chosen')!
                            : document.querySelector('#chosen')!;
                    return window.classSnapshot(el, 'base', revision);
                },
                { shape, revision: currentPlan.stylesheetRevision },
            );
            if (shape === 'shared-source-id') {
                assert.equal(snapshotKey.sourceId, 'repeated-component');
                assert.notEqual(captured.key.runtimeId, snapshotKey.runtimeId);
                assert.deepEqual(
                    { ...captured.key, runtimeId: snapshotKey.runtimeId },
                    snapshotKey,
                );
            }
            const target = { selector: '.a', snapshotKey, stylesheets: sheets };
            const result = editDeclaration(
                authored,
                { ...target, elementContext: captured },
                'color',
                'blue',
            );
            assert.equal(
                result.effect,
                shape === 'absent-required-class' ? 'applies' : 'unknown',
                shape,
            );
            const fresh = editDeclaration(
                authored,
                { ...target, elementContext: await capture(false, currentPlan) },
                'color',
                'blue',
            );
            assert.equal(
                fresh.effect,
                stale ? 'loses' : shape === 'absent-required-class' ? 'applies' : 'unknown',
                shape + ' fresh',
            );
            if (['document-scope', 'has', 'nth-sibling'].includes(shape)) {
                const verified = await page.evaluate(
                    ({ plan, key }) => {
                        const el = document.querySelector('#chosen')!;
                        return window.classElementContext(
                            plan,
                            (s) => el.matches(s),
                            key,
                            (_path, s) => [...el.ownerDocument.querySelectorAll(s)].includes(el),
                        );
                    },
                    { plan: currentPlan, key: snapshotKey },
                );
                assert.equal(
                    editDeclaration(
                        authored,
                        { ...target, elementContext: verified },
                        'color',
                        'blue',
                    ).effect,
                    'loses',
                    shape + ' verified',
                );
            }
            const actual = await page.evaluate(
                ({ shape, css }) => {
                    const el =
                        shape === 'shadow-boundary'
                            ? document
                                  .querySelector('section')!
                                  .shadowRoot!.querySelector('#chosen')!
                            : document.querySelector('#chosen')!;
                    const style =
                        shape === 'shadow-boundary'
                            ? (el.getRootNode() as ShadowRoot).querySelector('style')!
                            : document.querySelector('#doc')!;
                    style.textContent = css;
                    return getComputedStyle(el).color;
                },
                { shape, css: applyPatch(authored, result.patch) },
            );
            assert.equal(
                actual,
                shape === 'shadow-boundary' ||
                    shape === 'outside-shadow' ||
                    shape === 'absent-required-class'
                    ? 'rgb(0, 0, 255)'
                    : 'rgb(0, 128, 0)',
                shape,
            );
            outcomes.push({ shape, context: result.effect, fresh: fresh.effect, actual });
        } finally {
            await page.close();
        }
    }
    return outcomes;
}
