import type { StudioTextReceipt } from "@airship/protocol";

import type { FrameAgent } from "../frame-agent";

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
      redirect: "error",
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

// A URL identifies an asset, not its instance. Reused assets must also
// occupy the same authored position in this route's two documents.
function imageMatches(live: Element, served: Element, update: SavedClasses) {
  const images = (body: Element) =>
    Array.from(body.getElementsByTagName("img")).filter(
      (node) => node.getAttribute("src") === update.imageSrc
    );
  const old = images(live);
  const fresh = images(served);
  return old.flatMap((node) => {
    const applied = hasSavedDelta(node, update);
    if (
      !(applied || update.before.every((name) => node.classList.contains(name)))
    ) {
      return [];
    }
    const position = elementPosition(node);
    const target = fresh.find((other) => elementPosition(other) === position);
    return [
      {
        node,
        applied,
        identified: !!target,
        confirmed: !!target && hasSavedDelta(target, update),
      },
    ];
  });
}

function hasSavedDelta(node: Element, { before, after }: SavedClasses) {
  return (
    after.every((name) => node.classList.contains(name)) &&
    before.every(
      (name) => after.includes(name) || !node.classList.contains(name)
    )
  );
}

function savedNodes(body: Element, update: SavedClasses) {
  return Array.from(body.getElementsByClassName(update.after.join(" "))).filter(
    (node) => hasSavedDelta(node, update)
  );
}

function alignClassUpdate(
  live: Element,
  served: Element,
  update: SavedClasses
) {
  const saved = savedNodes(served, update);
  const [target] = saved;
  if (!target) {
    return true;
  }
  const positions = new Set(savedNodes(live, update).map(elementPosition));
  if (saved.every((node) => positions.has(elementPosition(node)))) {
    return true;
  }
  const src = target.localName === "img" && target.getAttribute("src");
  const candidates = Array.from(
    live.getElementsByClassName(update.before.join(" "))
  ).filter(
    (node) =>
      !src || (node.localName === "img" && node.getAttribute("src") === src)
  );
  const [old] = candidates;
  if (
    saved.length !== 1 ||
    candidates.length !== 1 ||
    !old ||
    elementPosition(old) !== elementPosition(target)
  ) {
    return false;
  }
  applySavedClasses(old, update.before, update.after);
  return true;
}

/** A save in another window has no selected node in this one. Update it only
 * when both documents independently identify one element at the same position. */
export function alignServerClasses(
  live: Element,
  served: Element,
  updates: readonly SavedClasses[]
): boolean {
  let aligned = true;
  for (const update of updates) {
    const { before, after, imageSrc } = update;
    if (!(before.length && after.length)) {
      continue;
    }
    if (imageSrc) {
      for (const { node, confirmed } of imageMatches(live, served, update)) {
        if (confirmed) {
          applySavedClasses(node, before, after);
        }
      }
      continue;
    }
    if (!alignClassUpdate(live, served, update)) {
      aligned = false;
    }
  }
  return aligned;
}

function awaitingSavedClasses(
  live: Element,
  served: Element,
  updates: readonly SavedClasses[]
): boolean {
  return updates.some((update) => {
    if (update.imageSrc) {
      const pairs = imageMatches(live, served, update);
      const pending = pairs.filter(({ applied }) => !applied);
      return (
        pairs.some(({ applied, confirmed }) => applied && !confirmed) ||
        (pending.length > 0 && !pending.some(({ confirmed }) => confirmed))
      );
    }
    const { before, after } = update;
    return (
      before.length > 0 &&
      after.length > 0 &&
      !savedNodes(served, update).length &&
      served.getElementsByClassName(before.join(" ")).length > 0
    );
  });
}

interface HostFiber {
  tag: number;
  alternate?: HostFiber;
  key: string | null;
  memoizedProps: Record<string, unknown> | null;
  return: HostFiber | null;
  stateNode?: unknown;
}

function committedLabel(node: Element) {
  // React DOM publishes current host props on commit. Studio edits the DOM
  // only. A matching textContent can never substitute for this evidence.
  const fiberKey = Object.keys(node).find((key) =>
    key.startsWith("__reactFiber$")
  );
  if (!fiberKey) return null;
  const props = Reflect.get(
    node,
    fiberKey.replace("__reactFiber$", "__reactProps$")
  );
  const host: HostFiber | undefined = Reflect.get(node, fiberKey);
  if (!host || host.stateNode !== node || typeof props?.children !== "string") {
    return null;
  }
  const current = [host, host.alternate].find(
    (fiber) => fiber && fiber.memoizedProps === props
  );
  if (!current) {
    return null;
  }
  const owners = [];
  for (let fiber: HostFiber | null = current; fiber; fiber = fiber.return) {
    // A keyed slot can be reused with a different record in its props.
    if (
      !fiber.return &&
      (fiber.tag !== 3 ||
        (fiber.stateNode as { current?: HostFiber })?.current !== fiber)
    )
      return null;
    const fields =
      fiber.key == null || fiber.tag === 7
        ? []
        : Object.entries(fiber.memoizedProps ?? {}).filter(
            ([name]) => name !== "children"
          );
    owners.push({ fiber: new WeakRef(fiber), key: fiber.key, fields });
  }
  return { text: props.children as string, owners };
}

type Render = NonNullable<ReturnType<typeof committedLabel>>;
interface TextOrigin {
  href: string;
  node: WeakRef<Element>;
  render: Render;
  preview: boolean;
  verified?: string;
}
export type TextOrigins = WeakMap<Document, Promise<TextOrigin | null>>;
export type CanvasTextUpdate = StudioTextReceipt & {
  origins?: TextOrigins;
  undo?: boolean;
};

function sameOwners(a: Render, b: Render): boolean {
  return (
    a.owners.length === b.owners.length &&
    a.owners.every((owner, i) => {
      const current = b.owners[i];
      const fiber = owner.fiber.deref();
      const next = current?.fiber.deref();
      return (
        !!fiber &&
        !!next &&
        (next === fiber || next.alternate === fiber) &&
        current.key === owner.key &&
        current.fields.length === owner.fields.length &&
        owner.fields.every(([key, value]) =>
          current.fields.some(
            ([name, other]) => key === name && Object.is(value, other)
          )
        )
      );
    })
  );
}

async function onlyMappedNode(
  doc: Document,
  source: StudioTextReceipt["source"]
) {
  const resolve = (
    doc.defaultView as (Window & { __airshipFrame?: FrameAgent }) | null
  )?.__airshipFrame?.elementSource;
  const body = doc.body;
  if (!resolve || !source?.file || !source.line || !body) {
    return null;
  }
  const elements = body.getElementsByTagName("*");
  const nodes = Array.from(elements);
  const locations = await Promise.all(nodes.map((el) => resolve(el))).catch(
    () => null
  );
  if (
    !locations ||
    doc.body !== body ||
    elements.length !== nodes.length ||
    !nodes.every((el) => body.contains(el))
  ) {
    return null;
  }
  const mapped = nodes.filter((_, i) => {
    const loc = locations[i];
    return (
      loc?.file === source.file &&
      loc.line === source.line &&
      (source.column === undefined || loc.column === source.column)
    );
  });
  return mapped.length === 1 ? mapped[0] : null;
}

/** Capture identities synchronously at edit entry, before an asynchronous
 * source lookup or a React commit can repurpose a slot in any preview. */
export function captureTextOrigins(
  node: Element,
  source: StudioTextReceipt["source"],
  frames: readonly HTMLIFrameElement[] = []
): TextOrigins {
  const origins: TextOrigins = new WeakMap();
  const documents = new Set([
    node.ownerDocument,
    ...frames.map((frame) => frame.contentDocument),
  ]);
  for (const doc of documents) {
    if (!doc?.body) {
      continue;
    }
    const preview = doc === node.ownerDocument;
    const href = doc.location.href;
    const candidates = preview
      ? [node]
      : Array.from(doc.getElementsByTagName(node.localName));
    const renders = new Map(candidates.map((el) => [el, committedLabel(el)]));
    origins.set(
      doc,
      onlyMappedNode(doc, source)
        .then((mapped) => {
          const render = mapped && renders.get(mapped);
          return mapped && render
            ? { href, node: new WeakRef(mapped), render, preview }
            : null;
        })
        .catch(() => null)
    );
  }
  return origins;
}

/** Only a transition from the old framework value during this save counts.
 * Recheck the identities captured at edit entry before dispatching the write. */
export function armTextOrigins(
  origins: TextOrigins | undefined,
  frames: readonly HTMLIFrameElement[],
  before: string
) {
  const armed: TextOrigins = new WeakMap();
  for (const frame of frames) {
    const doc = frame.contentDocument;
    const pending = doc && origins?.get(doc);
    if (!doc || !pending) continue;
    armed.set(
      doc,
      pending.then((origin) => {
        const node = origin?.node.deref();
        const current = node && committedLabel(node);
        return origin &&
          current &&
          current.text === before &&
          origin.render.text === before &&
          sameOwners(origin.render, current)
          ? origin
          : null;
      })
    );
  }
  return armed;
}

export type ShapeReader = (view: Window) => Promise<string[] | "reload" | null>;

/** Share the server response, but reconcile each frame against its own live DOM. */
export function sharedShapes(
  tracked?: ReadonlySet<string>,
  updates: readonly SavedClasses[] = [],
  signal?: AbortSignal
): ShapeReader {
  const seen = new Map<string, Promise<HTMLElement | null>>();
  const retries = new Map<string, Promise<HTMLElement | null>>();
  function request(cache: typeof seen, key: string, view: Window) {
    const existing = cache.get(key);
    if (existing) {
      return existing;
    }
    const pending = serverBody(view);
    cache.set(key, pending);
    return pending;
  }
  return async (view) => {
    const key = view.location.href;
    const doc = view.document;
    let served = await request(seen, key, view);
    if (
      served &&
      !signal?.aborted &&
      awaitingSavedClasses(doc.body, served, updates)
    ) {
      served = await request(retries, key, view);
    }
    if (
      !served ||
      signal?.aborted ||
      doc !== view.document ||
      key !== view.location.href
    ) {
      return null;
    }
    if (
      updates.some(
        (update) =>
          update.imageSrc &&
          imageMatches(doc.body, served, update).some(
            (pair) => !pair.identified
          )
      )
    ) {
      return "reload";
    }
    if (awaitingSavedClasses(doc.body, served, updates)) {
      return null;
    }
    if (!alignServerClasses(doc.body, served, updates)) {
      return "reload";
    }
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
  | "not verified"
  | "skipped";

export async function syncTextFrame(
  iframe: HTMLIFrameElement,
  signal: AbortSignal,
  reload: (iframe: HTMLIFrameElement) => boolean | undefined,
  texts: readonly CanvasTextUpdate[],
  checkOnly = false
): Promise<"in-sync" | "not verified"> {
  const doc = iframe.contentDocument;
  if (!doc?.body || signal.aborted) {
    return "not verified";
  }
  const origins = await Promise.all(
    texts.map((text) => text.origins?.get(doc))
  );
  // Relinquish this frame's optimistic preview if React has yet to commit.
  // Leave newer edits, peer previews, and replaced or repurposed nodes alone.
  if (!checkOnly && !signal.aborted && iframe.contentDocument === doc) {
    texts.forEach((text, i) => {
      const origin = origins[i];
      const node = origin?.node.deref();
      const current = node && committedLabel(node);
      if (
        !text.undo &&
        origin?.preview &&
        node &&
        current &&
        sameOwners(origin.render, current) &&
        origin.render.text === text.before &&
        current.text === text.before &&
        node.textContent === text.after &&
        node.childNodes.length === 1 &&
        node.firstChild?.nodeType === Node.TEXT_NODE
      ) {
        node.firstChild.nodeValue = text.before;
      }
    });
  }
  await settled(doc, signal);
  const mapped = await Promise.all(
    texts.map((text) => onlyMappedNode(doc, text.source))
  );
  const verified =
    texts.length > 0 &&
    texts.every((text, i) => {
      const origin = origins[i];
      const node = origin?.node.deref();
      const current = node && committedLabel(node);
      return (
        origin &&
        node &&
        current &&
        sameOwners(origin.render, current) &&
        (text.undo ? origin.verified : origin.render.text) === text.before &&
        text.before !== text.after &&
        current.text === text.after &&
        mapped[i] === node &&
        origin.href === doc.location.href &&
        doc.body.contains(node) &&
        node.localName === text.tagName.toLowerCase() &&
        !node.childElementCount &&
        node.textContent === text.after
      );
    });
  if (signal.aborted || iframe.contentDocument !== doc || !iframe.isConnected) {
    return "not verified";
  }
  if (verified) {
    texts.forEach((text, i) => {
      const origin = origins[i];
      if (origin && !text.undo) origin.verified = text.after;
    });
    return "in-sync";
  }
  reload(iframe);
  return "not verified";
}

/**
 * Bring one frame in line with the server. Returns what it had to do.
 * `reload` is the last resort, and is given the frame so it can keep its
 * place on the page.
 */
export async function syncFrame(
  iframe: HTMLIFrameElement,
  signal: AbortSignal,
  reload: (iframe: HTMLIFrameElement) => boolean | undefined,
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
  const reloadFrame = (): SyncResult =>
    reload(iframe) === false ? "skipped" : "reloaded";
  if (want === "reload") {
    return reloadFrame();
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
  return reloadFrame();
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
const localSheets = `link[rel~="stylesheet"][href]:not([${refreshedCss}])`;
interface SheetBaseline {
  link: HTMLLinkElement;
  authored: string | null;
  includeUtilities: boolean;
}
type SheetHistory = Map<string, SheetBaseline>;
const sheetHistories = new WeakMap<Document, Map<string, SheetHistory>>();
interface FrameSheets {
  active?: HTMLLinkElement;
  pending?: HTMLLinkElement;
  copies: Set<HTMLLinkElement>;
}
const refreshedSheets = new WeakMap<HTMLLinkElement, FrameSheets>();
const startingSheets = new WeakMap<
  Document,
  {
    revision: string;
    content: Map<string, { all: string | null; authored: string | null }>;
  }
>();

function localSheetUrl(original: HTMLLinkElement) {
  const doc = original.ownerDocument;
  const url = new URL(original.href, doc.baseURI);
  return url.origin === doc.location.origin &&
    url.pathname.startsWith("/_next/static/") &&
    url.pathname.endsWith(".css")
    ? url
    : null;
}

// Remember what the frame showed before the write, even if Next replaces
// its link before the save receipt arrives. Keep only the pending job here.
export function noteStartingStyles(doc: Document, revision: string): void {
  const content = new Map<
    string,
    { all: string | null; authored: string | null }
  >();
  for (const original of doc.querySelectorAll<HTMLLinkElement>(localSheets)) {
    const url = localSheetUrl(original);
    if (!url) {
      continue;
    }
    const link = refreshedSheets.get(original)?.active ?? original;
    content.set(url.pathname, {
      all: sheetContent(link, true),
      authored: sheetContent(link, false),
    });
  }
  startingSheets.set(doc, { revision, content });
}

// Tailwind may retain generated utilities after their JSX classes disappear.
// Authored declarations (including nested conditions) must return to their
// pre-save content. CSS-only edits also verify the utilities layer itself.
function sheetContent(
  link: HTMLLinkElement,
  includeUtilities: boolean
): string | null {
  try {
    if (!link.sheet) {
      return null;
    }
    return Array.from(link.sheet.cssRules)
      .filter(
        (rule) =>
          includeUtilities ||
          rule.constructor.name !== "CSSLayerBlockRule" ||
          (rule as CSSLayerBlockRule).name !== "utilities"
      )
      .map((rule) => rule.cssText)
      .join("\n");
  } catch {
    return null;
  }
}

// A cache-busted CSS request can still return the previous compilation. Look
// for the writer's actual selectors in the same local utility sheet before
// considering delivery complete. Leave unrelated bundles alone.
const studioStateSuffix =
  /:(?:hover|focus-visible|active)$|\[aria-current=(?:"page"|page)\]$|:is\(\[aria-current=(?:"page"|page)\],\s*\.w--current\)$/;
function sheetSelectors(sheet: CSSStyleSheet | null): Set<string> {
  const selectors = new Set<string>();
  function visit(rules: CSSRuleList) {
    for (const rule of rules) {
      if ("selectorText" in rule) {
        const selector = (rule as CSSStyleRule).selectorText;
        selectors.add(selector);
        // Next emits both nested and flattened state variants.
        selectors.add(selector.replace(studioStateSuffix, ""));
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

function requiredUtilitySelectors(
  original: HTMLLinkElement,
  updates: readonly SavedClasses[]
) {
  const needed = new Set<string>();
  if (!updates.length) {
    return needed;
  }
  const previous = sheetSelectors(
    refreshedSheets.get(original)?.active?.sheet ?? original.sheet
  );
  for (const { before, after } of updates) {
    if (!before.some((name) => previous.has(`.${CSS.escape(name)}`))) {
      continue;
    }
    for (const name of after) {
      if (name.includes("[") && !before.includes(name)) {
        needed.add(`.${CSS.escape(name)}`);
      }
    }
  }
  return needed;
}

export function refreshSavedStyles(
  doc: Document,
  revision: string,
  updates: readonly SavedClasses[] = []
): void {
  let histories = sheetHistories.get(doc);
  if (!histories) {
    histories = new Map();
    sheetHistories.set(doc, histories);
  }
  for (const original of doc.querySelectorAll<HTMLLinkElement>(localSheets)) {
    const local = localSheetUrl(original);
    if (
      !local ||
      (original.disabled && !refreshedSheets.get(original)?.active)
    ) {
      continue;
    }
    let history = histories.get(local.pathname);
    if (!history) {
      history = new Map();
      histories.set(local.pathname, history);
    }
    refreshSheet(original, local, revision, updates, history);
  }
}

function frameSheets(original: HTMLLinkElement): FrameSheets {
  const existing = refreshedSheets.get(original);
  if (existing) {
    return existing;
  }
  const sheets: FrameSheets = { copies: new Set() };
  const parent = original.parentNode;
  if (parent) {
    const observer = new MutationObserver(() => {
      if (original.parentNode === parent) {
        return;
      }
      for (const copy of sheets.copies) {
        copy.remove();
      }
      sheets.copies.clear();
      observer.disconnect();
      refreshedSheets.delete(original);
    });
    observer.observe(parent, { childList: true });
  }
  refreshedSheets.set(original, sheets);
  return sheets;
}

function verifiedStyles(
  copy: HTMLLinkElement,
  baseline: SheetBaseline | undefined,
  needed: Set<string>
) {
  if (
    baseline &&
    (baseline.authored === null ||
      sheetContent(copy, baseline.includeUtilities) !== baseline.authored)
  ) {
    return false;
  }
  if (!needed.size) {
    return true;
  }
  const delivered = sheetSelectors(copy.sheet);
  return [...needed].every((name) => delivered.has(name));
}

function refreshSheet(
  original: HTMLLinkElement,
  url: URL,
  revision: string,
  updates: readonly SavedClasses[],
  priorSheets: SheetHistory
) {
  const doc = original.ownerDocument;
  const undoId = revision.startsWith("undo-") ? revision.slice(5) : null;
  const baseline = undoId ? priorSheets.get(undoId) : undefined;
  // A newly opened page has no prior compilation to verify. Leave delivery to HMR.
  if (undoId && !baseline) {
    return;
  }
  const sheets = frameSheets(original);
  if (
    (sheets.pending ?? sheets.active)?.getAttribute(refreshedCss) === revision
  ) {
    return;
  }
  if (sheets.pending) {
    sheets.copies.delete(sheets.pending);
    sheets.pending.remove();
  }
  const copy = doc.createElement("link");
  copy.rel = "stylesheet";
  copy.media = "not all";
  copy.nonce = original.nonce;
  copy.integrity = original.integrity;
  if (original.crossOrigin !== null) {
    copy.crossOrigin = original.crossOrigin;
  }
  copy.setAttribute(refreshedCss, revision);
  url.searchParams.set("__weblab_css", revision);
  copy.href = url.href;
  sheets.pending = copy;
  sheets.copies.add(copy);
  if (!(undoId || priorSheets.has(revision))) {
    const current = sheets.active ?? original;
    const includeUtilities = !updates.length;
    const start = startingSheets.get(doc);
    const captured =
      start?.revision === revision
        ? start.content.get(url.pathname)
        : undefined;
    priorSheets.set(revision, {
      link: current,
      authored:
        (includeUtilities ? captured?.all : captured?.authored) ??
        sheetContent(current, includeUtilities),
      includeUtilities,
    });
  }
  const needed = requiredUtilitySelectors(original, updates);
  function deactivate(link: HTMLLinkElement) {
    if (link === original) {
      original.disabled = true;
    } else if (
      Array.from(priorSheets.values()).some((prior) => prior.link === link)
    ) {
      link.media = "not all";
    } else {
      sheets.copies.delete(link);
      link.remove();
    }
  }
  function restoreBaseline() {
    if (!baseline) {
      return;
    }
    // HMR can update the original link in place. Its identity alone is
    // insufficient evidence that it still contains the pre-write CSS.
    if (baseline.authored === null) {
      return;
    }
    const fallback = [baseline.link, original].find(
      (link) =>
        link.parentNode === original.parentNode &&
        sheetContent(link, baseline.includeUtilities) === baseline.authored
    );
    if (!fallback) {
      return;
    }
    if (sheets.active && sheets.active !== fallback) {
      deactivate(sheets.active);
    }
    if (fallback === original) {
      original.disabled = false;
      sheets.active = undefined;
    } else {
      fallback.media = original.media;
      sheets.active = fallback;
    }
  }
  let attempts = 0;
  let retryTimer: number | undefined;
  function retry() {
    if (sheets.pending !== copy || retryTimer !== undefined) {
      return;
    }
    restoreBaseline();
    attempts += 1;
    if (attempts > 5) {
      sheets.copies.delete(copy);
      sheets.pending = undefined;
      copy.remove();
      // Hand delivery back to the framework's link with a fresh request.
      // Keep its media, cascade position and any HMR query parameters.
      const current = localSheetUrl(original);
      if (current && original.parentNode) {
        if (sheets.active) {
          deactivate(sheets.active);
        }
        sheets.active = undefined;
        current.searchParams.set("__weblab_css", crypto.randomUUID());
        original.href = current.href;
        original.disabled = false;
      }
      console.warn(
        "Studio could not verify the updated stylesheet.",
        url.pathname
      );
      return;
    }
    retryTimer = window.setTimeout(
      () => {
        retryTimer = undefined;
        if (sheets.pending !== copy || !copy.isConnected) {
          return;
        }
        url.searchParams.set("__weblab_css", `${revision}-${attempts}`);
        copy.href = url.href;
      },
      250 * 2 ** (attempts - 1)
    );
  }
  copy.addEventListener("error", retry);
  copy.addEventListener("load", () => {
    if (sheets.pending !== copy) {
      return;
    }
    if (!verifiedStyles(copy, baseline, needed)) {
      retry();
      return;
    }
    window.clearTimeout(retryTimer);
    if (undoId) {
      priorSheets.delete(undoId);
    }
    if (
      baseline &&
      baseline.link !== original &&
      baseline.link !== sheets.active
    ) {
      deactivate(baseline.link);
    }
    if (sheets.active) {
      deactivate(sheets.active);
    }
    copy.media = original.media;
    original.disabled = true;
    sheets.active = copy;
    sheets.pending = undefined;
  });
  original.after(copy);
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
