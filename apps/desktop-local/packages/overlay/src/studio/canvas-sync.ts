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
  const id = node.getAttribute("id") ?? "";
  if (id.startsWith(EDITOR_PREFIX)) {
    return true;
  }
  return Array.from(node.classList).some((c) => c.startsWith(EDITOR_PREFIX));
}

/**
 * The page's element outline: one `depth:tag` entry per element under `body`,
 * plus the component an instance root belongs to. Text and classes are left
 * out on purpose: client code may change them after
 * load, but it does not add or remove the blocks Studio writes.
 */
export function pageShape(body: Element | null): string[] {
  const out: string[] = [];
  const walk = (parent: Element, depth: number): void => {
    for (const child of Array.from(parent.children)) {
      if (skipped(child)) {
        continue;
      }
      // A component instance's marker counts: Detach removes only that.
      const component = child.getAttribute(COMPONENT_MARK);
      const tag = child.tagName.toLowerCase();
      out.push(
        component === null ? `${depth}:${tag}` : `${depth}:${tag}#${component}`
      );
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

/** Resolve once nothing under `body` has changed for `QUIET_MS`. */
export function settled(doc: Document, signal: AbortSignal): Promise<void> {
  const view = doc.defaultView;
  return new Promise((resolve) => {
    if (!(view && doc.body)) {
      resolve();
      return;
    }
    const Observer = view.MutationObserver;
    let quiet = view.setTimeout(done, QUIET_MS);
    const cap = view.setTimeout(done, SETTLE_MAX_MS);
    const observer = new Observer(() => {
      view.clearTimeout(quiet);
      quiet = view.setTimeout(done, QUIET_MS);
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    signal.addEventListener("abort", done);
    function done(): void {
      observer.disconnect();
      view?.clearTimeout(quiet);
      view?.clearTimeout(cap);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

/** What the dev server renders for this frame's page now. */
async function serverShape(view: Window): Promise<string[] | null> {
  try {
    const res = await view.fetch(view.location.href, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) {
      return null;
    }
    const html = await res.text();
    // Parsed in the editor's realm: only the outline is read from it.
    const parsed = new DOMParser().parseFromString(html, "text/html");
    return pageShape(parsed.body);
  } catch {
    // The dev server is restarting, or the page moved. Nothing to compare.
    return null;
  }
}

interface NextDevRouter {
  refresh?: () => void;
}

/** Next's App Router, which dev builds expose as `window.nd.router`. */
function routerOf(view: Window): NextDevRouter | null {
  const { nd } = view as unknown as { nd?: { router?: NextDevRouter } };
  return nd?.router ?? null;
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
  reload: (iframe: HTMLIFrameElement) => void
): Promise<SyncResult> {
  const view = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!(view && doc?.body)) {
    return "skipped";
  }
  await settled(doc, signal);
  const want = await serverShape(view);
  if (!want || signal.aborted) {
    return "skipped";
  }
  if (sameShape(pageShape(doc.body), want)) {
    return "in-sync";
  }
  const router = routerOf(view);
  if (router?.refresh) {
    router.refresh();
    await settled(doc, signal);
    if (signal.aborted) {
      return "skipped";
    }
    if (sameShape(pageShape(doc.body), want)) {
      return "refreshed";
    }
  }
  const leftovers = Array.from(doc.querySelectorAll(`[${PREVIEW_MARK}]`));
  if (leftovers.length) {
    for (const node of leftovers) {
      node.remove();
    }
    if (sameShape(pageShape(doc.body), want)) {
      return "previews-cleared";
    }
  }
  if (signal.aborted) {
    return "skipped";
  }
  reload(iframe);
  return "reloaded";
}
