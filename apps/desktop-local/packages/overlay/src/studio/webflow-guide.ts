import { cls, el } from "../dom";
import { icon } from "../icons";
import type { CommandId } from "../keys/catalog";
import { displayChordParts } from "../keys/catalog";
import { chordChips } from "../keys/chips";
import { keys, PLATFORM } from "../keys/registry";
import { openPopover, type PopoverHandle } from "../popover-host";
import type { StudioLeftTab, StudioRightTab } from "./frame";

/**
 * "Coming from Webflow": the sheet a Webflow designer opens from Studio's
 * Help menu (the "?" in the rail) to learn where everything went.
 *
 * Three parts: where each Webflow place is in Studio, each Webflow shortcut
 * next to Studio's, and what works differently. Every row is checked against
 * what Studio has today; a Webflow feature Studio lacks says "Not in Studio
 * yet" rather than pointing at nothing. Studio's own chords are read from the
 * key registry, so a row can never advertise a key Studio does not bind.
 *
 * A row that names a place has "Show me": the sheet closes and that panel or
 * control opens, with the editor's own flash over it.
 */

/** A control in the Style tab's head, which shows once something is selected. */
export type StylePart = "class" | "scope" | "state";

/** What "Show me" opens or points at. */
export type ShowTarget =
  | { left: StudioLeftTab; heading?: string }
  | { right: StudioRightTab; part?: StylePart }
  | { rail: "cms" }
  | { bar: "breakpoints" | "path" | "preview" | "save" }
  | { run: "add" | "palette" | "publish" | "settings" };

export interface PlaceRow {
  /** The Studio feature exists only as a "Later release" placeholder. */
  later?: boolean;
  show?: ShowTarget;
  /** Studio's name for it, or "Not in Studio yet". */
  studio: string;
  /** The word a Webflow designer knows. */
  webflow: string;
  /** Where it is in Studio, or why it is not there. */
  where: string;
}

export interface KeyRow {
  action: string;
  show?: ShowTarget;
  /** Studio's command, whose chords are rendered from the registry. */
  studio?: CommandId;
  /** Said after Studio's chords, or instead of them. */
  studioNote?: string;
  /** Webflow's chords, in the catalog's spelling (`mod+shift+p`). */
  webflow?: readonly string[];
  /** Said instead of Webflow's chords, where Webflow has none. */
  webflowNote?: string;
}

export interface DiffRow {
  show?: ShowTarget;
  text: string;
}

export const NOT_YET = "Not in Studio yet";

export const PLACES: readonly PlaceRow[] = [
  {
    show: { run: "add" },
    studio: "Add",
    webflow: "Add panel",
    where: "The + in the left rail.",
  },
  {
    show: { left: "layers" },
    studio: "Navigator",
    webflow: "Navigator",
    where: "Left rail. Same name.",
  },
  {
    show: { left: "components" },
    studio: "Components",
    webflow: "Components",
    where: "Left rail. Right-click an element to make it a component.",
  },
  {
    show: { left: "pages" },
    studio: "Pages",
    webflow: "Pages",
    where: "Left rail.",
  },
  {
    show: { heading: "Utility pages", left: "pages" },
    studio: "Utility pages",
    webflow: "Utility pages",
    where: "At the end of Pages, with the 404 page. No password page yet.",
  },
  {
    show: { left: "assets" },
    studio: "Assets",
    webflow: "Assets",
    where: "Left rail. Photos are saved as WebP when that makes them smaller.",
  },
  {
    show: { left: "variables" },
    studio: "Variables",
    webflow: "Variables",
    where: "Left rail. Colours, spacing, sizes, type, radii, shadows and more.",
  },
  {
    show: { rail: "cms" },
    studio: NOT_YET,
    webflow: "CMS",
    where: "The rail shows it as a later release.",
  },
  {
    show: { right: "edit" },
    studio: "Style",
    webflow: "Style panel",
    where: "First tab in the right panel.",
  },
  {
    show: { part: "class", right: "edit" },
    studio: "Class",
    webflow: "Selector",
    where: "Top of Style, and on the toolbar above the selection.",
  },
  {
    show: { part: "class", right: "edit" },
    studio: "Combo class",
    webflow: "Combo class",
    where: "Class menu › Add a combo class…, once the element has a class.",
  },
  {
    show: { part: "class", right: "edit" },
    studio: NOT_YET,
    webflow: "Style manager",
    where: "The class menu renames a class everywhere it is used.",
  },
  {
    show: { part: "state", right: "edit" },
    studio: "State",
    webflow: "States",
    where: "Default, Hover, Focus and Pressed. No Current state yet.",
  },
  {
    later: true,
    show: { right: "settings" },
    studio: "Settings",
    webflow: "Element settings",
    where: "A later release. Links and alt text are in Style for now.",
  },
  {
    later: true,
    show: { right: "interactions" },
    studio: "Interactions",
    webflow: "Interactions",
    where: "A later release. Interactions from an imported site still run.",
  },
  {
    show: { bar: "breakpoints" },
    studio: "Desktop, Tablet, Phone",
    webflow: "Breakpoints",
    where: "Top bar. Side by side shows all three at once.",
  },
  {
    show: { bar: "preview" },
    studio: "Preview",
    webflow: "Preview",
    where: "Top bar.",
  },
  {
    show: { run: "publish" },
    studio: "Publish",
    webflow: "Publish",
    where: "Top bar. Shows what changed before it goes live.",
  },
  {
    show: { run: "publish" },
    studio: "Publish history",
    webflow: "Backups",
    where: "In Publish. Restore puts an earlier version back live.",
  },
  {
    show: { run: "publish" },
    studio: "Forms",
    webflow: "Form settings",
    where: "A tab in Publish. Form blocks send to an email you confirm.",
  },
  {
    show: { run: "publish" },
    studio: "Domain",
    webflow: "Custom domain",
    where: "A tab in Publish. Connect the client's domain.",
  },
  {
    show: { run: "settings" },
    studio: "Site settings",
    webflow: "Site settings",
    where: "Top bar, under More.",
  },
  {
    show: { run: "add" },
    studio: "Code embed",
    webflow: "Embed",
    where: "In Add, under Advanced.",
  },
  {
    show: { right: "agent" },
    studio: NOT_YET,
    webflow: "Head and body code",
    where: "Ask the Agent, or edit the site's code.",
  },
  {
    show: { run: "palette" },
    studio: "Command palette",
    webflow: "Quick find",
    where: "Search in the left rail, or ⌘K.",
  },
  {
    show: { bar: "path" },
    studio: "Selection path",
    webflow: "Breadcrumbs",
    where: "Along the bottom of the canvas.",
  },
  {
    studio: "Your files",
    webflow: "Code export",
    where: "Not needed. The site is already your own code.",
  },
];

export const KEYS: readonly KeyRow[] = [
  { action: "Add", studio: "element.add", webflow: ["a"] },
  {
    action: "Quick find",
    studio: "help.palette",
    studioNote: "Command palette",
    webflow: ["mod+k"],
  },
  {
    action: "Navigator",
    show: { left: "layers" },
    studioNote: "No key. Navigator is in the left rail.",
    webflow: ["z"],
  },
  {
    action: "Pages",
    show: { left: "pages" },
    studioNote: "No key. Pages is in the left rail.",
    webflow: ["p"],
  },
  {
    action: "Assets",
    show: { left: "assets" },
    studioNote: "No key. Assets is in the left rail.",
    webflow: ["j"],
  },
  {
    action: "Components",
    show: { left: "components" },
    studioNote: "No key. ⇧A wraps the selection in flex here.",
    webflow: ["shift+a"],
  },
  {
    action: "Style panel",
    show: { right: "edit" },
    studioNote: "No key. Style is the first tab on the right.",
    webflow: ["s"],
  },
  {
    action: "Interactions",
    studioNote: "A later release. H is the Hand tool here.",
    webflow: ["h"],
  },
  {
    action: "Breakpoints",
    show: { bar: "breakpoints" },
    studioNote: "No key. Use the top bar.",
    webflow: ["1", "2", "3", "4"],
  },
  {
    action: "Preview",
    show: { bar: "preview" },
    studioNote: "No key. Preview is in the top bar.",
    webflow: ["mod+shift+p"],
  },
  {
    action: "Publish",
    show: { run: "publish" },
    studioNote: "No key. Publish is in the top bar.",
    webflow: ["shift+p"],
  },
  {
    action: "Undo",
    studio: "history.undo",
    studioNote: "Also takes back the last save.",
    webflow: ["mod+z"],
  },
  { action: "Redo", studio: "history.redo", webflow: ["mod+shift+z"] },
  {
    action: "Save",
    show: { bar: "save" },
    studio: "edit.save",
    studioNote: "Saves your style changes.",
    webflowNote: "Saves as you go",
  },
  { action: "Edit text", studio: "element.editText", webflow: ["enter"] },
  { action: "Deselect", studio: "selection.deselect", webflow: ["escape"] },
  { action: "Delete", studio: "element.delete", webflow: ["backspace"] },
  {
    action: "Select parent",
    show: { bar: "path" },
    studioNote: "No key. Arrows move the element. Use the selection path.",
    webflow: ["arrowup"],
  },
  {
    action: "Add a class",
    show: { part: "class", right: "edit" },
    studioNote: "No key. Use the class menu.",
    webflow: ["mod+enter"],
  },
  {
    action: "Shortcut list",
    studio: "help.shortcuts",
    studioNote: "or ⌘/",
    webflow: ["?"],
  },
];

export const DIFFERENCES: readonly DiffRow[] = [
  {
    text: "Your site is code. Every save writes into the site's own files, so the canvas is the real page.",
  },
  {
    show: { bar: "save" },
    text: "Style changes wait until you save with ⌘S, and the top bar counts them until then. Adding a block saves at once, and saves them too.",
  },
  {
    text: "⌘Z takes back a save and puts the file back exactly as it was.",
  },
  {
    text: "Code embeds run on the canvas, not as a grey box.",
  },
  {
    show: { part: "scope", right: "edit" },
    text: 'In Style, pick "Only this one" to style one element without making a combo class.',
  },
  {
    show: { run: "settings" },
    text: "Desktop changes flow down to Tablet and Phone, as in Webflow. A site opened from a folder flows up from Phone instead. Site settings says which.",
  },
  {
    show: { run: "publish" },
    text: "Publish shows what changed and a before and after of each page. Restore puts any earlier publish back live.",
  },
  {
    show: { right: "agent" },
    text: "The Agent tab makes a change you describe in words.",
  },
];

const LEFT_NAME: Record<StudioLeftTab, string> = {
  assets: "Assets",
  components: "Components",
  layers: "Navigator",
  pages: "Pages",
  variables: "Variables",
};
const RIGHT_NAME: Record<StudioRightTab, string> = {
  agent: "Agent tab",
  edit: "Style tab",
  interactions: "Interactions tab",
  settings: "Settings tab",
};
const PART_NAME: Record<StylePart, string> = {
  class: "Class in Style",
  scope: "Only this one in Style",
  state: "State in Style",
};
const BAR_NAME = {
  breakpoints: "Breakpoints in the top bar",
  path: "Selection path",
  preview: "Preview in the top bar",
  save: "Saved in the top bar",
} as const;
const RUN_NAME = {
  add: "Add panel",
  palette: "Command palette",
  publish: "Publish panel",
  settings: "Site settings",
} as const;

/** The place a Show me opens, in words: its accessible name. */
export function placeName(target: ShowTarget): string {
  if ("left" in target) {
    return target.heading ?? LEFT_NAME[target.left];
  }
  if ("right" in target) {
    return target.part ? PART_NAME[target.part] : RIGHT_NAME[target.right];
  }
  if ("rail" in target) {
    return "CMS in the left rail";
  }
  if ("bar" in target) {
    return BAR_NAME[target.bar];
  }
  return RUN_NAME[target.run];
}

export interface GuideHost {
  /** Can "Show me" reach this target here? Hidden when not. */
  can: (target: ShowTarget) => boolean;
  show: (target: ShowTarget) => void;
}

let open: PopoverHandle | null = null;
/** Where the reader was, so the sheet reopens there after "Show me". */
let lastScroll = 0;

export function closeWebflowGuide(): void {
  open?.close("programmatic");
  open = null;
}

export function webflowGuideOpen(): boolean {
  return open !== null;
}

function showMe(
  host: GuideHost,
  target: ShowTarget | undefined,
  row?: string
): HTMLElement | null {
  if (!(target && host.can(target))) {
    return null;
  }
  const place = placeName(target);
  return el(
    "button",
    {
      // Several rows open the same place; the row's own word tells them apart.
      "aria-label": `Show me: ${place}${row && row !== place ? ` (${row})` : ""}`,
      class: `${cls("sf-btn")} ${cls("wf-show")}`,
      onClick: () => {
        closeWebflowGuide();
        host.show(target);
      },
      type: "button",
    },
    [el("span", { text: "Show me" })]
  );
}

function head(cols: string[], modifier: string): HTMLElement {
  return el(
    "div",
    { "aria-hidden": "true", class: `${cls("wf-cols")} ${cls(modifier)}` },
    cols.map((text) => el("span", { text }))
  );
}

function placeRow(host: GuideHost, row: PlaceRow): HTMLElement {
  const missing = row.studio === NOT_YET || Boolean(row.later);
  const node = el(
    "div",
    {
      class: `${cls("wf-row")} ${cls("wf-place")}`,
      "data-webflow": row.webflow,
    },
    [
      el("span", { class: cls("wf-webflow"), text: row.webflow }),
      el("span", { class: cls("wf-studio") }, [
        el("span", { class: cls("wf-name"), text: row.studio }),
        el("span", { class: cls("wf-note"), text: row.where }),
      ]),
      showMe(host, row.show, row.webflow),
    ]
  );
  node.classList.toggle(cls("wf-missing"), missing);
  return node;
}

function webflowKeys(row: KeyRow): HTMLElement {
  if (row.webflow?.length) {
    return chordChips(row.webflow.map((k) => displayChordParts(k, PLATFORM)));
  }
  return el("span", { class: cls("wf-note"), text: row.webflowNote ?? "" });
}

function studioKeys(row: KeyRow): HTMLElement {
  const parts: HTMLElement[] = [];
  if (row.studio) {
    parts.push(chordChips(keys.chordParts(row.studio)));
  }
  if (row.studioNote) {
    parts.push(el("span", { class: cls("wf-note"), text: row.studioNote }));
  }
  return el("span", { class: cls("wf-studio-keys") }, parts);
}

function keyRow(host: GuideHost, row: KeyRow): HTMLElement {
  return el(
    "div",
    { class: `${cls("wf-row")} ${cls("wf-key")}`, "data-action": row.action },
    [
      el("span", { class: cls("wf-webflow"), text: row.action }),
      el("span", { class: cls("wf-wkeys") }, [webflowKeys(row)]),
      studioKeys(row),
      showMe(host, row.show, row.action),
    ]
  );
}

function diffRow(host: GuideHost, row: DiffRow): HTMLElement {
  return el("div", { class: `${cls("wf-row")} ${cls("wf-diff")}` }, [
    el("p", { class: cls("sc-note"), text: row.text }),
    showMe(host, row.show),
  ]);
}

function section(
  title: string,
  rows: HTMLElement[],
  cols?: HTMLElement
): HTMLElement {
  return el("section", { class: `${cls("sc-sect")} ${cls("wf-sect")}` }, [
    el("h3", { class: cls("sc-head"), text: title }),
    ...(cols ? [cols] : []),
    ...rows,
  ]);
}

export function openWebflowGuide(host: GuideHost): void {
  if (open) {
    closeWebflowGuide();
    return;
  }
  const body = el(
    "div",
    {
      class: `${cls("sc-body")} ${cls("wf-body")} ${cls("scroll-y")}`,
      tabindex: "0",
    },
    [
      section(
        "Where things are",
        PLACES.map((r) => placeRow(host, r)),
        head(["Webflow", "Studio"], "wf-cols-place")
      ),
      section(
        "Shortcuts",
        KEYS.map((r) => keyRow(host, r)),
        head(["", "Webflow", "Studio"], "wf-cols-key")
      ),
      section(
        "What works differently",
        DIFFERENCES.map((r) => diffRow(host, r))
      ),
    ]
  );
  const card = el(
    "div",
    {
      "aria-label": "Coming from Webflow",
      "aria-modal": "true",
      class: cls("sc"),
      role: "dialog",
    },
    [
      el("div", { class: cls("sc-bar") }, [
        icon("question", "sm"),
        el("span", { class: cls("sc-title"), text: "Coming from Webflow" }),
      ]),
      body,
    ]
  );
  open = openPopover({
    className: "pop-shortcuts",
    content: card,
    modal: true,
    onClose: () => {
      open = null;
    },
    roving: false,
  });
  body.scrollTop = lastScroll;
  // Kept as the reader scrolls: once the sheet closes its body is detached
  // and reads 0.
  body.addEventListener("scroll", () => {
    lastScroll = body.scrollTop;
  });
  body.focus({ preventScroll: true });
}
