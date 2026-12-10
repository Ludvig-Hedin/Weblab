import type { PseudoState } from "@airship/protocol";
import { cls, el } from "../dom";
import { type IconName, icon } from "../icons";
import { tip } from "../keys/registry";
import { setSelectionTagPolicy } from "../picker";
import { createMenu, type MenuEntry } from "../popover-host";
import { toast } from "../toast";
import type { StudioCanvas } from "./canvas-api";
import {
  type Box,
  type BreakpointId,
  breakpointOfWidth,
  breakpointsOf,
  type Content,
  fitScale,
  pathOf,
  placeTag,
  placeToolbar,
  SWAP_MS,
  swapPaths,
  type TagPlace,
  type ToolbarSpot,
} from "./layout";
import {
  closeWebflowGuide,
  openWebflowGuide,
  type ShowTarget,
} from "./webflow-guide";

/**
 * Weblab Studio's editor frame — the owner-approved blend (2026-11-28):
 *
 * - a top bar with the breakpoint switcher and the Side by side toggle;
 * - an icon rail on the left that opens the existing panels;
 * - a selection path along the bottom of the canvas;
 * - a floating toolbar above the selection: class, text, link, fill, state.
 *
 * It rearranges what the editor already has and wires every control to an
 * existing action. A control with nothing behind it yet says "Later release"
 * rather than doing nothing. Built only when the daemon says the project is
 * open in Studio, so the public flavor never sees any of it.
 */

export type StudioLeftTab =
  | "layers"
  | "pages"
  | "assets"
  | "variables"
  | "components";
export type StudioRightTab = "edit" | "settings" | "interactions" | "agent";

/** The approved state names, mapped onto the editor's simulated states. */
export const STUDIO_STATES: readonly {
  label: string;
  state: PseudoState | undefined;
}[] = [
  { label: "Default", state: undefined },
  { label: "Hover", state: ":hover" },
  { label: "Focus", state: ":focus-visible" },
  { label: "Pressed", state: ":active" },
];

export function stateLabel(state: PseudoState | undefined): string {
  return STUDIO_STATES.find((s) => s.state === state)?.label ?? "Default";
}

/** One button of the Mac window's bar, as Studio's bar re-draws it. */
export interface HostBarItem {
  badge: string;
  dot: string;
  label: string;
}

export type HostAction =
  | "branch"
  | "connect"
  | "content"
  | "publish"
  | "settings"
  | "sites"
  | "update"
  | "upload";

export interface HostBarState {
  items: Partial<Record<HostAction, HostBarItem>>;
  /** The open site's name; the bar's title. Empty outside a site. */
  site?: string;
  status: string;
}

/**
 * The Mac app's window bar, reached from Studio's bar. In Studio the window
 * bar sits behind the editor, so its buttons (All sites, Publish, Upload…)
 * are pressed from here; `onState` says which exist and what they read.
 */
export interface StudioHostBar {
  onState: (cb: (state: HostBarState) => void) => () => void;
  run: (name: HostAction | "refresh") => void;
}

export interface StudioFrameHost {
  // Actions the frame wires to
  addElement: () => void;
  canRedo: () => boolean;
  canUndo: () => boolean;
  canvas: StudioCanvas;
  /** Which way style edits cascade: "max" desktop-first, "min" mobile-first. */
  cascade: () => "max" | "min" | null;
  classMenu: (anchor: HTMLElement) => void;
  contextMenu: (anchor: HTMLElement) => void;
  editing: () => boolean;
  editText: () => void;
  /** The Mac window bar's buttons, when Studio's bar replaces that bar. */
  hostBar?: StudioHostBar;
  /** Inside the Mac app, whose own window bar already has Edit and Preview. */
  hosted: boolean;
  isGesturing: () => boolean;
  // Left panel
  leftOpen: () => boolean;
  leftTab: () => StudioLeftTab;
  /** The safe area changed (a panel opened or closed). */
  onLayout: () => void;
  openFill: (
    anchor: HTMLElement,
    property: "background-color" | "color"
  ) => void;
  openLink: () => void;
  openPalette: () => void;
  /** Open the right panel, bringing hidden panels back first. */
  openRight: () => void;
  openShortcuts: () => void;
  /** The docked panel on a side, when it is on screen. */
  panel: (side: "left" | "right") => HTMLElement | null;
  pendingCount: () => number;
  redo: () => void;
  /** Redraw outlines and frame labels once frames stop moving. */
  redraw: () => void;
  // Right panel
  rightTab: () => StudioRightTab;
  root: HTMLElement;
  /** Screen rect of a node in its frame, or null when it is not on screen. */
  screenRect: (node: Element) => Box | null;
  select: (node: Element) => void;
  // Selection
  selection: () => Element | null;
  selectRightTab: (tab: StudioRightTab) => void;
  setEditing: (on: boolean) => void;
  setState: (state: PseudoState | undefined) => void;
  showLeft: (tab: StudioLeftTab | null) => void;
  state: () => PseudoState | undefined;
  /** A rect in `node`'s own document, in screen px. */
  toScreen: (node: Element, rect: Box) => Box | null;
  undo: () => void;
  /** Bring back panels hidden with § or ⌘\. */
  unhidePanels: () => void;
}

const RAIL: readonly {
  id: StudioLeftTab | "add" | "cms";
  icon: IconName;
  label: string;
  later?: string;
}[] = [
  { icon: "plus", id: "add", label: "Add" },
  { icon: "layer-group", id: "layers", label: "Navigator" },
  { icon: "component", id: "components", label: "Components" },
  { icon: "page", id: "pages", label: "Pages" },
  { icon: "database", id: "cms", label: "CMS", later: "CMS collections" },
  { icon: "image", id: "assets", label: "Assets" },
  { icon: "var-color", id: "variables", label: "Variables" },
];

/** The window bar's other buttons, in the order Studio's More menu lists them. */
const MORE_ITEMS: readonly {
  icon: IconName;
  label: string;
  name: HostAction;
}[] = [
  { icon: "save", label: "Upload", name: "upload" },
  { icon: "version-branch", label: "Branch", name: "branch" },
  { icon: "layer-text", label: "Content", name: "content" },
  { icon: "settings", label: "Site settings", name: "settings" },
  { icon: "claude", label: "Connect Claude", name: "connect" },
  { icon: "rotate-ccw", label: "Update available", name: "update" },
];

const LEFT_LABEL: Record<StudioLeftTab, string> = {
  assets: "Assets",
  components: "Components",
  layers: "Navigator",
  pages: "Pages",
  variables: "Variables",
};

/** Where each Style head control is, for Show me. */
const STYLE_PART = {
  class: `.${cls("sh-box")}`,
  scope: '[aria-label="Which elements"]',
  state: '[aria-label="State"]',
} as const;

/** Show me selects one of these first when nothing is selected. */
const NAMED_FIRST = ["h1", "h2", "h3", "p", "a", "button"] as const;

/** "Show me" waits this long for a panel to land, then flashes for this long. */
const POINT_DELAY_MS = 260;
const POINT_MS = 1300;

/** Below this window width, Side by side folds the Navigator away. */
export const COLLAPSE_NAV_BELOW = 1366;

/** The approved panel widths. */
export const LEFT_W = 280;
export const RIGHT_W = 320;
export const TOP_H = 48;
export const RAIL_W = 56;
export const PATH_H = 32;

const BP_LABEL: Record<BreakpointId, string> = {
  desktop: "Desktop",
  phone: "Phone",
  tablet: "Tablet",
};

/** A desktop glyph drawn with the current colour; the icon set has none. */
function desktopIcon(): HTMLElement {
  return el("span", {
    class: cls("ic"),
    html: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="14" height="9.5" rx="1.5"/><path d="M7.5 16.5h5M10 13.5v3"/></svg>',
  });
}

function bpIcon(id: BreakpointId): HTMLElement {
  if (id === "desktop") {
    return desktopIcon();
  }
  return icon(id === "tablet" ? "device-tablet" : "device-mobile", "md");
}

/** Tags whose own colour is their text colour, not a fill. */
const TEXT_TAG = /^h[1-6]$|^p$|^span$|^label$|^li$/;
const PRESS_TAG = /^(a|button)$/;
/** Text that must stay readable next to the toolbar. */
const TEXT_SELECTOR =
  "h1,h2,h3,h4,h5,h6,p,li,blockquote,label,figcaption,span,small,strong,em,td,th,dt,dd,a,button";
/** Things you press, and pictures, by their whole box. */
const PRESS_OR_MEDIA = "a,button,input,select,textarea,img,svg,picture,video";
const MEDIA_TAG = /^(img|svg|picture|video)$/i;

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function laterRelease(what: string): void {
  toast(`${what}: later release`, { icon: "attention" });
}

function nodeLabel(node: Element): string {
  const tag = node.tagName.toLowerCase();
  if (tag === "body") {
    return "Body";
  }
  // A one-off value (`[font-size:48px]`) is not a name; fall back to the tag.
  const cls0 = Array.from(node.classList).find(
    (c) => !(c.startsWith("__") || c.includes("["))
  );
  return cls0 ?? tag;
}

function nodeIcon(node: Element): IconName {
  const tag = node.tagName.toLowerCase();
  if (tag === "img" || tag === "picture" || tag === "svg") {
    return "image";
  }
  if (TEXT_TAG.test(tag)) {
    return "layer-text";
  }
  if (tag === "a" || tag === "button") {
    return "proto-click";
  }
  if (
    tag === "section" ||
    tag === "main" ||
    tag === "nav" ||
    tag === "header" ||
    tag === "footer"
  ) {
    return "layer-section";
  }
  return "layer-frame";
}

function hasOwnText(node: Element): boolean {
  return Array.from(node.childNodes).some(
    (n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 0
  );
}

function linkOf(node: Element): Element | null {
  return node.closest("a");
}

export class StudioFrame {
  private readonly host: StudioFrameHost;
  readonly top: HTMLElement;
  readonly rail: HTMLElement;
  readonly path: HTMLElement;
  readonly toolbar: HTMLElement;
  /** Click targets over the side-by-side thumbnails. */
  private readonly thumbs: HTMLElement;
  private readonly bpGroup: HTMLElement;
  private readonly flowLine: HTMLElement;
  private readonly sideBtn: HTMLElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly saveState: HTMLElement;
  /** The site's name once the Mac app says it; the product name until then. */
  private readonly title: HTMLElement;
  private readonly hostStatus: HTMLElement;
  private readonly sitesBtn: HTMLElement;
  private readonly publishBtn: HTMLElement;
  private readonly moreBtn: HTMLButtonElement;
  private hostItems: HostBarState["items"] = {};
  private readonly zoomBtn: HTMLElement;
  private readonly helpBtn: HTMLButtonElement;
  private readonly railBtns = new Map<string, HTMLElement>();
  private side = false;
  /** Side by side's thumbnail order, top first. */
  private slots: string[] = [];
  /** The Navigator was open when Side by side folded it, so it comes back. */
  private navFolded: StudioLeftTab | null = null;
  private toolbarHeld = false;
  private raf = 0;
  private readonly disposers: (() => void)[] = [];
  private theme: "light" | "dark" = "dark";

  constructor(host: StudioFrameHost) {
    this.host = host;
    this.bpGroup = el("div", {
      "aria-label": "Breakpoint",
      class: `${cls("sf-seg")} ${cls("sf-seg-icons")}`,
      role: "radiogroup",
    });
    this.sideBtn = el(
      "button",
      {
        // The bar shows this as an icon; the name stays for screen readers.
        "aria-label": "Side by side",
        "aria-pressed": "false",
        class: `${cls("sf-btn")} ${cls("sf-side")}`,
        ...tip("Show every breakpoint side by side"),
        onClick: () => {
          // In Preview the page is the live site; breakpoints are an edit tool.
          if (this.host.editing()) {
            this.setSide(!this.side);
          }
        },
        type: "button",
      },
      [icon("grid-columns", "sm"), el("span", { text: "Side by side" })]
    );
    this.undoBtn = this.iconBtn(
      "undo",
      "Undo",
      () => host.undo(),
      "history.undo"
    );
    this.redoBtn = this.iconBtn(
      "redo",
      "Redo",
      () => host.redo(),
      "history.redo"
    );
    this.saveState = el("span", { class: cls("sf-save") });
    this.title = el("span", { class: cls("sf-title"), text: "Weblab Studio" });
    this.hostStatus = el("span", { class: cls("sf-status"), hidden: "" });
    this.sitesBtn = el(
      "button",
      {
        "aria-label": "All sites",
        class: `${cls("sf-btn")} ${cls("sf-sites")}`,
        "data-host": "sites",
        hidden: "",
        ...tip("Back to all your sites"),
        onClick: () => host.hostBar?.run("sites"),
        type: "button",
      },
      [icon("chev-right", "sm"), el("span", { text: "All sites" })]
    );
    this.publishBtn = el(
      "button",
      {
        class: `${cls("sf-btn")} ${cls("sf-btn-primary")}`,
        "data-host": "publish",
        hidden: "",
        ...tip("Publish your site"),
        onClick: () => host.hostBar?.run("publish"),
        type: "button",
      },
      [el("span", { text: "Publish" }), el("span", { class: cls("sf-dot") })]
    );
    this.moreBtn = this.iconBtn(
      "more",
      "More",
      () => this.openHostMenu(),
      undefined,
      "sf-more"
    );
    this.moreBtn.hidden = true;
    const right: HTMLElement[] = [this.undoBtn, this.redoBtn];
    // In the Mac app the window bar holds Edit and Preview, unless Studio's
    // bar has taken that bar's place.
    if (!host.hosted || host.hostBar) {
      right.push(
        el("span", { class: cls("sf-sep") }),
        el(
          "button",
          {
            class: `${cls("sf-btn")} ${cls("sf-btn-outline")} ${cls("sf-preview")}`,
            ...tip("Use the page as a visitor would"),
            onClick: () => host.setEditing(!host.editing()),
            type: "button",
          },
          [icon("play", "sm"), el("span", { text: "Preview" })]
        )
      );
    }
    right.push(this.publishBtn, this.moreBtn);
    this.top = el(
      "header",
      { "aria-label": "Editor bar", class: cls("sf-top") },
      [
        el("div", { class: cls("sf-top-l") }, [
          this.sitesBtn,
          el("span", { class: cls("sf-brand") }, [icon("logo", "md")]),
          this.title,
          this.saveState,
          this.hostStatus,
        ]),
        el("div", { class: cls("sf-top-mid") }, [
          this.bpGroup,
          el("span", { class: cls("sf-sep") }),
          this.sideBtn,
        ]),
        el("div", { class: cls("sf-top-r") }, right),
      ]
    );

    this.helpBtn = this.iconBtn(
      "question",
      "Help",
      () => this.openHelpMenu(),
      undefined,
      "sf-rail-btn"
    );
    this.zoomBtn = el("button", {
      "aria-label": "Zoom",
      class: cls("sf-zoom"),
      ...tip("Zoom"),
      onClick: () => this.openZoomMenu(),
      type: "button",
    });
    const railItems = RAIL.map((item) => {
      const btn = el(
        "button",
        {
          "aria-label": item.later
            ? `${item.label} (later release)`
            : item.label,
          "aria-pressed": "false",
          class: `${cls("sf-rail-btn")}${item.later ? ` ${cls("sf-later")}` : ""}`,
          "data-rail": item.id,
          ...tip(item.later ? `${item.label} · Later release` : item.label),
          onClick: () => this.onRail(item.id, item.later),
          type: "button",
        },
        [icon(item.icon, "md")]
      );
      this.railBtns.set(item.id, btn);
      return btn;
    });
    this.rail = el("nav", { "aria-label": "Panels", class: cls("sf-rail") }, [
      this.iconBtn(
        "panel-left",
        "Show or hide the left panel",
        () => this.toggleLeft(),
        undefined,
        "sf-rail-btn"
      ),
      el("span", { class: cls("sf-rail-div") }),
      ...railItems,
      el("span", { class: cls("sf-rail-gap") }),
      this.iconBtn(
        "search",
        "Search commands",
        () => host.openPalette(),
        "help.palette",
        "sf-rail-btn"
      ),
      this.helpBtn,
      this.zoomBtn,
    ]);

    this.path = el("nav", {
      "aria-label": "Selection path",
      class: cls("sf-path"),
    });
    this.toolbar = el("div", {
      "aria-label": "Selection toolbar",
      class: cls("sf-tb"),
      role: "toolbar",
    });
    this.thumbs = el("div", { class: cls("sf-thumbs") });
    this.flowLine = el("div", { class: cls("sf-flow") });

    host.root.toggleAttribute("data-studio-frame", true);
    host.root.append(
      this.top,
      this.rail,
      this.path,
      this.flowLine,
      this.thumbs,
      this.toolbar
    );
    this.watchTheme();
    this.watchPointer();
    if (host.hostBar) {
      host.root.toggleAttribute("data-studio-hostbar", true);
      this.disposers.push(
        host.hostBar.onState((state) => this.paintHostBar(state))
      );
      host.hostBar.run("refresh");
    }
    // The selection's name tag follows the same rules as the toolbar.
    setSelectionTagPolicy(
      (node, box) => this.placement(node, box)?.tag ?? null
    );
    this.disposers.push(() => setSelectionTagPolicy(null));
    host.canvas.onChange(() => this.schedule());
    const onResize = (): void => {
      if (this.side) {
        this.foldNavForSide();
      }
      this.host.onLayout();
      this.host.canvas.arrange(
        this.side,
        this.host.canvas.activeId(),
        this.slots
      );
      this.schedule();
    };
    window.addEventListener("resize", onResize);
    this.disposers.push(() => window.removeEventListener("resize", onResize));
    this.sync();
  }

  get sideBySide(): boolean {
    return this.side;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    closeWebflowGuide();
    for (const d of this.disposers) {
      d();
    }
    for (const node of [
      this.top,
      this.rail,
      this.path,
      this.flowLine,
      this.thumbs,
      this.toolbar,
    ]) {
      node.remove();
    }
    this.host.root.removeAttribute("data-studio-frame");
    for (const scope of this.themeScopes()) {
      scope.removeAttribute("data-studio-theme");
    }
  }

  // -- The Mac window bar, merged into this one ------------------------------

  private paintHostBar(state: HostBarState): void {
    this.hostItems = state.items;
    this.title.textContent = state.site?.trim() || "Weblab Studio";
    this.sitesBtn.hidden = !state.items.sites;
    const { publish } = state.items;
    this.publishBtn.hidden = !publish;
    const dot = this.publishBtn.querySelector<HTMLElement>(`.${cls("sf-dot")}`);
    if (dot) {
      dot.hidden = !publish?.dot;
      dot.dataset.state = publish?.dot ?? "";
    }
    this.moreBtn.hidden = MORE_ITEMS.every((m) => !state.items[m.name]);
    this.hostStatus.textContent = state.status;
    this.hostStatus.hidden = !state.status;
  }

  /** Upload, Content, Branch, Site settings and the rest, in one menu. */
  private openHostMenu(): void {
    const entries: MenuEntry[] = [];
    for (const m of MORE_ITEMS) {
      const item = this.hostItems[m.name];
      if (!item) {
        continue;
      }
      entries.push({
        hint: item.badge || undefined,
        icon: m.icon,
        label: m.name === "branch" ? `Branch: ${item.label}` : m.label,
        run: () => this.host.hostBar?.run(m.name),
      });
    }
    if (entries.length) {
      createMenu(entries).open(this.moreBtn, "below");
    }
  }

  // -- Theme ---------------------------------------------------------------

  /** Studio follows the Mac's appearance, light or dark. */
  private watchTheme(): void {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const apply = (): void => {
      this.theme = mq.matches ? "light" : "dark";
      for (const scope of this.themeScopes()) {
        scope.setAttribute("data-studio-theme", this.theme);
      }
    };
    apply();
    mq.addEventListener("change", apply);
    this.disposers.push(() => mq.removeEventListener("change", apply));
    // Late-mounted chrome (the toast host, popovers) picks the theme up on the
    // next sync.
    this.applyTheme = apply;
  }

  private applyTheme: () => void = () => undefined;

  private themeScopes(): Element[] {
    return [
      this.host.root,
      ...Array.from(
        document.querySelectorAll(
          ".__airship-layer, .__airship-chrome-layer, .__airship-canvas-viewport, .__airship-toast-host"
        )
      ),
    ];
  }

  // -- Pointer: hide the toolbar while something moves ----------------------

  private watchPointer(): void {
    const down = (e: PointerEvent): void => {
      const target = e.target as Element | null;
      if (target?.closest?.(`#${this.host.root.id}`)) {
        return;
      }
      this.holdToolbar(true);
    };
    const up = (): void => {
      if (this.toolbarHeld) {
        this.holdToolbar(false);
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    this.disposers.push(() => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    });
  }

  private holdToolbar(on: boolean): void {
    this.toolbarHeld = on;
    this.host.root.toggleAttribute("data-studio-moving", on);
    if (!on) {
      this.schedule();
    }
  }

  // -- Sync ----------------------------------------------------------------

  /** Coalesce every reason to re-render into one frame. */
  schedule(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.sync());
  }

  sync(): void {
    this.applyTheme();
    this.syncBreakpoints();
    this.syncRail();
    this.syncTop();
    this.syncPath();
    this.syncThumbs();
    this.syncFlowLine();
    this.syncToolbar();
  }

  private syncTop(): void {
    this.undoBtn.disabled = !this.host.canUndo();
    this.redoBtn.disabled = !this.host.canRedo();
    const n = this.host.pendingCount();
    this.saveState.replaceChildren(
      ...(n
        ? [
            el("span", { class: cls("sf-save-dot") }),
            el("span", { text: `${n} unsaved change${n === 1 ? "" : "s"}` }),
          ]
        : [icon("check", "xs"), el("span", { text: "Saved" })])
    );
    this.saveState.classList.toggle(cls("sf-save-pending"), n > 0);
    this.sideBtn.setAttribute("aria-pressed", String(this.side));
    const editing = this.host.editing();
    this.sideBtn.toggleAttribute("aria-disabled", !editing);
    this.bpGroup.toggleAttribute("data-inactive", !editing);
    this.sideBtn.dataset.tip = editing
      ? "Show every breakpoint side by side"
      : "Back to Edit to compare breakpoints";
    const preview = this.top.querySelector<HTMLElement>(
      `.${cls("sf-preview")}`
    );
    if (preview) {
      preview.replaceChildren(
        icon(editing ? "play" : "edit", "sm"),
        el("span", { text: editing ? "Preview" : "Edit" })
      );
    }
    this.sideBtn.classList.toggle(cls("sf-on"), this.side);
  }

  private syncBreakpoints(): void {
    const slots = breakpointsOf(this.host.canvas.frames());
    const activeId = this.workingId();
    const active = this.host.canvas.frames().find((f) => f.id === activeId);
    const current = active ? breakpointOfWidth(active.width) : null;
    const buttons = slots.map((slot) => {
      const on = Boolean(slot.frame) && slot.id === current;
      const label = slot.frame
        ? `${BP_LABEL[slot.id]} · ${slot.frame.width}px`
        : `${BP_LABEL[slot.id]} · add a ${BP_LABEL[slot.id].toLowerCase()} frame first`;
      return el(
        "button",
        {
          "aria-checked": String(on),
          "aria-disabled": slot.frame ? "false" : "true",
          "aria-label": label,
          class: cls("sf-seg-btn"),
          "data-bp": slot.id,
          "data-tip": label,
          onClick: () => {
            if (!this.host.editing()) {
              return;
            }
            if (!slot.frame) {
              toast(
                `No ${BP_LABEL[slot.id]} frame yet. Add one from the frame menu.`,
                {
                  icon: "attention",
                }
              );
              return;
            }
            this.focusBreakpoint(slot.frame.id);
          },
          role: "radio",
          type: "button",
        },
        [bpIcon(slot.id)]
      );
    });
    // Rebuild only when something changed, so a focused button keeps focus.
    const key = slots
      .map(
        (s) =>
          `${s.id}:${s.frame?.id ?? "-"}:${s.frame?.width ?? 0}:${s.id === current}`
      )
      .join("|");
    if (this.bpGroup.dataset.key !== key) {
      this.bpGroup.dataset.key = key;
      this.bpGroup.replaceChildren(
        el("span", { class: cls("sf-plate") }),
        ...buttons
      );
    }
    this.placePlate();
  }

  /** The segmented control's sliding plate under the checked button. */
  private placePlate(): void {
    const plate = this.bpGroup.querySelector<HTMLElement>(
      `.${cls("sf-plate")}`
    );
    const on = this.bpGroup.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!plate) {
      return;
    }
    if (!on) {
      plate.style.opacity = "0";
      return;
    }
    plate.style.opacity = "1";
    plate.style.width = `${on.offsetWidth}px`;
    plate.style.transform = `translateX(${on.offsetLeft - 2}px)`;
  }

  private focusBreakpoint(frameId: string): void {
    if (this.side) {
      this.swap(frameId);
      return;
    }
    const twin = this.twinIn(frameId);
    const from = this.host.canvas.activeId();
    const first = from ? this.host.canvas.frameRect(from) : null;
    this.host.canvas.focus(frameId);
    // The prototype resizes the one frame from the old breakpoint's size to
    // the new one's (220 ms); a cut under reduced motion.
    const last = this.host.canvas.frameRect(frameId);
    if (first && last && from !== frameId && !reducedMotion()) {
      this.moving([
        this.pathAnim(
          frameId,
          [
            [first, 0],
            [last, 1],
          ],
          last,
          SWAP_MS,
          "cubic-bezier(.2,.8,.2,1)"
        ),
      ]);
    } else {
      this.host.redraw();
    }
    if (twin) {
      this.host.select(twin);
    }
    this.schedule();
  }

  private syncRail(): void {
    const open = this.host.leftOpen();
    const tab = this.host.leftTab();
    for (const [id, btn] of this.railBtns) {
      btn.setAttribute("aria-pressed", String(open && id === tab));
    }
    this.zoomBtn.textContent = `${Math.round(this.host.canvas.scale() * 100)}%`;
  }

  private onRail(id: string, later?: string): void {
    if (later) {
      laterRelease(later);
      return;
    }
    if (id === "add") {
      // The Add panel hands focus back when it closes; a focus ring left on
      // "+" would read as a panel still open.
      this.railBtns.get("add")?.blur();
      this.host.addElement();
      return;
    }
    const tab = id as StudioLeftTab;
    // The active item closes its panel, as in Webflow.
    if (this.host.leftOpen() && this.host.leftTab() === tab) {
      this.host.showLeft(null);
    } else {
      this.host.showLeft(tab);
    }
    this.navFolded = null;
    this.afterLayout();
  }

  private toggleLeft(): void {
    this.host.showLeft(this.host.leftOpen() ? null : this.host.leftTab());
    this.navFolded = null;
    this.afterLayout();
  }

  private afterLayout(): void {
    this.host.onLayout();
    // Either view is laid out for the canvas it has; a panel changes that.
    this.host.canvas.arrange(
      this.side,
      this.host.canvas.activeId(),
      this.slots
    );
    this.schedule();
  }

  /** The rail's "?": the shortcuts sheet and the Webflow guide. */
  private openHelpMenu(): void {
    createMenu([
      {
        command: "help.shortcuts",
        label: "Keyboard shortcuts",
        run: () => this.host.openShortcuts(),
      },
      {
        label: "Coming from Webflow",
        run: () => this.openWebflowGuide(),
      },
    ]).open(this.helpBtn, "above");
  }

  openWebflowGuide(): void {
    openWebflowGuide({
      can: (target) => this.canShow(target),
      show: (target) => this.showMe(target),
    });
  }

  private canShow(target: ShowTarget): boolean {
    if ("run" in target) {
      if (target.run === "publish" || target.run === "settings") {
        return Boolean(this.hostItems[target.run]);
      }
      return true;
    }
    if ("bar" in target) {
      return this.barNode(target.bar) !== null;
    }
    return true;
  }

  private barNode(
    bar: "breakpoints" | "path" | "preview" | "save"
  ): HTMLElement | null {
    switch (bar) {
      case "breakpoints":
        return this.bpGroup.parentElement;
      case "path":
        return this.path;
      case "preview":
        return this.top.querySelector<HTMLElement>(`.${cls("sf-preview")}`);
      default:
        return this.saveState;
    }
  }

  /**
   * "Show me" from the Webflow guide: open the place a row names, then flash
   * the editor's own highlight over it so the eye lands there.
   */
  showMe(target: ShowTarget): void {
    if ("bar" in target) {
      // The path names nothing until something is selected.
      if (target.bar === "path") {
        this.ensureSelection();
      }
      this.point(() => this.barNode(target.bar));
      return;
    }
    if ("rail" in target) {
      this.point(() => this.railBtns.get(target.rail) ?? null);
      return;
    }
    if ("run" in target) {
      this.showRun(target.run);
      return;
    }
    // A panel lives in Edit; Preview has none to show.
    if (!this.host.editing()) {
      this.host.setEditing(true);
    }
    this.host.unhidePanels();
    if ("left" in target) {
      this.host.showLeft(target.left);
      this.navFolded = null;
      this.afterLayout();
      const { heading } = target;
      this.point(() =>
        heading
          ? this.headingIn(this.host.panel("left"), heading)
          : this.host.panel("left")
      );
      return;
    }
    // The Style tab's class, scope and state controls show once an element
    // is selected; with nothing selected the tab is an empty prompt.
    // Settings and Interactions say what is coming only for a selection.
    // Not the Agent: a selection would narrow what it is asked to change.
    if (
      target.part ||
      target.right === "settings" ||
      target.right === "interactions"
    ) {
      this.ensureSelection();
    }
    this.host.openRight();
    this.host.selectRightTab(target.right);
    this.afterLayout();
    const { part } = target;
    this.point(() => {
      const panel = this.host.panel("right");
      if (part) {
        const node = panel?.querySelector<HTMLElement>(STYLE_PART[part]);
        node?.scrollIntoView({ block: "nearest" });
        return node ?? panel;
      }
      // The tab button: the panel body carries a data-tab of its own.
      return (
        panel?.querySelector<HTMLElement>(
          `.${cls("insp-tab")}[data-tab="${target.right}"]`
        ) ?? panel
      );
    });
  }

  private showRun(run: "add" | "palette" | "publish" | "settings"): void {
    if (run === "add") {
      this.host.addElement();
      this.point(() => this.railBtns.get("add") ?? null);
      return;
    }
    if (run === "palette") {
      this.host.openPalette();
      return;
    }
    // The Mac app takes a picture of the editor under its panel; wait until
    // the guide has gone from the screen so the picture is not of the guide.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        window.setTimeout(() => this.host.hostBar?.run(run), 32);
      })
    );
  }

  /** A heading inside a panel, by its words, scrolled into view. */
  private headingIn(
    panel: HTMLElement | null,
    words: string
  ): HTMLElement | null {
    const node = Array.from(
      panel?.querySelectorAll<HTMLElement>("*") ?? []
    ).find((n) => n.childElementCount === 0 && n.textContent?.trim() === words);
    node?.scrollIntoView({ block: "nearest" });
    return node ?? panel;
  }

  /**
   * With nothing selected, select the first named element of the page you
   * are working on, so the controls a row names are there to see.
   */
  private ensureSelection(): void {
    if (this.host.selection()) {
      return;
    }
    const id = this.host.canvas.activeId();
    const doc = id ? this.host.canvas.frameDocument(id) : null;
    const named = (n: Element): boolean =>
      Array.from(n.classList).some(
        (c) => !(c.startsWith("__") || c.includes("["))
      );
    // The page's heading before its first link: tried in this order.
    const node = [...NAMED_FIRST, "[class]"]
      .map((sel) =>
        Array.from(doc?.body?.querySelectorAll(sel) ?? []).find(named)
      )
      .find(Boolean);
    if (node) {
      this.host.select(node);
    }
  }

  /** The inspector's flash, over a piece of Studio's own frame. */
  private point(find: () => HTMLElement | null): void {
    // After a panel has slid in, so the flash lands where it ends up.
    window.setTimeout(() => {
      const node = find();
      const r = node?.getBoundingClientRect();
      if (!(r && r.width > 0 && r.height > 0)) {
        return;
      }
      const box = el("div", {
        "aria-hidden": "true",
        class: `${cls("flash-box")} ${cls("sf-point")}`,
        style: `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`,
      });
      this.host.root.append(box);
      window.setTimeout(() => box.remove(), POINT_MS);
    }, POINT_DELAY_MS);
  }

  private openZoomMenu(): void {
    createMenu([
      {
        command: "view.zoomIn",
        icon: "plus",
        label: "Zoom in",
        run: () => this.host.canvas.zoomIn(),
      },
      {
        command: "view.zoomOut",
        icon: "minus",
        label: "Zoom out",
        run: () => this.host.canvas.zoomOut(),
      },
      {
        command: "view.zoomToFit",
        icon: "fit",
        label: "Zoom to fit",
        run: () => this.host.canvas.zoomToFit(),
      },
    ]).open(this.zoomBtn, "above");
  }

  // -- Side by side --------------------------------------------------------

  setSide(on: boolean): void {
    if (on === this.side) {
      return;
    }
    this.side = on;
    this.host.root.toggleAttribute("data-studio-side", on);
    const working = this.workingId();
    if (on) {
      this.foldNavForSide();
      this.slots = this.host.canvas
        .frames()
        .map((f) => f.id)
        .filter((id) => id !== working);
      this.host.onLayout();
    }
    this.morph(working, () => {
      // Leaving: the Navigator comes back as the frame starts to move, not
      // while the thumbnails are still fading out.
      if (!on && this.navFolded) {
        this.host.showLeft(this.navFolded);
        this.navFolded = null;
      }
      if (!on) {
        this.host.onLayout();
      }
      this.host.canvas.arrange(on, working, this.slots);
    });
    this.schedule();
  }

  /**
   * Below 1366 px the Navigator folds away, and above it too when the large
   * frame would otherwise drop under 50%. It comes back when Side by side
   * ends.
   */
  private foldNavForSide(): void {
    if (!this.host.leftOpen()) {
      return;
    }
    const active = this.host.canvas
      .frames()
      .find((f) => f.id === this.workingId());
    const withNav = window.innerWidth - RAIL_W - LEFT_W - RIGHT_W - 8 - 56;
    const cramped =
      active !== undefined && fitScale(withNav, active.width) < 0.5;
    if (window.innerWidth < COLLAPSE_NAV_BELOW || cramped) {
      this.navFolded = this.host.leftTab();
      this.host.showLeft(null);
    }
  }

  /** The frame you are working in: the selection's, else the active one. */
  private workingId(): string | null {
    const node = this.host.selection();
    return (
      (node ? this.host.canvas.frameOf(node) : null) ??
      this.host.canvas.activeId()
    );
  }

  /** Make a thumbnail the large frame, with the approved shared-element swap. */
  private swap(frameId: string): void {
    if (frameId === this.host.canvas.activeId()) {
      return;
    }
    const twin = this.twinIn(frameId);
    const previous = this.host.canvas.activeId();
    const index = this.slots.indexOf(frameId);
    if (previous && index !== -1) {
      this.slots = this.slots.map((id) => (id === frameId ? previous : id));
    }
    this.choreograph(frameId, previous, index, () =>
      this.host.canvas.arrange(true, frameId, this.slots)
    );
    if (twin) {
      this.host.select(twin);
    }
    this.schedule();
  }

  /**
   * The same element in another frame: the same child-index path from
   * <body>. Every frame runs the same page, so the path is the element as
   * that breakpoint draws it. Null when that frame's page differs there.
   */
  private twinIn(frameId: string): Element | null {
    const node = this.host.selection();
    const doc = this.host.canvas.frameDocument(frameId);
    if (!(node && doc?.body) || node.ownerDocument === doc) {
      return null;
    }
    const path: number[] = [];
    let cur: Element | null = node;
    while (cur && cur !== node.ownerDocument.body) {
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        return null;
      }
      path.unshift(Array.prototype.indexOf.call(parent.children, cur));
      cur = parent;
    }
    let found: Element | null = doc.body;
    for (const i of path) {
      found = found?.children[i] ?? null;
    }
    return found && found.tagName === node.tagName ? found : null;
  }

  // -- Frame motion ----------------------------------------------------------

  /** Screen rects of every frame, by id. */
  private frameRects(): Map<string, Box> {
    const out = new Map<string, Box>();
    for (const f of this.host.canvas.frames()) {
      const r = this.host.canvas.frameRect(f.id);
      if (r) {
        out.set(f.id, r);
      }
    }
    return out;
  }

  private frameEl(id: string): HTMLElement | null {
    return (
      Array.from(
        document.querySelectorAll<HTMLElement>(".__airship-frame")
      ).find((n) => n.dataset.frame === id) ?? null
    );
  }

  /**
   * Play one frame along screen rects to where it now is. Each step is
   * `[rect, offset]`; the frame keeps its own scale underneath, so a step
   * is a translate in the canvas's space plus a stretch to the step's size.
   */
  private pathAnim(
    id: string,
    steps: readonly [Box, number][],
    end: Box,
    duration: number,
    easing: string
  ): Animation | null {
    const node = this.frameEl(id);
    if (!(node && end.width > 0 && end.height > 0)) {
      return null;
    }
    const zoom = this.host.canvas.scale() || 1;
    // Steps are measured from the frame's top-left corner, so they must
    // scale from it too. A frame at full size has no origin of its own.
    node.style.transformOrigin = "0 0";
    const last = node.style.transform || "none";
    const base = last === "none" ? "" : last;
    return node.animate(
      steps.map(([r, offset]) => ({
        offset,
        transform: `translate(${(r.left - end.left) / zoom}px, ${(r.top - end.top) / zoom}px) ${base} scale(${r.width / end.width}, ${r.height / end.height})`,
      })),
      { duration, easing }
    );
  }

  private fade(
    id: string,
    from: number,
    to: number,
    opts: KeyframeAnimationOptions
  ) {
    return (
      this.frameEl(id)?.animate([{ opacity: from }, { opacity: to }], opts) ??
      null
    );
  }

  /** Hide outlines and labels while frames move; redraw once they land. */
  private moving(anims: (Animation | null)[]): void {
    this.host.root.toggleAttribute("data-studio-moving", true);
    Promise.all(anims.map((a) => a?.finished.catch(() => undefined))).then(
      () => {
        if (!this.toolbarHeld) {
          this.host.root.toggleAttribute("data-studio-moving", false);
        }
        this.host.redraw();
        this.schedule();
      }
    );
  }

  /**
   * Entering or leaving Side by side, as the prototype does it: the frame you
   * work in morphs from where it was to where it lands (200 ms), and the
   * other frames fade in once it has (150 ms after a 220 ms wait). Leaving
   * fades the thumbnails out first. Reduced motion is a plain cut.
   */
  private morph(working: string | null, change: () => void): void {
    if (reducedMotion()) {
      change();
      this.host.redraw();
      return;
    }
    const others = this.host.canvas
      .frames()
      .map((f) => f.id)
      .filter((id) => id !== working);
    const run = (): void => {
      const first = this.frameRects();
      change();
      const last = this.frameRects();
      const anims: (Animation | null)[] = [];
      const a = working ? first.get(working) : undefined;
      const b = working ? last.get(working) : undefined;
      if (working && a && b) {
        anims.push(
          this.pathAnim(
            working,
            [
              [a, 0],
              [b, 1],
            ],
            b,
            200,
            "cubic-bezier(.2,.8,.2,1)"
          )
        );
      }
      for (const id of others) {
        anims.push(
          this.fade(id, 0, 1, {
            delay: 220,
            duration: 150,
            easing: "ease-out",
            fill: "backwards",
          })
        );
      }
      this.moving(anims);
    };
    if (this.side) {
      run();
      return;
    }
    // Leaving: the thumbnails and the cascade line go first.
    this.host.root.toggleAttribute("data-studio-moving", true);
    const outs = others.map((id) =>
      this.fade(id, 1, 0, {
        duration: 150,
        easing: "ease-out",
        fill: "forwards",
      })
    );
    Promise.all(outs.map((o) => o?.finished.catch(() => undefined))).then(
      () => {
        run();
        for (const o of outs) {
          o?.cancel();
        }
      }
    );
  }

  /**
   * The approved shared-element swap between a thumbnail and the large frame
   * (220 ms, ease-out). The two pages pass in separate lanes on the same side
   * of the parked thumbnail: each reaches its lane by 30%, crosses by 68%,
   * and settles into place by the end, so they never slide across each other
   * or across the parked thumbnail. When both fit at thumbnail size the
   * incoming page crosses at its thumbnail size and only grows once it has
   * arrived. Ported from the prototype's `switchCompareFrame`.
   */
  private choreograph(
    bp: string,
    previous: string | null,
    index: number,
    change: () => void
  ): void {
    const first = this.frameRects();
    change();
    if (reducedMotion() || !previous) {
      this.host.redraw();
      return;
    }
    const paths = swapPaths({
      bp,
      first,
      index,
      last: this.frameRects(),
      parked: this.slots.filter((id) => id !== previous),
      previous,
      view: this.canvasArea(),
    });
    if (!paths) {
      this.host.redraw();
      return;
    }
    const anims: (Animation | null)[] = [];
    for (const [id, { end, steps }] of paths) {
      anims.push(this.pathAnim(id, steps, end, SWAP_MS, "ease-out"));
    }
    this.moving(anims);
  }

  /**
   * Side by side's one line above the frames: the breakpoints in cascade
   * order, the active one marked, and where its changes go.
   */
  private syncFlowLine(): void {
    if (!(this.side && this.host.editing())) {
      this.flowLine.replaceChildren();
      return;
    }
    const frames = this.host.canvas.frames();
    const active = frames.find((f) => f.id === this.workingId());
    const current = active ? breakpointOfWidth(active.width) : "desktop";
    const order: BreakpointId[] =
      this.host.cascade() === "min"
        ? ["phone", "tablet", "desktop"]
        : ["desktop", "tablet", "phone"];
    const present = new Set(frames.map((f) => breakpointOfWidth(f.width)));
    const at = order.indexOf(current);
    const parts: (HTMLElement | string)[] = [];
    order.forEach((id, i) => {
      if (i > 0) {
        parts.push(
          el("span", { "aria-hidden": "true", class: cls("sf-flow-sep") }, [
            icon("chev-right", "xs"),
          ])
        );
      }
      const chip = el("span", { class: cls("sf-flow-chip") }, [
        bpIcon(id),
        el("span", { text: BP_LABEL[id] }),
      ]);
      chip.classList.toggle(cls("sf-on"), id === current);
      chip.classList.toggle(cls("sf-off"), i < at || !present.has(id));
      parts.push(chip);
    });
    const after = order.slice(at + 1).filter((id) => present.has(id));
    const verb = this.host.cascade() === "min" ? "up" : "down";
    const text = after.length
      ? `Changes on ${BP_LABEL[current]} flow ${verb} to ${after.map((id) => BP_LABEL[id]).join(" and ")}.`
      : `Changes on ${BP_LABEL[current]} stay on ${BP_LABEL[current]}.`;
    parts.push(el("span", { class: cls("sf-flow-text"), text }));
    this.flowLine.replaceChildren(...parts);
  }

  private syncThumbs(): void {
    if (!(this.side && this.host.editing())) {
      this.thumbs.replaceChildren();
      return;
    }
    const activeId = this.host.canvas.activeId();
    const covers: HTMLElement[] = [];
    for (const f of this.host.canvas.frames()) {
      if (f.id === activeId) {
        continue;
      }
      const r = this.host.canvas.frameRect(f.id);
      if (!r) {
        continue;
      }
      const bp = BP_LABEL[breakpointOfWidth(f.width)];
      covers.push(
        el(
          "button",
          {
            "aria-label": `Work in ${bp} (${f.width}px)`,
            class: cls("sf-thumb"),
            "data-tip": `Work in ${bp}`,
            onClick: () => this.swap(f.id),
            style: `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`,
            type: "button",
          },
          []
        )
      );
    }
    this.thumbs.replaceChildren(...covers);
  }

  // -- Selection path ------------------------------------------------------

  private syncPath(): void {
    const node = this.host.selection();
    if (!(node && this.host.editing())) {
      this.path.replaceChildren(
        el("span", { class: cls("sf-path-empty"), text: "Nothing selected" })
      );
      return;
    }
    const chain = pathOf(node, (n) => n.tagName.toLowerCase() === "body");
    const parts: HTMLElement[] = [];
    chain.forEach((n, i) => {
      if (i > 0) {
        parts.push(
          el("span", { "aria-hidden": "true", class: cls("sf-path-sep") }, [
            icon("chev-right", "xs"),
          ])
        );
      }
      const current = n === node;
      parts.push(
        el(
          "button",
          {
            "aria-current": current ? "true" : "false",
            class: cls("sf-path-btn"),
            onClick: () => this.host.select(n),
            type: "button",
          },
          [el("span", { text: nodeLabel(n) })]
        )
      );
    });
    this.path.replaceChildren(...parts);
    this.path.scrollLeft = this.path.scrollWidth;
  }

  // -- Selection toolbar ---------------------------------------------------

  private syncToolbar(): void {
    this.syncToolbarInner();
    // The name tag reads the toolbar's spot; redraw it when that changed.
    const key = `${this.toolbar.hasAttribute("data-shown")}|${this.toolbar.dataset.side ?? ""}|${this.toolbarHeld}`;
    if (key !== this.tagKey) {
      this.tagKey = key;
      this.host.redraw();
    }
  }

  private tagKey = "";

  private syncToolbarInner(): void {
    const node = this.host.selection();
    const rect = node ? this.host.screenRect(node) : null;
    const show =
      Boolean(node && rect) && this.host.editing() && !this.host.isGesturing();
    this.toolbar.toggleAttribute("data-shown", show);
    if (!(node && rect && show)) {
      return;
    }
    this.renderToolbar(node);
    const area = this.canvasArea();
    const visible =
      rect.top + rect.height > area.top &&
      rect.top < area.top + area.height &&
      rect.left + rect.width > area.left &&
      rect.left < area.left + area.width;
    if (!visible) {
      this.toolbar.toggleAttribute("data-shown", false);
      return;
    }
    const spot = this.placement(node, rect)?.spot;
    if (!spot) {
      this.toolbar.toggleAttribute("data-shown", false);
      return;
    }
    this.toolbar.style.left = `${Math.round(spot.left)}px`;
    this.toolbar.style.top = `${Math.round(spot.top)}px`;
    this.toolbar.dataset.side = spot.side;
  }

  /**
   * What must stay readable around the selection, as the prototype weighs
   * it: the letters of nearby text and buttons (6), pictures (2). Empty
   * padding is free space. Only things within reach of the toolbar count.
   */
  private contentNear(node: Element, rect: Box): Content[] {
    const reach = 360;
    const near = (b: Box): boolean =>
      b.top < rect.top + rect.height + reach &&
      b.top + b.height > rect.top - reach;
    const skip = (n: Element): boolean =>
      n === node || node.contains(n) || n.contains(node);
    return [
      ...this.textRects(node.ownerDocument, skip, near),
      ...this.boxRects(node.ownerDocument, skip, near),
      ...this.paintedRects(node.ownerDocument, skip, near),
    ];
  }

  /** The lines of nearby text, letter boxes only. */
  private textRects(
    doc: Document,
    skip: (n: Element) => boolean,
    near: (b: Box) => boolean
  ): Content[] {
    const out: Content[] = [];
    for (const n of Array.from(doc.querySelectorAll(TEXT_SELECTOR))) {
      if (out.length > 300) {
        break;
      }
      if (skip(n) || !hasOwnText(n)) {
        continue;
      }
      const range = doc.createRange();
      range.selectNodeContents(n);
      for (const q of Array.from(range.getClientRects())) {
        const b = this.host.toScreen(n, q);
        if (b && near(b)) {
          out.push({ box: b, weight: 6 });
        }
      }
    }
    return out;
  }

  /**
   * Boxes painted with a background image: on real sites, most pictures.
   * Only boxes near the selection are styled-checked, and at most 600.
   */
  private paintedRects(
    doc: Document,
    skip: (n: Element) => boolean,
    near: (b: Box) => boolean
  ): Content[] {
    const out: Content[] = [];
    const win = doc.defaultView;
    if (!win) {
      return out;
    }
    const all = Array.from(doc.body?.querySelectorAll("*") ?? []).slice(0, 600);
    for (const n of all) {
      if (skip(n) || MEDIA_TAG.test(n.tagName)) {
        continue;
      }
      const b = this.host.screenRect(n);
      if (!(b && b.width > 0 && b.height > 0 && near(b))) {
        continue;
      }
      if (win.getComputedStyle(n).backgroundImage !== "none") {
        out.push({ box: b, weight: 2 });
      }
    }
    return out;
  }

  /** Buttons, links and pictures, by their whole box. */
  private boxRects(
    doc: Document,
    skip: (n: Element) => boolean,
    near: (b: Box) => boolean
  ): Content[] {
    const out: Content[] = [];
    for (const n of Array.from(doc.querySelectorAll(PRESS_OR_MEDIA))) {
      if (out.length > 60) {
        break;
      }
      const b = skip(n) ? null : this.host.screenRect(n);
      if (b && b.width > 0 && near(b)) {
        out.push({ box: b, weight: MEDIA_TAG.test(n.tagName) ? 2 : 6 });
      }
    }
    return out;
  }

  /** Editor chrome the toolbar must leave readable: frame names and the
   * cascade line above Side by side. */
  private chromeRects(): Box[] {
    // Frame names, the tool bar along the bottom and the component bar on top:
    // the selection toolbar used to land on the tool bar for tall selections.
    const boxes = Array.from(
      document.querySelectorAll<HTMLElement>(
        `.__airship-fc-label, .${cls("bar")}, .${cls("cmp-bar")}`
      )
    ).map((n) => n.getBoundingClientRect());
    if (this.side) {
      boxes.push(this.flowLine.getBoundingClientRect());
    }
    return boxes
      .filter((b) => b.width > 0 && b.height > 0)
      .map((b) => ({
        height: b.height,
        left: b.left,
        top: b.top,
        width: b.width,
      }));
  }

  private placed: {
    key: string;
    node: Element;
    result: { spot: ToolbarSpot; tag: TagPlace } | null;
  } | null = null;

  /**
   * The toolbar's spot and the name tag's place, decided together. Kept
   * while the canvas pans or zooms (nothing is shown then), and recomputed
   * once the selection's box, the toolbar or the frame settles.
   */
  private placement(
    node: Element,
    rect: Box
  ): { spot: ToolbarSpot; tag: TagPlace } | null {
    const key = [
      Math.round(rect.left),
      Math.round(rect.top),
      Math.round(rect.width),
      Math.round(rect.height),
      this.toolbar.hasAttribute("data-shown"),
      this.toolbarHeld,
      this.toolbar.offsetWidth,
    ].join("|");
    const last = this.placed;
    if (last?.node === node && (last.key === key || this.host.isGesturing())) {
      return last.result;
    }
    const result = this.computePlacement(node, rect);
    this.placed = { key, node, result };
    return result;
  }

  private computePlacement(
    node: Element,
    rect: Box
  ): { spot: ToolbarSpot; tag: TagPlace } | null {
    const frameId = this.host.canvas.frameOf(node);
    const frame = frameId ? this.host.canvas.frameRect(frameId) : null;
    if (!frame) {
      return null;
    }
    const content = this.contentNear(node, rect);
    const shown =
      this.toolbar.hasAttribute("data-shown") && this.host.editing();
    const spot = placeToolbar({
      area: this.canvasArea(),
      avoid: this.chromeRects(),
      content,
      frame,
      selection: rect,
      size: {
        height: this.toolbar.offsetHeight || 40,
        width: this.toolbar.offsetWidth || 340,
      },
    });
    const tag = placeTag({
      content,
      frame,
      selection: rect,
      size: {
        height: 20,
        width: Math.min(260, nodeLabel(node).length * 7 + 80),
      },
      toolbar: shown && !this.toolbarHeld ? spot.side : null,
    });
    return { spot, tag };
  }

  /** The canvas between the bars and panels, in screen px. */
  private canvasArea(): Box {
    const left = RAIL_W + (this.host.leftOpen() ? LEFT_W : 0);
    const top = this.top.getBoundingClientRect().bottom || TOP_H;
    return {
      height: window.innerHeight - top - PATH_H,
      left,
      top,
      width: window.innerWidth - left - RIGHT_W,
    };
  }

  private renderToolbar(node: Element): void {
    const state = this.host.state();
    const key = `${nodeLabel(node)}|${node.tagName}|${state ?? ""}|${this.fillOf(node)}`;
    if (this.toolbar.dataset.key === key && this.toolbar.childElementCount) {
      return;
    }
    this.toolbar.dataset.key = key;
    const tag = node.tagName.toLowerCase();
    const textLike = TEXT_TAG.test(tag) || hasOwnText(node);
    const fillProp =
      textLike && !PRESS_TAG.test(tag) ? "color" : "background-color";
    const classBtn = el(
      "button",
      {
        "aria-label": `Class: ${nodeLabel(node)}`,
        class: `${cls("sf-btn")} ${cls("sf-tb-class")}`,
        "data-tip": "Classes on this element",
        onClick: () => this.host.classMenu(classBtn),
        type: "button",
      },
      [
        icon(nodeIcon(node), "sm"),
        el("span", { class: cls("sf-tb-name"), text: nodeLabel(node) }),
        icon("chev-down", "xs"),
      ]
    );
    const parts: HTMLElement[] = [
      classBtn,
      el("span", { class: cls("sf-sep") }),
    ];
    if (textLike) {
      parts.push(
        this.iconBtn(
          "tool-text",
          "Edit text",
          () => this.host.editText(),
          undefined,
          "sf-tb-btn"
        )
      );
    }
    if (linkOf(node)) {
      parts.push(
        this.iconBtn(
          "proto-open-link",
          "Link",
          () => this.host.openLink(),
          undefined,
          "sf-tb-btn"
        )
      );
    }
    const swatch = el("span", { class: cls("sf-swatch") });
    swatch.style.background = this.fillOf(node) || "transparent";
    const fillBtn = el(
      "button",
      {
        "aria-label": fillProp === "color" ? "Text colour" : "Fill",
        class: `${cls("sf-btn")} ${cls("sf-tb-btn")} ${cls("sf-tb-fill")}`,
        "data-tip": fillProp === "color" ? "Text colour" : "Fill",
        onClick: () => this.host.openFill(fillBtn, fillProp),
        type: "button",
      },
      [swatch]
    );
    parts.push(fillBtn, el("span", { class: cls("sf-sep") }));
    const stateBtn = el(
      "button",
      {
        "aria-label": `State: ${stateLabel(state)}`,
        class: `${cls("sf-btn")} ${cls("sf-tb-state")}${state ? ` ${cls("sf-on")}` : ""}`,
        "data-tip": "Style this element in a state",
        onClick: () => this.openStateMenu(stateBtn),
        type: "button",
      },
      [
        icon("proto-hover", "sm"),
        el("span", { text: stateLabel(state) }),
        icon("chev-down", "xs"),
      ]
    );
    const moreBtn = this.iconBtn(
      "more",
      "More",
      () => this.host.contextMenu(moreBtn),
      undefined,
      "sf-tb-btn"
    );
    parts.push(stateBtn, el("span", { class: cls("sf-sep") }), moreBtn);
    this.toolbar.replaceChildren(...parts);
  }

  private fillOf(node: Element): string {
    const win = node.ownerDocument.defaultView;
    if (!win) {
      return "";
    }
    const cs = win.getComputedStyle(node);
    const tag = node.tagName.toLowerCase();
    const textLike = TEXT_TAG.test(tag);
    return textLike ? cs.color : cs.backgroundColor;
  }

  private openStateMenu(anchor: HTMLElement): void {
    const current = this.host.state();
    const entries: MenuEntry[] = [
      { header: "Style this element when it is…" },
      ...STUDIO_STATES.map((s) => ({
        label: s.label,
        on: s.state === current,
        run: () => {
          this.host.setState(s.state);
          this.toolbar.dataset.key = "";
          this.schedule();
        },
      })),
    ];
    createMenu(entries).open(anchor, "below");
  }

  // -- Helpers -------------------------------------------------------------

  private iconBtn(
    name: IconName,
    label: string,
    run: () => void,
    command?: Parameters<typeof tip>[1],
    extra?: string
  ): HTMLButtonElement {
    return el(
      "button",
      {
        "aria-label": label,
        class: `${cls("sf-icon")}${extra ? ` ${cls(extra)}` : ""}`,
        onClick: run,
        type: "button",
        ...tip(label, command),
      },
      [icon(name, extra === "sf-rail-btn" ? "md" : "sm")]
    ) as HTMLButtonElement;
  }

  /** Title for the left panel's head, from the rail's words. */
  static leftLabel(tab: StudioLeftTab): string {
    return LEFT_LABEL[tab];
  }

  /** A rail button, to anchor a small prompt next to the panel it opened. */
  railButton(id: string): HTMLElement | null {
    return this.railBtns.get(id) ?? null;
  }
}
