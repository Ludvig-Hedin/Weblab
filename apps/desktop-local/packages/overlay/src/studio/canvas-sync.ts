/**
 * Studio: keep the canvas showing what the site's files say.
 *
 * A direct save or an Undo changes a file and leaves the page to Next's hot
 * reload. That usually re-renders the frame, but not always: a missed reload,
 * or a page React reconciled around an editor preview, can leave the canvas
 * showing a block the file no longer has (or missing one it does). After each
 * save and each Undo, Studio compares the frame's elements with the HTML the
 * dev server renders for the same page right now. If they differ, it asks the
 * page's own router for a fresh render (no reload, no flash, no scroll jump),
 * then clears any editor preview left behind, and only as a last resort
 * reloads the frame.
 */

/** Never part of the page's visible structure. */
const SKIP_TAGS = new Set([
  "BASE",
  "LINK",
  "META",
  "NOSCRIPT",
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
  "TITLE",
]);

/** Markers of Studio's own previews of an added block. */
export const PREVIEW_MARK = "data-weblab-twins";
/** Studio's mark on a component instance's root. */
const COMPONENT_MARK = "data-weblab-component";
/** A code embed's own script may change what is inside it. */
const EMBED_MARK = "data-weblab-embed";
/** The editor's own nodes carry this class prefix. */
const EDITOR_PREFIX = "__airship";

/** How long the page must stay still before it is compared. */
const QUIET_MS = 600;
/** The longest a check waits for the page to settle. */
const SETTLE_MAX_MS = 8000;

function skipped(node: Element): boolean {
  if (SKIP_TAGS.has(node.tagName)) {
    return true;
  }
  // Custom elements are framework chrome (`nextjs-portal`,
  // `next-route-announcer`), and `hidden` holds streamed fragments that
  // the client moves into place.
  if (node.tagName.includes("-") || node.hasAttribute("hidden")) {
    return true;
  }
  return skippedEditorNode(node);
}

/**
 * Static JSX class tokens touched by this save. Compare only these tokens:
 * site scripts can legitimately add unrelated classes after hydration.
 */
const jsxSource = /\.[jt]sx$/;
const literalClass = /\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const whitespace = /\s+/;

function countLine(counts: Map<string, number>, line: string): void {
  const [sign] = line;
  if (sign !== "+" && sign !== "-") {
    return;
  }
  for (const [, double, single] of line.matchAll(literalClass)) {
    for (const token of (double ?? single ?? "")
      .split(whitespace)
      .filter(Boolean)) {
      counts.set(token, (counts.get(token) ?? 0) + (sign === "+" ? 1 : -1));
    }
  }
}

export function changedClasses(
  diffs: readonly { file: string; patch: string }[]
): Set<string> {
  const tokens = new Set<string>();
  for (const { file, patch } of diffs) {
    if (!jsxSource.test(file)) {
      continue;
    }
    const counts = new Map<string, number>();
    for (const line of patch.split("\n")) {
      countLine(counts, line);
    }
    for (const [token, count] of counts) {
      if (count) {
        tokens.add(token);
      }
    }
  }
  return tokens;
}

/**
 * The page's element outline: one `depth:tag` entry per element under `body`,
 * plus the component an instance root belongs to. Text and classes are left
 * out on purpose: client code may change them after
 * load, but it does not add or remove the blocks Studio writes.
 */
export function pageShape(
  body: Element | null,
  tracked?: ReadonlySet<string>
): string[] {
  const out: string[] = [];
  const walk = (parent: Element, depth: number): void => {
    for (const child of Array.from(parent.children)) {
      if (skipped(child)) {
        continue;
      }
      // A component instance's marker counts: Detach removes only that.
      const component = child.getAttribute(COMPONENT_MARK);
      const tag = child.tagName.toLowerCase();
      const base =
        component === null ? `${depth}:${tag}` : `${depth}:${tag}#${component}`;
      const classes = tracked?.size
        ? Array.from(child.classList)
            .filter((name) => tracked.has(name))
            .sort()
        : [];
      out.push(classes.length ? `${base} ${classes.join(" ")}` : base);
      if (!child.hasAttribute(EMBED_MARK)) {
        walk(child, depth + 1);
      }
    }
  };
  if (body) {
    walk(body, 0);
  }
  return out;
}

/** True when the two outlines match. */
export function sameShape(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry === b[i]);
}

/**
 * A carousel may add client-only siblings after hydration. During a class
 * save, matching tagged elements still prove the changed tokens are present.
 * Empty evidence must fall back to the full outline.
 */
export function matchesSavedShape(
  actual: string[],
  expected: string[],
  tracked?: ReadonlySet<string>
): boolean {
  if (sameShape(actual, expected)) {
    return true;
  }
  if (!tracked?.size) {
    return false;
  }
  const marked = (lines: string[]) =>
    lines.filter((line) => line.includes(" "));
  const wanted = marked(expected);
  return wanted.length > 0 && sameShape(marked(actual), wanted);
}

/**
 * Resolve once nothing under `body` has changed for `QUIET_MS`. Timed on the
 * editor's own clock: a timer started on the frame's window from here may
 * never fire.
 */
export function settled(doc: Document, signal: AbortSignal): Promise<void> {
  const view = doc.defaultView;
  return new Promise((resolve) => {
    if (!(view && doc.body)) {
      resolve();
      return;
    }
    let quiet = window.setTimeout(done, QUIET_MS);
    const cap = window.setTimeout(done, SETTLE_MAX_MS);
    const observer = new view.MutationObserver(() => {
      window.clearTimeout(quiet);
      quiet = window.setTimeout(done, QUIET_MS);
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    signal.addEventListener("abort", done);
    function done(): void {
      observer.disconnect();
      window.clearTimeout(quiet);
      window.clearTimeout(cap);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

/** What the dev server renders for this frame's page now. */
interface SavedClasses {
  after: string[];
  before: string[];
  imageSrc?: string;
}
async function serverBody(view: Window): Promise<HTMLElement | null> {
  try {
    const res = await view.fetch(view.location.href, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) {
      return null;
    }
    return new DOMParser().parseFromString(await res.text(), "text/html").body;
  } catch {
    return null;
  }
}
export async function serverShape(
  view: Window,
  tracked?: ReadonlySet<string>
): Promise<string[] | null> {
  const body = await serverBody(view);
  return body ? pageShape(body, tracked) : null;
}

function elementPosition(node: Element): string {
  const parts: string[] = [];
  let current: Element | null = node;
  while (current?.parentElement) {
    const peers = Array.from(current.parentElement.children).filter(
      (sibling) => sibling.tagName === current?.tagName
    );
    parts.push(`${current.tagName}#${current.id}:${peers.indexOf(current)}`);
    current = current.parentElement;
  }
  return parts.join("/");
}

/** A save in another window has no selected node in this one. Update it only
 * when both documents independently identify one element at the same position. */
export function alignServerClasses(
  live: Element,
  served: Element,
  updates: readonly SavedClasses[]
): void {
  for (const { before, after } of updates) {
    if (!(before.length && after.length)) {
      continue;
    }
    const originals = live.getElementsByClassName(before.join(" "));
    const saved = served.getElementsByClassName(after.join(" "));
    const target = saved.item(0);
    if (saved.length !== 1 || !target) {
      continue;
    }
    const src = target.localName === "img" && target.getAttribute("src");
    const candidates = Array.from(originals).filter(
      (node) =>
        !src || (node.localName === "img" && node.getAttribute("src") === src)
    );
    const [old] = candidates;
    if (
      candidates.length === 1 &&
      old &&
      elementPosition(old) === elementPosition(target)
    ) {
      applySavedClasses(old, before, after);
    }
  }
}

function awaitingSavedClasses(
  served: Element,
  updates: readonly SavedClasses[]
): boolean {
  return updates.some(
    ({ before, after }) =>
      before.length > 0 &&
      after.length > 0 &&
      after.some((name) => !before.includes(name)) &&
      !served.getElementsByClassName(after.join(" ")).length &&
      served.getElementsByClassName(before.join(" ")).length > 0
  );
}

async function readSavedBody(
  view: Window,
  updates: readonly SavedClasses[],
  signal?: AbortSignal
) {
  const first = await serverBody(view);
  if (!first || signal?.aborted || !awaitingSavedClasses(first, updates)) {
    return first;
  }
  // A dev server can answer an in-flight render with pre-save markup.
  // Read its next render before declaring the frame in sync.
  return serverBody(view);
}

function previewSavedImages(doc: Document, updates: readonly SavedClasses[]) {
  const previews: {
    node: Element;
    selector: string;
    change: SavedClasses;
  }[] = [];
  // A literal asset and its complete pre-save classes identify the edited
  // image while the dev server is still compiling its next HTML response.
  for (const change of updates) {
    const { before, after, imageSrc } = change;
    if (!(imageSrc && before.length)) {
      continue;
    }
    const selector = `img[src="${CSS.escape(imageSrc)}"]`;
    const matches = doc.querySelectorAll(selector);
    const [image] = matches;
    if (
      matches.length === 1 &&
      image &&
      before.every((token) => image.classList.contains(token))
    ) {
      applySavedClasses(image, before, after);
      previews.push({ change, node: image, selector });
    }
  }
  return previews;
}

export type ShapeReader = (view: Window) => Promise<string[] | null>;

/** Share the server response, but reconcile each frame against its own live DOM. */
export function sharedShapes(
  tracked?: ReadonlySet<string>,
  updates: readonly SavedClasses[] = [],
  signal?: AbortSignal
): ShapeReader {
  const seen = new Map<string, Promise<HTMLElement | null>>();
  return async (view) => {
    const key = view.location.href;
    const doc = view.document;
    const previews = previewSavedImages(doc, updates);
    let pending = seen.get(key);
    if (!pending) {
      pending = readSavedBody(view, updates, signal);
      seen.set(key, pending);
    }
    const served = await pending;
    if (
      !served ||
      signal?.aborted ||
      doc !== view.document ||
      key !== view.location.href
    ) {
      return null;
    }
    // Another open route can use the same asset in a different component.
    // Retract only our own delta when that route still serves the old image.
    for (const { node, selector, change } of previews) {
      const match = served.querySelector(selector);
      if (
        match &&
        change.before.every((name) => match.classList.contains(name)) &&
        !change.after.every((name) => match.classList.contains(name))
      ) {
        applySavedClasses(node, change.after, change.before);
      }
    }
    if (awaitingSavedClasses(served, updates)) {
      return null;
    }
    alignServerClasses(doc.body, served, updates);
    return pageShape(served, tracked);
  };
}

interface NextDevRouter {
  refresh?: () => void;
}

/** Next's App Router, which dev builds expose as `window.nd.router`. */
function routerOf(view: Window): NextDevRouter | null {
  const env = view as unknown as {
    next?: { router?: NextDevRouter };
    nd?: { router?: NextDevRouter };
  };
  return env.next?.router?.refresh ? env.next.router : (env.nd?.router ?? null);
}

export type SyncResult =
  | "in-sync"
  | "refreshed"
  | "previews-cleared"
  | "reloaded"
  | "skipped";

/**
 * Bring one frame in line with the server. Returns what it had to do.
 * `reload` is the last resort, and is given the frame so it can keep its
 * place on the page.
 */
export async function syncFrame(
  iframe: HTMLIFrameElement,
  signal: AbortSignal,
  reload: (iframe: HTMLIFrameElement) => void,
  shapes: ShapeReader = serverShape,
  tracked?: ReadonlySet<string>
): Promise<SyncResult> {
  const view = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!(view && doc?.body) || signal.aborted) {
    return "skipped";
  }
  // HMR or the save receipt may already have updated the frame. Compare the
  // shared server response before requesting another render for every frame.
  const router = routerOf(view);
  const want = tracked?.size
    ? await shapes(view)
    : (await Promise.all([settled(doc, signal), shapes(view)]))[1];
  if (!want || signal.aborted) {
    return "skipped";
  }
  if (matchesSavedShape(pageShape(doc.body, tracked), want, tracked)) {
    return "in-sync";
  }
  if (router?.refresh) {
    router.refresh();
    await settled(doc, signal);
    if (signal.aborted) {
      return "skipped";
    }
    if (matchesSavedShape(pageShape(doc.body, tracked), want, tracked)) {
      return "refreshed";
    }
  }
  const leftovers = doc.querySelectorAll(`[${PREVIEW_MARK}]`);
  for (const node of leftovers) {
    node.remove();
  }
  if (
    leftovers.length &&
    matchesSavedShape(pageShape(doc.body, tracked), want, tracked)
  ) {
    return "previews-cleared";
  }
  if (signal.aborted) {
    return "skipped";
  }
  reload(iframe);
  return "reloaded";
}

function skippedEditorNode(node: Element): boolean {
  const id = node.getAttribute("id") ?? "";
  return (
    id.startsWith(EDITOR_PREFIX) ||
    Array.from(node.classList).some((c) => c.startsWith(EDITOR_PREFIX))
  );
}

/** One page as the dev server renders it, at one moment. */
export interface PagePrint {
  href: string;
  print: string;
}

/**
 * The server's markup for this frame's page right now, without scripts and
 * styles. Two reads of an unchanged page give the same print; a save the
 * dev server picked up changes it (Next answers only once it has rebuilt).
 */
export async function pagePrint(view: Window): Promise<PagePrint | null> {
  try {
    const { href } = view.location;
    const res = await view.fetch(href, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) {
      return null;
    }
    const parsed = new DOMParser().parseFromString(
      await res.text(),
      "text/html"
    );
    for (const node of Array.from(parsed.body.querySelectorAll("*"))) {
      if (SKIP_TAGS.has(node.tagName)) {
        node.remove();
      }
    }
    return { href, print: parsed.body.innerHTML };
  } catch {
    return null;
  }
}

/**
 * True when the dev server still serves exactly what it served before a
 * save: it missed the save. A server that is still rebuilding answers after
 * the rebuild, so a slow one is not mistaken for a missed one.
 */
export async function serverMissed(
  view: Window,
  before: Promise<PagePrint | null> | null
): Promise<boolean> {
  const earlier = before ? await before : null;
  if (!earlier) {
    return false;
  }
  const now = await pagePrint(view);
  return Boolean(
    now && now.href === earlier.href && now.print === earlier.print
  );
}

/**
 * A saved Tailwind class can arrive before Next updates the frame's CSS.
 * Revalidate the actual local stylesheets in place, preserving their cascade
 * order. React keeps the same link nodes and the browser shares the response
 * across frames. Project assets and third-party styles are left alone.
 */
const refreshedCss = "data-weblab-refreshed-css";

// A cache-busted CSS request can still return the previous compilation. Look
// for the writer's actual selectors in the same local utility sheet before
// considering delivery complete. Leave unrelated bundles alone.
function sheetSelectors(sheet: CSSStyleSheet | null): Set<string> {
  const selectors = new Set<string>();
  function visit(rules: CSSRuleList) {
    for (const rule of rules) {
      if ("selectorText" in rule) {
        selectors.add((rule as CSSStyleRule).selectorText);
      }
      if ("cssRules" in rule) {
        visit((rule as CSSGroupingRule).cssRules);
      }
    }
  }
  try {
    if (sheet) {
      visit(sheet.cssRules);
    }
  } catch {
    // The browser may have detached this sheet during hot reload.
  }
  return selectors;
}

function watchImageUtilities(
  original: HTMLLinkElement,
  copy: HTMLLinkElement,
  updates: readonly SavedClasses[],
  url: URL,
  revision: string
) {
  const images = updates.filter(({ imageSrc }) => imageSrc);
  if (!images.length) {
    return;
  }
  const previous = sheetSelectors(original.sheet);
  const needed = new Set<string>();
  for (const { before, after } of images) {
    if (!before.some((name) => previous.has(`.${CSS.escape(name)}`))) {
      continue;
    }
    for (const name of after) {
      if (name.startsWith("[") && !before.includes(name)) {
        needed.add(`.${CSS.escape(name)}`);
      }
    }
  }
  if (!needed.size) {
    return;
  }
  let attempt = 0;
  copy.addEventListener("load", () => {
    const delivered = sheetSelectors(copy.sheet);
    attempt += 1;
    if (attempt > 5 || [...needed].every((name) => delivered.has(name))) {
      return;
    }
    window.setTimeout(
      () => {
        if (!copy.isConnected || copy.previousElementSibling !== original) {
          return;
        }
        url.searchParams.set("__weblab_css", `${revision}-${attempt}`);
        copy.href = url.href;
      },
      250 * 2 ** (attempt - 1)
    );
  });
}

export function refreshSavedStyles(
  doc: Document,
  revision: string,
  updates: readonly SavedClasses[] = []
): void {
  for (const original of doc.querySelectorAll<HTMLLinkElement>(
    `link[rel~="stylesheet"][href]:not([${refreshedCss}])`
  )) {
    const url = new URL(original.href, doc.baseURI);
    if (
      original.disabled ||
      url.origin !== doc.location.origin ||
      !url.pathname.startsWith("/_next/static/") ||
      !url.pathname.endsWith(".css")
    ) {
      continue;
    }

    // Turbopack looks up its link using the original href. Retain both the
    // node and its href. Replace the neighbouring refresh copy on each save.
    const previous = original.nextElementSibling;
    if (previous?.getAttribute(refreshedCss) === revision) {
      continue;
    }
    const copy = doc.createElement("link");
    copy.rel = "stylesheet";
    copy.media = original.media;
    copy.nonce = original.nonce;
    copy.integrity = original.integrity;
    if (original.crossOrigin !== null) {
      copy.crossOrigin = original.crossOrigin;
    }
    copy.setAttribute(refreshedCss, revision);
    url.searchParams.set("__weblab_css", revision);
    watchImageUtilities(original, copy, updates, url, revision);
    copy.href = url.href;
    if (previous?.hasAttribute(refreshedCss)) {
      previous.remove();
    }
    original.after(copy);
    const observer = new MutationObserver(() => {
      if (
        !(copy.isConnected && original.isConnected) ||
        copy.previousElementSibling !== original
      ) {
        observer.disconnect();
        copy.remove();
      }
    });
    if (original.parentNode) {
      observer.observe(original.parentNode, { childList: true });
    }
    copy.addEventListener(
      "error",
      () => {
        observer.disconnect();
        copy.remove();
      },
      { once: true }
    );
  }
}

/** Apply only the writer's confirmed class delta to the very node that requested it.
 * A framework replacement may already have landed. Never retarget another node. */
export function applySavedClasses(
  node: Element,
  before: string[],
  after: string[]
): void {
  if (!node.isConnected) {
    return;
  }
  const removed = before.filter((name) => !after.includes(name));
  const added = after.filter((name) => !before.includes(name));
  if (!removed.every((name) => node.classList.contains(name))) {
    return;
  }
  node.classList.remove(...removed);
  node.classList.add(...added);
}
