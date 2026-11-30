/**
 * Weblab Studio's component instances.
 *
 * Next renders a site's components on the server, so the browser's React
 * tree cannot say where an instance is used. Studio marks the top element of
 * the components it makes (`data-weblab-component="Name"`) and finds the
 * instance's `<Name />` by its order on the page; the engine verifies it.
 *
 * As in Webflow, a click selects the whole instance; a double-click opens
 * the component so its parts can be edited (the change reaches every
 * instance); selecting outside it closes it again.
 *
 * Model: Claude Opus 5.5.
 */
import type { StudioInstance } from "@airship/protocol";
import { cls, el } from "../dom";
import { icon } from "../icons";

export const INSTANCE_MARK = "data-weblab-component";

export interface InstanceProp {
  default: string | null;
  name: string;
  value: string | null;
}

export class StudioInstances {
  /** The instance whose component is open for editing, if any. */
  private entered: Element | null = null;
  /**
   * The instance the editor's own component mode has open, when it knows
   * the component (a client component, or one used twice): inside it,
   * clicks select its parts too.
   */
  private readonly openElsewhere: () => Element | null;

  constructor(openElsewhere: () => Element | null = () => null) {
    this.openElsewhere = openElsewhere;
  }

  /** The open component's instance. */
  open(): Element | null {
    if (
      this.entered &&
      !(this.entered.isConnected && this.entered.ownerDocument.defaultView)
    ) {
      this.entered = null;
    }
    return this.entered;
  }

  /**
   * The instance `node` belongs to at the current level: the outermost one
   * on the page, or one nested inside the open component.
   */
  rootOf(node: Element): Element | null {
    const open = this.open();
    const other = this.openElsewhere();
    let found: Element | null = null;
    let current: Element | null = node;
    while (current && current !== open && current !== other) {
      if (current.hasAttribute(INSTANCE_MARK)) {
        found = current;
      }
      current = current.parentElement;
    }
    return found;
  }

  /** What a click on `node` selects. */
  retarget(node: Element): Element {
    return this.rootOf(node) ?? node;
  }

  /** Whether `node` is an instance at the current level. */
  isInstance(node: Element): boolean {
    return this.rootOf(node) === node;
  }

  enter(root: Element): void {
    this.entered = root;
  }

  exit(): void {
    this.entered = null;
  }

  /** A selection outside the open component closes it. */
  follow(node: Element): void {
    const open = this.open();
    if (open && !open.contains(node)) {
      this.entered = null;
    }
  }

  /** How the engine finds this instance's `<Name />`. */
  ref(root: Element): StudioInstance {
    const name = root.getAttribute(INSTANCE_MARK) ?? "";
    return {
      callSite: null,
      definition: null,
      name,
      ordinal: instanceOrdinal(root, name),
      route: root.ownerDocument.location?.pathname ?? "/",
    };
  }
}

/** Which instance of `name` this is, in page order, nested ones not counted. */
export function instanceOrdinal(root: Element, name: string): number {
  const selector = `[${INSTANCE_MARK}="${CSS.escape(name)}"]`;
  return Array.from(root.ownerDocument.querySelectorAll(selector))
    .filter((found) => !found.parentElement?.closest(selector))
    .indexOf(root);
}

export interface InstanceBlockDeps {
  detach: () => void;
  edit: () => void;
  name: string;
  /** Null while loading; an error string when the engine refused. */
  props: InstanceProp[] | null;
  propsError?: string;
  setProp: (name: string, value: string | null) => void;
}

/** The instance's block at the top of the Style tab. */
export function renderInstanceBlock(deps: InstanceBlockDeps): HTMLElement {
  const rows: HTMLElement[] = [
    el("div", { class: cls("sh-comp-head") }, [
      el("span", { class: cls("sh-comp-name") }, [
        icon("layer-component", "sm"),
        el("span", { text: deps.name }),
      ]),
      el("span", { class: cls("sh-comp-kind"), text: "Instance" }),
    ]),
  ];
  if (deps.propsError) {
    rows.push(el("div", { class: cls("sh-comp-note"), text: deps.propsError }));
  } else if (!deps.props) {
    rows.push(
      el("div", { class: cls("sh-comp-note"), text: "Reading properties…" })
    );
  } else if (deps.props.length) {
    for (const prop of deps.props) {
      rows.push(propRow(prop, deps.setProp));
    }
  } else {
    rows.push(
      el("div", {
        class: cls("sh-comp-note"),
        text: "No properties yet. Open the component and right-click a text or image to make it one.",
      })
    );
  }
  rows.push(
    el("div", { class: cls("sh-comp-actions") }, [
      el("button", {
        class: `${cls("sf-btn")} ${cls("sf-btn-outline")}`,
        onClick: () => deps.edit(),
        text: "Edit component",
        type: "button",
      }),
      el("button", {
        class: `${cls("sf-btn")} ${cls("sf-btn-outline")}`,
        onClick: () => deps.detach(),
        text: "Detach",
        type: "button",
      }),
    ])
  );
  return el("div", { class: cls("sh-comp") }, rows);
}

function propRow(
  prop: InstanceProp,
  set: (name: string, value: string | null) => void
): HTMLElement {
  const input = el("input", {
    "aria-label": prop.name,
    class: cls("ctl-input"),
    placeholder: prop.default ?? "",
    spellcheck: "false",
  }) as HTMLInputElement;
  input.value = prop.value ?? "";
  // Enter and the blur after it would both commit: send each value once.
  let sent = prop.value;
  const commit = (): void => {
    const next = input.value.trim();
    // Empty, or the default typed back: this instance uses the default.
    const value = next === "" || next === prop.default ? null : next;
    if (value !== sent) {
      sent = value;
      set(prop.name, value);
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    }
  });
  input.addEventListener("change", commit);
  return el("label", { class: cls("sh-comp-prop") }, [
    el("span", {
      class: cls("sh-comp-prop-name"),
      text: propLabel(prop.name),
      title: prop.name,
    }),
    el("span", { class: cls("sh-comp-field") }, [input]),
  ]);
}

const WORD_START = /([a-z0-9])([A-Z])/g;

/** `cardTitle` → "Card title": a property as a designer reads it. */
export function propLabel(name: string): string {
  const spaced = name.replace(WORD_START, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** The bar shown while a component is open. */
export function renderOpenBlock(name: string, done: () => void): HTMLElement {
  return el("div", { class: cls("sh-comp") }, [
    el("div", { class: cls("sh-comp-head") }, [
      el("span", { class: cls("sh-comp-name") }, [
        icon("layer-component", "sm"),
        el("span", { text: `Editing ${name}` }),
      ]),
      el("button", {
        class: `${cls("sf-btn")} ${cls("sf-btn-outline")}`,
        onClick: () => done(),
        text: "Done",
        type: "button",
      }),
    ]),
    el("div", {
      class: cls("sh-comp-note"),
      text: "Changes here reach every instance.",
    }),
  ]);
}
