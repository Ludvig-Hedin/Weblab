import { afterEach, expect, test } from "vitest";
import {
  observeStudioSelection,
  type StudioContextEngine,
} from "./studio-context";

import { studioStyles } from "./studio-preview";

const styles: HTMLStyleElement[] = [];
function addStyle(css: string) {
  const sheet = document.createElement("style");
  sheet.textContent = css;
  styles.push(sheet);
  document.head.append(sheet);
}
const helpers: StudioContextEngine = {
  buildElementContext: (_plan, matches, key) => ({
    key,
    matches: { ".outer .card": !!matches(".outer .card") },
    scopedMatches: {},
  }),
  prepareElementContext: (sources) => ({
    stylesheetRevision: JSON.stringify(sources),
  }),
  stylesheetRevision: (sources) => JSON.stringify(sources),
  verifyRuntimeId: (handle, selected, resolved) =>
    resolved.length === 1 && resolved[0] === selected ? handle : null,
};
const stops: (() => void)[] = [];
function capture(node: Element) {
  const observed = observeStudioSelection(
    helpers,
    node,
    studioStyles(node).sheets ?? []
  );
  if (!observed) {
    throw new Error("missing capture");
  }
  stops.push(observed.stop);
  return observed;
}
function fixtureNodes() {
  Object.defineProperty(document, "compatMode", {
    configurable: true,
    value: "CSS1Compat",
  });
  addStyle(".outer .card { display: flex; }");
  document.body.innerHTML =
    '<main class="outer"><div class="card" data-oid="same"></div><div class="card" data-oid="same"></div></main>';
  return document.querySelectorAll<HTMLElement>(".card");
}
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  document.body.replaceChildren();
  for (const s of styles.splice(0)) {
    s.remove();
  }
});

test("repeated source instances resolve different runtime handles and a replacement cannot inherit evidence", () => {
  const [a, b] = fixtureNodes();
  const first = capture(a);
  const second = capture(b);
  expect(first.context.key.sourceId).toBe(second.context.key.sourceId);
  expect(first.context.key.runtimeId).not.toBe(second.context.key.runtimeId);
  expect(first.current(b)).toBeUndefined();
  a.replaceWith(a.cloneNode(true));
  expect(first.current(a)).toBeUndefined();
});

test("Save reads pending mutations, the current classes and ordered sheets", () => {
  const [a] = fixtureNodes();
  const original = capture(a);
  expect(original.current(a)).toEqual(original.context.key);
  a.parentElement?.classList.remove("outer");
  a.classList.add("new");
  addStyle("p { display: block; }");
  const key = original.current(a);
  expect(key?.classes).toEqual(["card", "new"]);
  expect(key?.stylesheetRevision).not.toBe(
    original.context.key.stylesheetRevision
  );
  expect(key?.domRevision).not.toBe(original.context.key.domRevision);
});

test("post-save inspection reads the same live frame after the stylesheet changes", async () => {
  const [node, sibling] = fixtureNodes();
  const selection = capture(node);
  const change = { from: "flex", property: "display", to: "grid" };
  addStyle(".outer .card { display: grid; }");
  expect(await selection.checkApplied(node, change)).toBe("changed");
  expect(await selection.checkApplied(sibling, change)).toBeUndefined();
});

test("Save reads stylesheet bytes through the inspector's inline preview and refuses unrelated inline edits", () => {
  const [a] = fixtureNodes();
  const original = capture(a);
  expect(studioStyles(a).sheets).toHaveLength(1);
  a.style.display = "grid";
  const change = { from: "flex", property: "display", to: "grid" };
  expect(original.current(a, change)).toEqual(original.context.key);
  a.style.color = "red";
  expect(original.current(a, change)).toBeUndefined();
});

test("focus changes invalidate evidence and shadow selections cannot supply document snapshots", () => {
  const [a, b] = fixtureNodes();
  const original = capture(a);
  a.dispatchEvent(new Event("focusin", { bubbles: true }));
  expect(original.current(a)?.domRevision).not.toBe(
    original.context.key.domRevision
  );
  const shadow = b.attachShadow({ mode: "open" });
  const inner = document.createElement("span");
  shadow.append(inner);
  expect(observeStudioSelection(helpers, inner, [])).toBeUndefined();
});

test("capture belongs to the selected frame and Save reads its current viewport", () => {
  const [outer] = fixtureNodes();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!(doc && win)) {
    throw new Error("Fixture iframe did not load");
  }
  Object.defineProperty(doc, "compatMode", {
    configurable: true,
    value: "CSS1Compat",
  });
  const inner = doc.createElement("div");
  doc.body.append(inner);
  Object.defineProperty(win, "innerWidth", { configurable: true, value: 375 });
  const first = capture(inner);
  expect(first.context.key.viewportWidth).toBe(375);
  expect(first.context.key.documentId).not.toBe(
    capture(outer).context.key.documentId
  );
  Object.defineProperty(win, "innerWidth", { configurable: true, value: 768 });
  expect(first.current(inner)?.viewportWidth).toBe(768);
  frame.remove();
  expect(first.current(inner)).toBeUndefined();
});
