import type { PseudoState } from "@airship/protocol";
import { cls, el } from "../dom";
import { type IconName, icon } from "../icons";
import { tip } from "../keys/registry";
import { createMenu, type MenuEntry } from "../popover-host";
import { toast } from "../toast";
import type { StudioCanvas } from "./canvas-api";
import {
  type Box,
  type BreakpointId,
  breakpointOfWidth,
  breakpointsOf,
  fitScale,
  pathOf,
  placeToolbar,
} from "./layout";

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

export type StudioLeftTab = "layers" | "pages" | "assets" | "variables";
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
  openShortcuts: () => void;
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
  undo: () => void;
}

const RAIL: readonly {
  id: StudioLeftTab | "add" | "components" | "cms";
  icon: IconName;
  label: string;
  later?: string;
}[] = [
  { icon: "plus", id: "add", label: "Add" },
  { icon: "layer-group", id: "layers", label: "Navigator" },
  {
    icon: "component",
    id: "components",
    label: "Components",
    later: "Components",
  },
  { icon: "page", id: "pages", label: "Pages" },
  { icon: "database", id: "cms", label: "CMS", later: "CMS collections" },
  { icon: "image", id: "assets", label: "Assets" },
  { icon: "var-color", id: "variables", label: "Variables" },
];

const LEFT_LABEL: Record<StudioLeftTab, string> = {
  assets: "Assets",
  layers: "Navigator",
  pages: "Pages",
  variables: "Variables",
};

/** Below this window width, Side by side folds the Navigator away. */
export const COLLAPSE_NAV_BELOW = 1366;

/** The approved panel widths. */
export const LEFT_W = 280;
export const RIGHT_W = 320;
export const TOP_H = 56;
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
  const cls0 = Array.from(node.classList).find((c) => !c.startsWith("__"));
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
  private readonly zoomBtn: HTMLElement;
  private readonly railBtns = new Map<string, HTMLElement>();
  private side = false;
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
        "aria-pressed": "false",
        class: `${cls("sf-btn")} ${cls("sf-side")}`,
        ...tip("Show every breakpoint side by side"),
        onClick: () => this.setSide(!this.side),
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
    const right: HTMLElement[] = [this.undoBtn, this.redoBtn];
    if (!host.hosted) {
      right.push(
        el("span", { class: cls("sf-sep") }),
        el(
          "button",
          {
            class: `${cls("sf-btn")} ${cls("sf-btn-outline")}`,
            ...tip("Use the page as a visitor would"),
            onClick: () => host.setEditing(!host.editing()),
            type: "button",
          },
          [icon("play", "sm"), el("span", { text: "Preview" })]
        )
      );
    }
    this.top = el(
      "header",
      { "aria-label": "Editor bar", class: cls("sf-top") },
      [
        el("div", { class: cls("sf-top-l") }, [
          el("span", { class: cls("sf-brand") }, [icon("logo", "md")]),
          el("span", { class: cls("sf-title"), text: "Weblab Studio" }),
          this.saveState,
        ]),
        el("div", { class: cls("sf-top-mid") }, [
          this.bpGroup,
          el("span", { class: cls("sf-sep") }),
          this.sideBtn,
        ]),
        el("div", { class: cls("sf-top-r") }, right),
      ]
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
      this.iconBtn(
        "question",
        "Keyboard shortcuts",
        () => host.openShortcuts(),
        "help.shortcuts",
        "sf-rail-btn"
      ),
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
    host.canvas.onChange(() => this.schedule());
    const onResize = (): void => {
      if (this.side) {
        this.foldNavForSide();
        this.host.onLayout();
        this.host.canvas.arrange(true, this.host.canvas.activeId());
      }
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
        ? [el("span", { text: `${n} unsaved change${n === 1 ? "" : "s"}` })]
        : [icon("check", "xs"), el("span", { text: "Saved" })])
    );
    this.saveState.classList.toggle(cls("sf-save-pending"), n > 0);
    this.sideBtn.setAttribute("aria-pressed", String(this.side));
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
    this.host.canvas.focus(frameId);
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
    if (this.side) {
      this.host.canvas.arrange(true, this.host.canvas.activeId());
    }
    this.schedule();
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
    if (on) {
      this.foldNavForSide();
    } else if (this.navFolded) {
      this.host.showLeft(this.navFolded);
      this.navFolded = null;
    }
    this.host.onLayout();
    const working = this.workingId();
    this.flip(() => this.host.canvas.arrange(on, working));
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
    this.flip(() => this.host.canvas.arrange(true, frameId));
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

  /**
   * FLIP: measure every frame, change the arrangement, then play each frame
   * from where it was to where it is now. 240 ms, and a plain cut under
   * reduced motion. The selection toolbar and frame labels stay hidden while
   * frames are moving, so nothing points at a box mid-flight.
   */
  private flip(change: () => void): void {
    const ids = this.host.canvas.frames().map((f) => f.id);
    const before = new Map<string, Box>();
    for (const id of ids) {
      const r = this.host.canvas.frameRect(id);
      if (r) {
        before.set(id, r);
      }
    }
    change();
    if (reducedMotion()) {
      this.host.redraw();
      return;
    }
    this.host.root.toggleAttribute("data-studio-moving", true);
    const els = Array.from(
      document.querySelectorAll<HTMLElement>(".__airship-frame")
    );
    const anims: Animation[] = [];
    const zoom = this.host.canvas.scale() || 1;
    for (const id of ids) {
      const a = before.get(id);
      const b = this.host.canvas.frameRect(id);
      const node = els.find((n) => n.dataset.frame === id) ?? null;
      if (!(a && b && node && b.width > 0)) {
        continue;
      }
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      const s = a.width / b.width;
      const end = node.style.transform || "none";
      const base = end === "none" ? "" : end;
      anims.push(
        node.animate(
          [
            {
              transform: `translate(${dx / zoom}px, ${dy / zoom}px) ${base} scale(${s})`,
            },
            { transform: end },
          ],
          { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" }
        )
      );
    }
    Promise.all(anims.map((x) => x.finished.catch(() => undefined))).then(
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
   * Side by side's one line above the frames: the breakpoints in cascade
   * order, the active one marked, and where its changes go.
   */
  private syncFlowLine(): void {
    if (!this.side) {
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
    if (!this.side) {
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
    const avoid: Box[] = [];
    for (const near of this.neighbours(node)) {
      const r = this.host.screenRect(near);
      if (r) {
        avoid.push(r);
      }
    }
    const spot = placeToolbar({
      area,
      avoid,
      selection: rect,
      size: {
        height: this.toolbar.offsetHeight || 40,
        width: this.toolbar.offsetWidth || 300,
      },
    });
    this.toolbar.style.left = `${Math.round(spot.left)}px`;
    this.toolbar.style.top = `${Math.round(spot.top)}px`;
    this.toolbar.dataset.side = spot.side;
  }

  /**
   * What the toolbar must not cover: the selection's siblings and its
   * parent's siblings, so text near the selection stays readable.
   */
  private neighbours(node: Element): Element[] {
    const out: Element[] = [];
    for (const level of [node, node.parentElement]) {
      const parent = level?.parentElement;
      if (!(level && parent) || parent === node.ownerDocument.body) {
        continue;
      }
      for (const sib of Array.from(parent.children)) {
        if (sib !== level && out.length < 24) {
          out.push(sib);
        }
      }
    }
    return out;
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
}
