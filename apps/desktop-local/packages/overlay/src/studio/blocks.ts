/**
 * Weblab Studio's Add panel blocks beyond the element presets: Webflow's
 * Form Block, a Code Embed, YouTube and Vimeo videos, and the site's own
 * components. Each row adds a live preview to the canvas now and records
 * the block, so Save writes exactly the markup Studio's engine produces
 * (`packages/server/studio/jsx.mjs`), never through an agent.
 *
 * Model: Claude Opus 5.5.
 */
import type { StudioBlock, StudioComponentInfo } from "@airship/protocol";
import type { PaletteRow } from "../keys/palette";

/** The preview shown on the canvas until the save lands, with its block. */
export interface StudioBlockInsert {
  block: StudioBlock;
  html: string;
  label: string;
}

const esc = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const FIELD = "display: flex; flex-direction: column; gap: 6px;";
const INPUT =
  "padding: 10px 12px; border: 1px solid #d4d4d4; border-radius: 6px;";

/** Webflow's Form Block: labelled fields, a submit button, two messages. */
export function formInsert(): StudioBlockInsert {
  const field = (id: string, label: string, control: string) =>
    `<div style="${FIELD}"><label for="contact-${id}">${label}</label>${control}</div>`;
  return {
    block: { kind: "form" },
    html: [
      '<form name="contact" aria-label="Contact form" style="display: flex; flex-direction: column; gap: 12px; max-width: 480px;">',
      field(
        "name",
        "Name",
        `<input id="contact-name" name="name" type="text" required style="${INPUT}" />`
      ),
      field(
        "email",
        "Email",
        `<input id="contact-email" name="email" type="email" required style="${INPUT}" />`
      ),
      field(
        "message",
        "Message",
        `<textarea id="contact-message" name="message" rows="4" style="${INPUT}"></textarea>`
      ),
      '<button type="submit" style="align-self: flex-start; padding: 12px 20px; border-radius: 6px; background-color: #1c1a17; color: #ffffff;">Submit</button>',
      '<div role="status" data-form-success="" style="display: none;">Thank you! Your message has been sent.</div>',
      '<div role="alert" data-form-error="" style="display: none;">Something went wrong. Please try again.</div>',
      "</form>",
    ].join(""),
    label: "Form",
  };
}

/** A code embed: the pasted HTML as it will render (scripts run after Save). */
export function embedInsert(code: string): StudioBlockInsert {
  return {
    block: { code, kind: "embed" },
    html: `<div data-weblab-embed="">${code}</div>`,
    label: "Code embed",
  };
}

const YOUTUBE_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{6,12}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const PATH_PART = /[^/]+/g;

export interface VideoSource {
  id: string;
  provider: "vimeo" | "youtube";
  src: string;
}

/**
 * A YouTube or Vimeo address as its embed player, or null. The same rules
 * as the engine's `videoSource`, so the preview and the saved file agree.
 */
export function videoSource(address: string): VideoSource | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }
  const parts = url.pathname.match(PATH_PART) ?? [];
  const youtube = (id: string | null | undefined): VideoSource | null =>
    id && YOUTUBE_ID.test(id)
      ? {
          id,
          provider: "youtube",
          src: `https://www.youtube-nocookie.com/embed/${id}`,
        }
      : null;
  if (url.hostname === "youtu.be") {
    return youtube(parts[0]);
  }
  if (YOUTUBE_HOSTS.has(url.hostname)) {
    if (parts[0] === "watch") {
      return youtube(url.searchParams.get("v"));
    }
    return ["embed", "shorts", "live"].includes(parts[0] ?? "")
      ? youtube(parts[1])
      : null;
  }
  if (VIMEO_HOSTS.has(url.hostname)) {
    const id = parts.find((part) => VIMEO_ID.test(part));
    return id
      ? { id, provider: "vimeo", src: `https://player.vimeo.com/video/${id}` }
      : null;
  }
  return null;
}

export function videoInsert(address: string): StudioBlockInsert | null {
  const video = videoSource(address);
  if (!video) {
    return null;
  }
  const title = video.provider === "youtube" ? "YouTube video" : "Vimeo video";
  return {
    block: { kind: "video", url: address.trim() },
    html: `<div data-weblab-video="${video.provider}" style="width: 100%; aspect-ratio: 16 / 9;"><iframe src="${esc(video.src)}" title="${title}" allowfullscreen loading="lazy" style="display: block; width: 100%; height: 100%; border: 0;"></iframe></div>`,
    label: title,
  };
}

/** An image from the site's Assets, with its alt text. */
export function imageInsert(src: string, alt: string): StudioBlockInsert {
  return {
    block: { alt, kind: "image", src },
    html: `<img src="${esc(src)}" alt="${esc(alt)}" style="max-width: 100%; height: auto;" />`,
    label: "Image",
  };
}

/**
 * One of the site's components. Its real markup arrives with the save; until
 * then the canvas shows where it goes, named.
 */
export function componentInsert(
  component: StudioComponentInfo
): StudioBlockInsert {
  return {
    block: {
      file: component.file,
      kind: "component",
      name: component.name,
    },
    html: `<div data-weblab-component-preview="${esc(component.name)}" style="padding: 24px; border: 1px dashed #8b5cf6; border-radius: 6px; color: #6d28d9; font: 500 13px/1.4 system-ui, sans-serif;">${esc(component.name)} · saves with the page</div>`,
    label: component.name,
  };
}

export interface StudioAddDeps {
  /** Ask for the embed code, then insert it. */
  askEmbed: () => void;
  /** Ask for a video link, then insert it. */
  askVideo: (provider: "vimeo" | "youtube") => void;
  /** The site's components, from Studio's inventory; empty while loading. */
  components: () => readonly StudioComponentInfo[];
  insert: (insert: StudioBlockInsert) => void;
}

/**
 * Studio's extra Add rows, next to the element presets (all of which stay).
 * Group names follow Webflow's Add panel.
 */
export function studioAddRows(deps: StudioAddDeps): PaletteRow[] {
  const rows: PaletteRow[] = [
    {
      doc: "YouTube video, responsive 16:9, from a link you paste.",
      group: "Media",
      keywords: "youtube video embed movie clip",
      run: () => deps.askVideo("youtube"),
      title: "YouTube",
    },
    {
      doc: "Vimeo video, responsive 16:9, from a link you paste.",
      group: "Media",
      keywords: "vimeo video embed movie clip",
      run: () => deps.askVideo("vimeo"),
      title: "Vimeo",
    },
    {
      doc: "Name, email and message fields, a submit button, and success and error messages.",
      group: "Forms",
      keywords: "form block contact signup fields submit",
      run: () => deps.insert(formInsert()),
      title: "Form block",
    },
    {
      doc: "Paste HTML, CSS or a script, such as a booking or map widget.",
      group: "Advanced",
      keywords: "code embed html script widget custom iframe",
      run: () => deps.askEmbed(),
      title: "Code embed",
    },
  ];
  for (const component of deps.components()) {
    if (component.required) {
      continue;
    }
    rows.push({
      doc: `An instance of ${component.name}, from ${component.file}.`,
      group: "Components",
      keywords: `component instance symbol ${component.name}`,
      run: () => deps.insert(componentInsert(component)),
      title: component.name,
    });
  }
  return rows;
}

/**
 * Put each extra row at the end of its group, so the palette's headings stay
 * one per group; groups the presets do not have come last, in order.
 */
export function mergeByGroup(
  base: readonly PaletteRow[],
  extra: readonly PaletteRow[]
): PaletteRow[] {
  const out = [...base];
  for (const row of extra) {
    const last = out.findLastIndex((r) => r.group === row.group);
    if (last === -1) {
      out.push(row);
    } else {
      out.splice(last + 1, 0, row);
    }
  }
  return out;
}

const TWINS = "data-weblab-twins";

function isTwin(child: Element, preview: Element): boolean {
  const text = preview.textContent?.trim() ?? "";
  return (
    child !== preview &&
    child.tagName === preview.tagName &&
    (child.textContent?.trim() ?? "") === text &&
    [...preview.attributes].every(
      (a) =>
        !a.name.startsWith("data-weblab") ||
        a.name === TWINS ||
        child.getAttribute(a.name) === a.value
    )
  );
}

function twinsOf(parent: Element, preview: Element): number {
  return Array.from(parent.children).filter((child) => isTwin(child, preview))
    .length;
}

/**
 * Note how many look-alikes a preview had when it was added (a copied
 * component instance sits next to its original), so only a new one counts
 * as the saved version.
 */
export function markTwins(preview: Element): void {
  const parent = preview.parentElement;
  if (parent) {
    preview.setAttribute(TWINS, String(twinsOf(parent, preview)));
  }
}

/** Another child of `parent` that is the saved version of this preview. */
export function hasTwin(parent: Element, preview: Element): boolean {
  return twinsOf(parent, preview) > Number(preview.getAttribute(TWINS) ?? 0);
}

/** How long a preview may wait for the real element before it goes anyway. */
export const PREVIEW_HANDOFF_MS = 4000;

/**
 * Remove canvas previews of added blocks once the page re-renders with the
 * saved markup, so the block never shows twice and never blinks out while
 * the dev server is still compiling. A preview whose parent never changes
 * goes after `PREVIEW_HANDOFF_MS`. Resolves when every preview is gone.
 */
export function dropWhenReplaced(
  nodes: readonly Element[],
  timeout = PREVIEW_HANDOFF_MS
): Promise<void> {
  const drop = (node: Element): void => node.remove();
  const waiting = new Map<Element, Element[]>();
  for (const node of nodes) {
    const parent = node.parentElement;
    if (!(parent && node.isConnected)) {
      continue;
    }
    // The page already re-rendered with the saved block: go now.
    if (hasTwin(parent, node)) {
      drop(node);
      continue;
    }
    waiting.set(parent, [...(waiting.get(parent) ?? []), node]);
  }
  const handoffs = Array.from(
    waiting,
    ([parent, previews]) =>
      new Promise<void>((resolve) => {
        const view = parent.ownerDocument.defaultView;
        const Observer = view?.MutationObserver ?? MutationObserver;
        let done = false;
        const finish = (): void => {
          if (done) {
            return;
          }
          done = true;
          observer.disconnect();
          window.clearTimeout(timer);
          for (const node of previews) {
            drop(node);
          }
          resolve();
        };
        const observer = new Observer((records) => {
          const added = records.some((r) =>
            Array.from(r.addedNodes).some(
              (n) => !previews.includes(n as Element) && n.nodeType === 1
            )
          );
          if (added) {
            finish();
          }
        });
        observer.observe(parent, { childList: true });
        // The editor's own clock: a timer started on the frame's window from
        // here may never fire, and a missed reload would keep the preview.
        const timer = window.setTimeout(finish, timeout);
      })
  );
  return Promise.all(handoffs).then(() => undefined);
}
