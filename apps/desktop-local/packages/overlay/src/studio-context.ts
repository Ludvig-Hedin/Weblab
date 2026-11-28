import type {
  StudioElementContext,
  StudioSnapshot,
  StyleChange,
} from "@airship/protocol";
import { ownerWindow } from "./realm";
import { studioStyles } from "./studio-preview";

interface Sheet {
  css: string;
  path?: string;
}
type Sources = { path: string; source: string }[];
interface Plan {
  stylesheetRevision: string;
}
export interface StudioContextEngine {
  buildElementContext: (
    plan: Plan,
    matches: (selector: string) => boolean | undefined,
    key: StudioSnapshot
  ) => StudioElementContext;
  prepareElementContext: (
    sources: Sources,
    states: StudioSnapshot["state"][]
  ) => Plan;
  stylesheetRevision: (sources: Sources) => string;
  verifyRuntimeId: (
    handle: string,
    selected: Element,
    resolved: Element[]
  ) => string | null;
}

const asset = "/__airship/studio-context.mjs";
export function loadStudioContext(): Promise<StudioContextEngine> {
  return import(/* @vite-ignore */ asset);
}

const documentIds = new WeakMap<Document, string>();
const elementIds = new WeakMap<Element, string>();
// A handle identifies the actual object held by the picker. No attribute is
// written to user markup. Only active captures need a reverse lookup.
const live = new Map<string, Element>();
function idFor<T extends object>(map: WeakMap<T, string>, object: T) {
  let id = map.get(object);
  if (!id) {
    id = crypto.randomUUID();
    map.set(object, id);
  }
  return id;
}

function sourcesOf(sheets: Sheet[]) {
  return sheets.map((sheet, i) => ({
    path: sheet.path ?? `stylesheet ${i + 1}`,
    source: sheet.css,
  }));
}

function matchesPreview(node: Element, change?: StyleChange) {
  if (!node.hasAttribute("style")) {
    return true;
  }
  if (!change) {
    return false;
  }
  const expected = node.ownerDocument.createElement("span").style;
  expected.setProperty(change.property, change.to);
  return (
    !!expected.length &&
    (node as HTMLElement).style.cssText === expected.cssText
  );
}

export function observeStudioSelection(
  engine: StudioContextEngine,
  node: Element,
  sheets: Sheet[],
  state: StudioSnapshot["state"] | "default" | "current" = "base"
) {
  const doc = node.ownerDocument;
  const win = ownerWindow(node);
  if (
    !(win && node.isConnected) ||
    node.hasAttribute("style") ||
    doc.compatMode !== "CSS1Compat" ||
    node.getRootNode() !== doc ||
    node.assignedSlot ||
    node.shadowRoot ||
    node.localName.includes("-")
  ) {
    return;
  }
  const frame = win.frameElement;
  const sources = sourcesOf(sheets);
  if (new Set(sources.map((s) => s.path)).size !== sources.length) {
    return;
  }
  const contextState = state === "current" ? "current:aria" : state;
  const keyState = contextState === "default" ? "base" : contextState;
  const plan = engine.prepareElementContext(sources, [keyState]);
  const handle = idFor(elementIds, node);
  live.set(handle, node);
  const generation = crypto.randomUUID();
  let revision = 0;
  const invalidate = () => {
    revision += 1;
  };
  // A change to the inspector's own inline preview is revalidated at Save.
  // Every other observed mutation invalidates the snapshot immediately.
  const mutations = (records: MutationRecord[]) => {
    if (
      records.some(
        (r) =>
          !(
            r.target === node &&
            r.type === "attributes" &&
            r.attributeName === "style"
          )
      )
    ) {
      invalidate();
    }
  };
  const observer = new win.MutationObserver(mutations);
  observer.observe(doc, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  const lifecycle = new win.AbortController();
  for (const event of [
    "input",
    "change",
    "focusin",
    "focusout",
    "slotchange",
    "toggle",
  ]) {
    doc.addEventListener(event, invalidate, {
      capture: true,
      signal: lifecycle.signal,
    });
  }
  const stop = () => {
    lifecycle.abort();
    observer.disconnect();
    live.delete(handle);
  };
  const keyFor = (
    selected: Element,
    digest: string
  ): StudioSnapshot | undefined => {
    mutations(observer.takeRecords());
    const resolved = live.get(handle);
    const runtimeId = engine.verifyRuntimeId(
      handle,
      selected,
      resolved?.isConnected && resolved.ownerDocument === doc ? [resolved] : []
    );
    if (
      !runtimeId ||
      win.document !== doc ||
      (frame &&
        (!frame.isConnected ||
          (frame as HTMLIFrameElement).contentDocument !== doc)) ||
      selected.getRootNode() !== doc ||
      selected.assignedSlot ||
      selected.shadowRoot ||
      !win.innerWidth
    ) {
      return;
    }
    return {
      classes: Array.from(selected.classList),
      documentId: idFor(documentIds, doc),
      domRevision: `${generation}/${revision}`,
      runtimeId,
      sourceId: selected.getAttribute("data-oid"),
      state: keyState,
      stylesheetRevision: digest,
      treeScope: "document",
      viewportWidth: win.innerWidth,
    };
  };
  try {
    const key = keyFor(node, plan.stylesheetRevision);
    if (!key) {
      stop();
      return;
    }
    // Re-read each actual DOM test at Save as well. Programmatic form-state
    // changes need not dispatch events; style-attribute selectors may change
    // even for the inspector's own preview.
    const answers = new Map<string, boolean>();
    const context = engine.buildElementContext(
      plan,
      (selector) => {
        const value = node.matches(selector);
        answers.set(selector, value);
        return value;
      },
      key
    );
    return {
      context,
      current(selected: Element, change?: StyleChange) {
        try {
          if (!matchesPreview(selected, change)) {
            return;
          }
          const activeSheets = studioStyles(selected, true).sheets;
          if (!activeSheets) {
            return;
          }
          for (const [selector, value] of answers) {
            if (selected.matches(selector) !== value) {
              invalidate();
              break;
            }
          }
          return keyFor(
            selected,
            engine.stylesheetRevision(sourcesOf(activeSheets))
          );
        } catch {
          /* A detached frame or unreadable selector leaves the effect unknown. */
        }
      },
      stop,
    };
  } catch (err) {
    stop();
    throw err;
  }
}
