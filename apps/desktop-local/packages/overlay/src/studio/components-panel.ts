/**
 * Weblab Studio's Components panel, the rail's Components item.
 *
 * Lists the site's own components (PascalCase functions in `components/`),
 * as Webflow's Components panel does. Clicking one adds an instance at the
 * selection, the same way the Add panel adds an element; "Create component"
 * turns the selection into a new one. Both save through Studio's engine.
 *
 * Model: Claude Opus 5.5.
 */
import type { StudioComponentInfo } from "@airship/protocol";
import { clear, cls, el } from "../dom";
import { icon } from "../icons";

export interface ComponentsPanelDeps {
  /** Add an instance of this component at the selection. */
  add: (component: StudioComponentInfo) => void;
  /** Turn the selection into a new component. */
  create: (anchor: HTMLElement) => void;
  /** Ask the engine for the list again. */
  refresh: () => void;
}

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { components: StudioComponentInfo[]; kind: "ready" };

const EMPTY =
  "No components yet. Select an element and choose Create component to reuse it across pages.";

function uses(n: number): string {
  if (n === 0) {
    return "Not placed yet";
  }
  return n === 1 ? "1 instance" : `${n} instances`;
}

export class StudioComponentsPanel {
  readonly element: HTMLElement;

  private readonly deps: ComponentsPanelDeps;
  private readonly list: HTMLElement;
  private state: State = { kind: "loading" };

  constructor(deps: ComponentsPanelDeps) {
    this.deps = deps;
    const createBtn: HTMLButtonElement = el(
      "button",
      {
        "aria-label": "Create component from selection",
        class: cls("iconbtn"),
        "data-tip": "Create component from selection",
        onClick: () => this.deps.create(createBtn),
        type: "button",
      },
      [icon("plus", "sm")]
    ) as HTMLButtonElement;
    this.list = el("div", { class: `${cls("pg-list")} ${cls("scroll-y")}` });
    this.element = el(
      "div",
      { class: cls("pg"), "data-studio-components": "" },
      [
        el("div", { class: cls("pg-head") }, [
          el("span", { text: "Components" }),
          createBtn,
        ]),
        this.list,
      ]
    );
    this.render();
  }

  /** Re-read the list; called when the panel opens. */
  show(): void {
    this.deps.refresh();
  }

  setComponents(
    components: StudioComponentInfo[] | null,
    error?: string
  ): void {
    this.state = error
      ? { kind: "error", message: error }
      : { components: components ?? [], kind: "ready" };
    this.render();
  }

  private render(): void {
    clear(this.list);
    const shown: State = this.state;
    if (shown.kind === "loading") {
      this.list.append(
        el("div", { class: cls("insp-hint"), text: "Loading components…" })
      );
      return;
    }
    if (shown.kind === "error") {
      this.list.append(
        el("div", { class: cls("insp-hint"), text: shown.message })
      );
      return;
    }
    if (!shown.components.length) {
      this.list.append(el("div", { class: cls("insp-hint"), text: EMPTY }));
      return;
    }
    for (const component of shown.components) {
      this.list.append(this.row(component));
    }
    this.list.append(
      el("div", {
        class: cls("pg-note"),
        text: "Click a component to add it at the selection. Double-click an instance on the canvas to edit the component.",
      })
    );
  }

  private row(component: StudioComponentInfo): HTMLElement {
    const placeable = !component.required;
    const tip = placeable
      ? `Add ${component.name} at the selection · ${component.file}`
      : `${component.name} needs properties first`;
    return el(
      "div",
      {
        "aria-disabled": placeable ? "false" : "true",
        class: cls("pg-row"),
        "data-key": component.file,
        onClick: () => {
          if (placeable) {
            this.deps.add(component);
          }
        },
        onKeydown: (e: KeyboardEvent) => {
          if ((e.key === "Enter" || e.key === " ") && placeable) {
            e.preventDefault();
            this.deps.add(component);
          }
        },
        role: "button",
        style: "--pg-depth: 0",
        tabindex: "0",
        title: tip,
      },
      [
        el("span", { class: cls("pg-chev") }),
        icon("layer-component", "sm"),
        el("span", { class: cls("pg-name") }, [
          el("span", { text: component.name }),
          el("span", {
            class: cls("pg-path"),
            text: placeable ? uses(component.instances) : "Needs properties",
          }),
        ]),
      ]
    );
  }
}
