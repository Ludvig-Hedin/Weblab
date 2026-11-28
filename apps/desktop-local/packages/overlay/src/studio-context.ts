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
const snapshotStates: StudioSnapshot["state"][] = [
  "base",
  "hover",
  "focus-visible",
  "active",
  "current:aria-page",
  "current:webflow",
];
const stateSelectors: Partial<Record<StudioSnapshot["state"], string>> = {
  active: ":active",
  "current:aria-page": '[aria-current="page"]',
  "current:webflow": ".w--current",
  "focus-visible": ":focus-visible",
  hover: ":hover",
};
export function studioContextState(
  state: string | undefined,
  node: Element
): StudioSnapshot["state"] | undefined {
  if (!state || state === "default") {
    return "base";
  }
  if (state === "current") {
    return node.classList.contains("w--current")
      ? "current:webflow"
      : "current:aria-page";
  }
  const normalized = state.startsWith(":") ? state.slice(1) : state;
  return snapshotStates.find((candidate) => candidate === normalized);
}

async function checkComputedSave(
  node: Element,
  win: Window,
  key: StudioSnapshot,
  engine: StudioContextEngine,
  change: StyleChange
): Promise<"changed" | "unchanged" | undefined> {
  const selector = stateSelectors[key.state];
  const deadline = performance.now() + 1500;
  let unchanged = false;
  while (performance.now() < deadline) {
    if (
      !node.isConnected ||
      win.document !== node.ownerDocument ||
      win.innerWidth !== key.viewportWidth ||
      Array.from(node.classList).join(" ") !== key.classes.join(" ") ||
      (selector && !node.matches(selector))
    ) {
      return;
    }
    const { sheets } = studioStyles(node);
    if (
      sheets &&
      engine.stylesheetRevision(sourcesOf(sheets)) !== key.stylesheetRevision
    ) {
      const actual = win
        .getComputedStyle(node)
        .getPropertyValue(change.property)
        .trim();
      if (actual === change.to.trim()) {
        return "changed";
      }
      // Only report a mismatch we can prove from the browser's own previous
      // serialized value. Equivalent CSS expressions can serialize differently.
      unchanged = Boolean(actual) && actual === change.from.trim();
    } else {
      unchanged = false;
    }
    // biome-ignore lint/performance/noAwaitInLoops: CSS delivery and transitions can finish after Save returns.
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  return unchanged ? "unchanged" : undefined;
}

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
  selectedState: StudioSnapshot["state"] | "default" | "current" = "base"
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
  const keyState = studioContextState(selectedState, node) ?? "base";
  const states = snapshotStates;
  const plan = engine.prepareElementContext(sources, states);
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
    const matches = (selector: string) => {
      const value = answers.get(selector) ?? node.matches(selector);
      answers.set(selector, value);
      return value;
    };
    const contexts = states.map((state) =>
      engine.buildElementContext(plan, matches, { ...key, state })
    );
    const context = contexts.find((item) => item.key.state === keyState);
    if (!context) {
      stop();
      return;
    }
    return {
      checkApplied(selected: Element, change: StyleChange, state = keyState) {
        if (selected === node) {
          return checkComputedSave(
            node,
            win,
            { ...key, state },
            engine,
            change
          );
        }
      },
      context,
      contexts,
      current(selected: Element, change?: StyleChange, state = keyState) {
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
          const current = keyFor(
            selected,
            engine.stylesheetRevision(sourcesOf(activeSheets))
          );
          return current && { ...current, state };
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
