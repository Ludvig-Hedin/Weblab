import type {
  CreateJobRequest,
  PseudoState,
  SourceLocation,
  StudioBreakpoint,
  StudioClassAction,
  StudioState,
} from "@airship/protocol";
import { cls, el } from "../dom";
import { icon } from "../icons";
import { tip } from "../keys/registry";
import type { MenuEntry } from "../popover-host";
import { STUDIO_STATES, stateLabel } from "./frame";
import { breakpointOfWidth } from "./layout";

/**
 * Weblab Studio's classes: the block at the top of the Style tab, the class
 * menu behind the selection toolbar's class button, and the fields Studio adds
 * to a save so it lands on the right class, breakpoint and state.
 *
 * Everything here talks the protocol Studio's daemon added for class writes
 * (`studio:classes`, `edit.request.studioClass`, `studioMode`, `breakpoint`).
 */

export interface ClassInfo {
  name: string;
  /** Elements using it across the project; null while unknown. */
  usage: number | null;
}

/** The element's own classes, editor classes left out. */
export function ownClasses(node: Element): string[] {
  return Array.from(node.classList).filter((c) => !c.startsWith("__"));
}

const STATE_TO_STUDIO: Partial<Record<PseudoState, StudioState>> = {
  ":active": "active",
  ":focus-visible": "focus-visible",
  ":hover": "hover",
};

export interface StudioHeadDeps {
  breakpointLabel: string;
  /** The frame's breakpoint is not the base: values can come from elsewhere. */
  breakpointScoped?: boolean;
  classes: ClassInfo[];
  /** Which screens a non-base breakpoint inherits from. */
  direction?: "max" | "min" | null;
  onClassMenu: (anchor: HTMLElement) => void;
  onScope: (scope: "class" | "only") => void;
  onState: (state: PseudoState | undefined) => void;
  scope: "class" | "only";
  state: PseudoState | undefined;
}

/**
 * Class pills, the "All N with this class / Only this one" switch, and one
 * line that says where the next edit goes. The approved selection bar.
 */
export function renderStudioHead(deps: StudioHeadDeps): HTMLElement {
  const [first] = deps.classes;
  // The class edits go to: the last one the project knows. A one-off
  // utility written by "Only this one" (`[rotate:2deg]`) is not a class.
  const targetIndex = classTargetIndex(deps.classes);
  const pills = el(
    "div",
    { class: cls("sh-pills") },
    deps.classes.length
      ? deps.classes.map((c, i) =>
          el("span", {
            class: `${cls("sh-pill")}${i === targetIndex && deps.scope === "class" ? ` ${cls("sh-pill-on")}` : ""}`,
            text: c.name,
          })
        )
      : [el("span", { class: cls("sh-none"), text: "No class yet" })]
  );
  const menuBtn = el(
    "button",
    {
      "aria-label": "Class menu",
      class: cls("sh-menu"),
      "data-tip": "Add, rename or remove a class",
      onClick: () => deps.onClassMenu(menuBtn),
      type: "button",
    },
    [icon("chev-down", "xs")]
  );
  const rows: HTMLElement[] = [
    el("div", { class: cls("sh-label") }, [el("span", { text: "Class" })]),
    el("div", { class: cls("sh-box") }, [pills, menuBtn]),
  ];
  const target = deps.classes[targetIndex];
  if (target) {
    const n = target.usage;
    const all = el(
      "button",
      {
        "aria-checked": String(deps.scope === "class"),
        class: cls("sh-seg-btn"),
        onClick: () => deps.onScope("class"),
        role: "radio",
        type: "button",
      },
      [
        el("span", {
          text: n === null ? "All with this class" : `All ${n} with this class`,
        }),
      ]
    );
    const only = el(
      "button",
      {
        "aria-checked": String(deps.scope === "only"),
        class: cls("sh-seg-btn"),
        onClick: () => deps.onScope("only"),
        role: "radio",
        type: "button",
      },
      [el("span", { text: "Only this one" })]
    );
    rows.push(
      el(
        "div",
        {
          "aria-label": "Which elements",
          class: cls("sh-seg"),
          role: "radiogroup",
        },
        [all, only]
      )
    );
  }
  rows.push(
    el(
      "div",
      { "aria-label": "State", class: cls("sh-seg"), role: "radiogroup" },
      STUDIO_STATES.map((s) =>
        el(
          "button",
          {
            "aria-checked": String(s.state === deps.state),
            class: `${cls("sh-seg-btn")}${s.state && s.state === deps.state ? ` ${cls("sh-seg-state")}` : ""}`,
            onClick: () => deps.onState(s.state),
            role: "radio",
            type: "button",
          },
          [el("span", { text: s.label })]
        )
      )
    )
  );
  const where =
    target && deps.scope === "class"
      ? `${target.name}${first && first !== target ? " (combo)" : ""}`
      : "this element only";
  const stateText = deps.state ? ` · ${stateLabel(deps.state)}` : "";
  rows.push(
    el("div", { class: cls("sh-dest") }, [
      el("span", { class: cls("sh-dot") }),
      el("span", {}, [
        "Edits go to ",
        el("b", { text: where }),
        ` · ${deps.breakpointLabel}${stateText}`,
      ]),
    ])
  );
  const legend = markLegend(deps);
  if (legend) {
    rows.push(
      // One short line; the full rule waits in the tooltip.
      el("div", { class: cls("sh-legend"), ...tip(legend) }, [
        el("span", { class: cls("sh-dot-mark") }),
        el("span", { text: `Orange: set for ${markHere(deps)}` }),
      ])
    );
  }
  return el("div", { class: cls("sh") }, rows);
}

/**
 * What the orange mark means, said once under "Edits go to". Shown only
 * where some fields can be set here while others come from elsewhere.
 */
export function markLegend(
  deps: Pick<
    StudioHeadDeps,
    "breakpointLabel" | "breakpointScoped" | "direction" | "state"
  >
): string | null {
  const state = deps.state ? stateLabel(deps.state) : null;
  const scoped = Boolean(deps.breakpointScoped);
  if (!(state || scoped)) {
    return null;
  }
  const here = [scoped ? deps.breakpointLabel : null, state]
    .filter(Boolean)
    .join(" · ");
  const screens =
    deps.direction === "min" ? "smaller screens" : "larger screens";
  let from = "Default";
  if (scoped) {
    from = state ? `Default or ${screens}` : screens;
  }
  return `Orange fields are set for ${here}. The rest come from ${from}.`;
}

/** Where the orange fields are set: "Desktop", "Hover", "Desktop · Hover". */
function markHere(
  deps: Pick<StudioHeadDeps, "breakpointLabel" | "breakpointScoped" | "state">
): string {
  return [
    deps.breakpointScoped ? deps.breakpointLabel : null,
    deps.state ? stateLabel(deps.state) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Index of the last class with a known usage, else the last class. */
export function classTargetIndex(classes: readonly ClassInfo[]): number {
  for (let i = classes.length - 1; i >= 0; i -= 1) {
    if (classes[i].usage !== null) {
      return i;
    }
  }
  return classes.length - 1;
}

export interface ClassMenuDeps {
  ask: (title: string, initial: string, done: (value: string) => void) => void;
  classes: ClassInfo[];
  /** Every class in the project with its usage, for "add an existing one". */
  known: ReadonlyMap<string, number>;
  run: (action: StudioClassAction) => void;
  source: SourceLocation | null;
}

const CLASS_NAME = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;

export function validClassName(name: string): boolean {
  return CLASS_NAME.test(name) && name.length <= 128;
}

/** The class menu: add, combo, rename, remove and detach. */
export function studioClassMenu(deps: ClassMenuDeps): MenuEntry[] {
  const { source } = deps;
  const entries: MenuEntry[] = [];
  if (!source) {
    entries.push({
      disabled: true,
      label: "Save this element's file once to edit its classes",
      run: () => undefined,
    });
    return entries;
  }
  entries.push({ header: "Classes on this element" });
  for (const c of deps.classes) {
    entries.push({
      hint: c.usage === null ? undefined : `${c.usage}`,
      icon: "style-grid",
      label: c.name,
      run: () => undefined,
      tip: c.usage === null ? undefined : `Used by ${c.usage} elements`,
    });
  }
  if (!deps.classes.length) {
    entries.push({
      disabled: true,
      label: "No class yet",
      run: () => undefined,
    });
  }
  entries.push({ separator: true });
  entries.push({
    icon: "plus",
    label: deps.classes.length ? "Add a combo class…" : "Add a class…",
    run: () =>
      deps.ask("Class name", "", (name) =>
        deps.run({
          action: deps.known.has(name) ? "add" : "create",
          name,
          source,
        })
      ),
  });
  const last = deps.classes[classTargetIndex(deps.classes)];
  if (last) {
    entries.push({
      icon: "pencil",
      label: `Rename ${last.name} everywhere…`,
      run: () =>
        deps.ask(`Rename ${last.name}`, last.name, (to) =>
          deps.run({ action: "rename", name: last.name, to })
        ),
    });
    entries.push({
      icon: "minus",
      label: `Remove ${last.name} from this element`,
      run: () => deps.run({ action: "remove", name: last.name, source }),
    });
    entries.push({
      icon: "unlock",
      label: `Detach from ${last.name}`,
      run: () => deps.run({ action: "detach", name: last.name, source }),
      tip: "Keep its styles, drop the class",
    });
  }
  return entries;
}

/**
 * The fields Studio adds to each style target: the breakpoint of the frame
 * the edit was made in, the state in the daemon's names, and the scope.
 * Targets are only touched when Studio has something to say, so a plain
 * Default edit on the base frame without a class is sent exactly as before.
 */
export function studioTargetExtras(
  request: CreateJobRequest,
  opts: {
    breakpointFor: (node: Element | null) => StudioBreakpoint | null;
    nodeFor: (index: number) => Element | null;
    scopeFor: (node: Element | null) => "class" | "only";
  }
): CreateJobRequest {
  const targets = request.visualChanges;
  if (!targets?.length) {
    return request;
  }
  return {
    ...request,
    visualChanges: targets.map((target, i) => {
      const next = { ...target };
      const node = opts.nodeFor(i);
      const bp = opts.breakpointFor(node);
      if (bp && bp.width > 0) {
        next.breakpoint = bp;
      }
      const state = target.state as PseudoState | undefined;
      const mapped = state ? STATE_TO_STUDIO[state] : undefined;
      if (mapped) {
        next.state = mapped;
      }
      const hasClass = target.element.classes?.some((c) => !c.startsWith("__"));
      if (hasClass && opts.scopeFor(node) === "only") {
        next.studioMode = "only-this-one";
      }
      return next;
    }),
  };
}

export function breakpointWord(width: number | null): string {
  if (width === null) {
    return "Desktop";
  }
  const words = { desktop: "Desktop", phone: "Phone", tablet: "Tablet" };
  return words[breakpointOfWidth(width)];
}
