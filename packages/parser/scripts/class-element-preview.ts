import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright';

import type {
    buildElementContext,
    ContextState,
    SnapshotKey,
    verifyRuntimeId,
} from '../src/classes/element-context';

declare global {
    interface Window {
        classSnapshot: (element: Element, state: ContextState, revision: string) => SnapshotKey;
        classElementContext: typeof buildElementContext;
    }
}

// Execute the exact preload helper in the inspected document.
export async function installElementContext(page: Page) {
    const build = await Bun.build({
        entrypoints: [fileURLToPath(new URL('../src/classes/element-context.ts', import.meta.url))],
        target: 'browser',
    });
    if (!build.success) throw Error(build.logs.map((log) => log.message).join('\n'));
    const url =
        'data:text/javascript;base64,' +
        Buffer.from(await build.outputs[0]!.text()).toString('base64');
    await page.evaluate(async (src) => {
        const mod = (await import(src)) as {
            buildElementContext: typeof buildElementContext;
            verifyRuntimeId: typeof verifyRuntimeId;
        };
        window.classElementContext = mod.buildElementContext;
        const ids = new WeakMap<Node, string>();
        const nodes = new Map<string, Node>();
        let nextId = 0;
        function id(node: Node) {
            if (!ids.has(node)) {
                const handle = String(++nextId);
                ids.set(node, handle);
                nodes.set(handle, node);
            }
            return ids.get(node)!;
        }
        const observers = new WeakMap<Node, { epoch: number; observer: MutationObserver }>();
        function revision(root: Node) {
            let record = observers.get(root);
            if (!record) {
                const entry = {
                    epoch: 0,
                    observer: new MutationObserver(() => {
                        entry.epoch++;
                    }),
                };
                entry.observer.observe(root, {
                    attributes: true,
                    childList: true,
                    subtree: true,
                    characterData: true,
                });
                observers.set(root, entry);
                record = entry;
            }
            if (record.observer.takeRecords().length) record.epoch++;
            return id(root) + '/' + record.epoch;
        }
        const navigation = performance.timeOrigin + '-' + Math.random();
        window.classSnapshot = (el, state, stylesheetRevision) => {
            const doc = el.ownerDocument;
            const root = el.getRootNode();
            const treeScope = el.assignedSlot
                ? 'slotted'
                : root !== doc
                  ? 'shadow'
                  : el.shadowRoot
                    ? 'host'
                    : 'document';
            return {
                documentId: navigation + '/' + id(doc),
                runtimeId: mod.verifyRuntimeId(id(el), el, [nodes.get(id(el))!]),
                sourceId: el.getAttribute('data-oid'),
                classes: [...el.classList],
                viewportWidth: doc.defaultView!.innerWidth,
                state,
                stylesheetRevision,
                treeScope,
                domRevision: [doc, root, el.assignedSlot?.getRootNode(), el.shadowRoot]
                    .filter((n): n is Node => !!n)
                    .map(revision)
                    .join(','),
            };
        };
    }, url);
}
