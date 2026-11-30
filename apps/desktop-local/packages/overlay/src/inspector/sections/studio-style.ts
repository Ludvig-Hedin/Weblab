/**
 * Weblab Studio's extra Style sections: Transforms, Transitions, the grid
 * child's placement, and Overflow and Cursor. Built only in the Studio
 * flavor; the public panel never calls these.
 *
 * Every control writes exactly one CSS property, so a save lands through
 * Studio's direct writer as a class declaration or a Tailwind one-off, for
 * the breakpoint and state the Style head names.
 */
import { cls, el } from "../../dom";
import { type IconName, icon } from "../../icons";
import { createMenu, type MenuEntry } from "../../popover-host";
import { createNumField } from "../controls/num-field";
import { createRowList, type RowListHandle } from "../controls/row-list";
import { createSelect } from "../controls/select";
import type { Gestures } from "../controls/types";
import { matchedRules } from "../css-rules";
import { splitTop } from "../css-value";
import type { Descriptor } from "../descriptors";
import { declaredValue } from "../sizing";
import { readValue } from "../style-model";
import {
  formatOrigin,
  formatScale,
  formatSkew,
  formatTranslate,
  parseOrigin,
  parseScale,
  parseSkew,
  parseTranslate,
} from "../transforms";
import {
  blankTransition,
  formatTransitions,
  parseTransitions,
  TRANSITION_EASINGS,
  TRANSITION_PROPERTIES,
  type TransitionRow,
} from "../transitions";
import type { SectionContext } from "./context";

function select(
  key: string,
  label: string,
  cssProperty: string,
  options: readonly { label: string; value: string }[],
  defaultValue: string
): Descriptor {
  return {
    controlType: "select",
    cssProperty,
    defaultValue,
    enumValues: options.map((o) => ({ label: o.label, value: o.value })),
    group: "appearance",
    key,
    label,
    span: "full",
  };
}

const labelled = (text: string, control: HTMLElement): HTMLElement =>
  el("div", { class: cls("fgroup") }, [
    el("span", { class: cls("flabel"), text }),
    control,
  ]);

// -- Overflow and Cursor -----------------------------------------------------

const OVERFLOW = select(
  "studioOverflow",
  "Overflow",
  "overflow",
  [
    { label: "Visible", value: "visible" },
    { label: "Hidden", value: "hidden" },
    { label: "Scroll", value: "scroll" },
    { label: "Auto", value: "auto" },
    { label: "Clip", value: "clip" },
  ],
  "visible"
);

const CURSOR = select(
  "studioCursor",
  "Cursor",
  "cursor",
  [
    { label: "Auto", value: "auto" },
    { label: "Default", value: "default" },
    { label: "Pointer", value: "pointer" },
    { label: "Text", value: "text" },
    { label: "Move", value: "move" },
    { label: "Grab", value: "grab" },
    { label: "Not allowed", value: "not-allowed" },
    { label: "Help", value: "help" },
    { label: "Wait", value: "wait" },
    { label: "Crosshair", value: "crosshair" },
    { label: "Zoom in", value: "zoom-in" },
    { label: "None", value: "none" },
  ],
  "auto"
);

/** A registered select without its own label row; the lane labels it. */
function plainSelect(
  ctx: SectionContext,
  node: Element,
  descriptor: Descriptor
): HTMLElement {
  const value = (): string =>
    readValue(node, descriptor.cssProperty) || descriptor.defaultValue;
  const control = createSelect(
    withOption(descriptor, value()),
    value(),
    (p, v) => ctx.onChange(p, v)
  );
  ctx.register({
    element: control.element,
    properties: [descriptor.cssProperty],
    setValue: (property, next) => control.setValue(property, next),
  });
  return control.element;
}

/** Overflow and Cursor side by side, for the Appearance section. */
export function renderOverflowCursor(
  ctx: SectionContext,
  node: Element
): HTMLElement {
  const lane = el("div", { class: cls("lane") });
  lane.append(
    labelled("Overflow", plainSelect(ctx, node, OVERFLOW)),
    labelled("Cursor", plainSelect(ctx, node, CURSOR))
  );
  return lane;
}

// -- Transforms ----------------------------------------------------------------

type TransformKind = "move" | "scale" | "rotate" | "skew" | "origin";

const TRANSFORM_KINDS: readonly {
  icon: IconName;
  kind: TransformKind;
  label: string;
}[] = [
  { icon: "tool-move", kind: "move", label: "Move" },
  { icon: "tool-scale", kind: "scale", label: "Scale" },
  { icon: "rotation", kind: "rotate", label: "Rotate" },
  { icon: "effects", kind: "skew", label: "Skew" },
  { icon: "grid-view", kind: "origin", label: "Origin" },
];

/** Rows the user added this session that still hold their default value. */
let addedTransforms = new WeakMap<Element, Set<TransformKind>>();

/**
 * Drop rows that were added but never given a value. They belong to the
 * moment they were added in: after an undo, a save or a new selection the
 * section shows only what the CSS sets. Returns whether `node` had any.
 */
export function forgetAddedTransforms(node: Element | null): boolean {
  const had = Boolean(node && addedTransforms.get(node)?.size);
  addedTransforms = new WeakMap();
  return had;
}

function authoredTransform(node: Element): string {
  return declaredValue(node, "transform") || "";
}

/** Whether a transform row has something other than its default. */
function transformSet(node: Element, kind: TransformKind): boolean {
  const value = (property: string): string => readValue(node, property);
  switch (kind) {
    case "move":
      return formatTranslate(parseTranslate(value("translate"))) !== "none";
    case "scale":
      return formatScale(parseScale(value("scale"))) !== "none";
    case "rotate": {
      const r = value("rotate");
      return Boolean(r) && r !== "none" && Number.parseFloat(r) !== 0;
    }
    case "skew": {
      const authored = authoredTransform(node);
      return Boolean(authored) && authored !== "none";
    }
    default: {
      const origin = declaredValue(node, "transform-origin");
      return Boolean(origin) && origin !== "center" && origin !== "50% 50%";
    }
  }
}

const ORIGIN_OPTIONS: readonly { label: string; value: string }[] = [
  { label: "Center", value: formatOrigin("center", "center") },
  { label: "Top left", value: formatOrigin("left", "top") },
  { label: "Top", value: formatOrigin("center", "top") },
  { label: "Top right", value: formatOrigin("right", "top") },
  { label: "Left", value: formatOrigin("left", "center") },
  { label: "Right", value: formatOrigin("right", "center") },
  { label: "Bottom left", value: formatOrigin("left", "bottom") },
  { label: "Bottom", value: formatOrigin("center", "bottom") },
  { label: "Bottom right", value: formatOrigin("right", "bottom") },
];

const ORIGIN = select(
  "studioOrigin",
  "Origin",
  "transform-origin",
  ORIGIN_OPTIONS,
  "center"
);

/**
 * The origin as one of nine points. Read from the rule as written: computed
 * style reports pixels, which would show `60px 24px` for "Center".
 */
function originValue(node: Element): string {
  const written = declaredValue(node, "transform-origin");
  const point = parseOrigin(written);
  return point ? formatOrigin(point.x, point.y) : written;
}

function originControl(ctx: SectionContext, node: Element): HTMLElement {
  const current = originValue(node);
  const control = createSelect(withOption(ORIGIN, current), current, (p, v) =>
    ctx.onChange(p, v)
  );
  ctx.register({
    element: control.element,
    properties: ["transform-origin"],
    setValue: (property, value) =>
      control.setValue(
        property,
        parseOrigin(value) ? value : originValue(node)
      ),
  });
  return control.element;
}

function transformRow(
  ctx: SectionContext,
  node: Element,
  kind: TransformKind,
  onRemove: () => void
): HTMLElement {
  const meta = TRANSFORM_KINDS.find((k) => k.kind === kind);
  const name = el("span", { class: cls("filter-name") }, [
    icon(meta?.icon ?? "effects", "xs"),
    el("span", { class: cls("filter-label"), text: meta?.label ?? kind }),
  ]);
  const remove = el(
    "button",
    {
      "aria-label": `Remove ${meta?.label ?? kind}`,
      class: cls("row-icon"),
      "data-tip": "Reset to none",
      onClick: onRemove,
      type: "button",
    },
    [icon("minus", "xs")]
  );
  const head = el("div", { class: cls("filter-shadow-head") }, [name, remove]);
  const fields = el("div", { class: cls("lane") });
  const pair = (
    property: string,
    read: () => { x: string; y: string },
    write: (x: string, y: string) => string,
    spec: {
      unit: string;
      step?: number;
      suffix?: string;
      glyphs: [string, string];
    }
  ): void => {
    for (const axis of ["x", "y"] as const) {
      const field = ctx.numControl(
        {
          fieldKey: `st-${kind}-${axis}`,
          glyph: spec.glyphs[axis === "x" ? 0 : 1],
          label: `${meta?.label} ${axis.toUpperCase()}`,
          step: spec.step,
          suffix: spec.suffix,
          unit: spec.unit,
        },
        read()[axis],
        (css) => {
          const now = read();
          const next = { ...now, [axis]: css.trim() || now[axis] };
          ctx.onChange(property, write(next.x, next.y));
        },
        [property],
        () => read()[axis]
      );
      fields.append(field.element);
    }
  };
  if (kind === "move") {
    pair(
      "translate",
      () => parseTranslate(readValue(node, "translate")),
      (x, y) => formatTranslate({ x, y }),
      { glyphs: ["X", "Y"], unit: "px" }
    );
  } else if (kind === "scale") {
    pair(
      "scale",
      () => parseScale(readValue(node, "scale")),
      (x, y) => formatScale({ x, y }),
      { glyphs: ["X", "Y"], step: 0.05, unit: "" }
    );
  } else if (kind === "rotate") {
    const read = (): string => {
      const r = readValue(node, "rotate");
      return r && r !== "none" ? String(Number.parseFloat(r) || 0) : "0";
    };
    const field = ctx.numControl(
      {
        fieldKey: "st-rotate",
        glyph: "rotation",
        label: "Rotate",
        suffix: "°",
        unit: "deg",
      },
      read(),
      (css) => {
        const n = Number.parseFloat(css);
        if (!Number.isNaN(n)) {
          ctx.onChange("rotate", n ? `${n}deg` : "none");
        }
      },
      ["rotate"],
      read
    );
    fields.append(field.element);
  } else if (kind === "skew") {
    const skew = parseSkew(authoredTransform(node));
    if (skew) {
      pair(
        "transform",
        () => parseSkew(authoredTransform(node)) ?? { x: "0", y: "0" },
        (x, y) => formatSkew({ x, y }),
        { glyphs: ["X", "Y"], suffix: "°", unit: "" }
      );
    } else {
      // A transform written in code holds more than a skew. Shown as
      // written; the skew fields would replace the rest of it.
      const raw = el("span", {
        class: cls("filter-raw"),
        text: authoredTransform(node),
      });
      raw.dataset.tip = "Written in code. Edit it in the Code tab.";
      fields.append(raw);
    }
  } else {
    fields.append(originControl(ctx, node));
  }
  return el("div", { class: cls("filter-shadow") }, [head, fields]);
}

const RESET: Record<TransformKind, [string, string]> = {
  move: ["translate", "none"],
  origin: ["transform-origin", "center"],
  rotate: ["rotate", "none"],
  scale: ["scale", "none"],
  skew: ["transform", "none"],
};

export function renderTransforms(
  ctx: SectionContext,
  node: Element
): HTMLElement {
  const body = el("div", { class: cls("sect-body") });
  const added = addedTransforms.get(node) ?? new Set<TransformKind>();
  addedTransforms.set(node, added);
  const shown = TRANSFORM_KINDS.filter(
    ({ kind }) => added.has(kind) || transformSet(node, kind)
  );
  const display = readValue(node, "display");
  if (shown.length && display === "inline") {
    body.append(
      el("p", {
        class: cls("st-hint"),
        text: "Transforms do not move inline text. Set Layout to Block or Inline block.",
      })
    );
  }
  for (const { kind } of shown) {
    body.append(
      transformRow(ctx, node, kind, () => {
        added.delete(kind);
        const [property, value] = RESET[kind];
        if (kind !== "skew" || parseSkew(authoredTransform(node))) {
          ctx.onChange(property, value);
        }
        ctx.rerender();
      })
    );
  }
  const add = ctx.headerAction("plus", "Add transform", () => {
    const entries: MenuEntry[] = TRANSFORM_KINDS.filter(
      ({ kind }) => !shown.some((s) => s.kind === kind)
    ).map(({ icon: glyph, kind, label }) => ({
      icon: glyph,
      label,
      run: () => {
        added.add(kind);
        ctx.rerender();
      },
    }));
    if (entries.length) {
      createMenu(entries).open(add);
    }
  });
  return ctx.section("studio-transforms", "Transforms", body, {
    actions: [add],
    addWhenEmpty: { button: add, isEmpty: () => shown.length === 0 },
    startCollapsed: shown.length === 0,
  });
}

// -- Transitions ---------------------------------------------------------------

const TRANSITION_PROPERTY = select(
  "studioTransitionProperty",
  "Property",
  "transition-property",
  TRANSITION_PROPERTIES,
  "all"
);
const TRANSITION_EASING = select(
  "studioTransitionEasing",
  "Easing",
  "transition-timing-function",
  TRANSITION_EASINGS,
  "ease"
);

function withOption(descriptor: Descriptor, value: string): Descriptor {
  const options = descriptor.enumValues ?? [];
  return options.some((o) => o.value === value)
    ? descriptor
    : { ...descriptor, enumValues: [...options, { label: value, value }] };
}

function transitionRow(
  row: TransitionRow,
  onEdit: (next: TransitionRow) => void,
  onDispose: (fn: () => void) => void,
  gestures?: Gestures
): HTMLElement {
  // One live copy: each field edits it, so a later field never writes back
  // the value an earlier field just replaced.
  let current = row;
  const edit = (patch: Partial<TransitionRow>): void => {
    current = { ...current, ...patch };
    onEdit(current);
  };
  const property = createSelect(
    withOption(TRANSITION_PROPERTY, row.property),
    row.property,
    (_p, value) => edit({ property: value })
  );
  const duration = createNumField(
    {
      glyph: "proto-delay",
      label: "Duration",
      min: 0,
      step: 50,
      suffix: "ms",
      unit: "ms",
      units: ["s"],
    },
    String(Number.parseFloat(row.duration) || 0),
    (css) => {
      const value = css.trim();
      const ms = value.endsWith("ms")
        ? Number.parseFloat(value)
        : Number.parseFloat(value) * (value.endsWith("s") ? 1000 : 1);
      if (!Number.isNaN(ms)) {
        edit({ duration: `${Math.max(0, Math.round(ms))}ms` });
      }
    },
    gestures
  );
  onDispose(duration.destroy);
  const easing = createSelect(
    withOption(TRANSITION_EASING, row.easing),
    row.easing,
    (_p, value) => edit({ easing: value })
  );
  const head = el("div", { class: cls("filter-shadow-head") }, [
    property.element,
  ]);
  return el("div", { class: cls("filter-shadow") }, [
    head,
    el("div", { class: cls("lane") }, [duration.element, easing.element]),
  ]);
}

const TRANSITION_LONGHANDS = [
  "transition-property",
  "transition-duration",
  "transition-timing-function",
  "transition-delay",
] as const;

/** The editor's own motion freeze in canvas frames: never page styling. */
function isMotionFreeze(rule: {
  decls: { important: boolean }[];
  selector: string;
}) {
  return (
    rule.selector.trim().startsWith("*") &&
    rule.selector.includes("::before") &&
    rule.decls.every((decl) => decl.important)
  );
}

/** One `transition` value from its four comma-separated longhands. */
export function composeTransition(
  parts: Partial<Record<(typeof TRANSITION_LONGHANDS)[number], string>>
): string {
  const list = (value?: string): string[] => (value ? splitTop(value) : []);
  const properties = list(parts["transition-property"]);
  const durations = list(parts["transition-duration"]);
  const easings = list(parts["transition-timing-function"]);
  const delays = list(parts["transition-delay"]);
  if (!(properties.length && durations.length)) {
    return "";
  }
  return properties
    .map((property, i) =>
      [
        property,
        durations[i % durations.length],
        easings.length ? easings[i % easings.length] : "ease",
        delays.length ? delays[i % delays.length] : "0s",
      ].join(" ")
    )
    .join(", ");
}

/**
 * The transition as written. Canvas frames freeze motion with an
 * `!important` editor rule, so computed style always reads zero there. An
 * unsaved edit is on the element's own style; a saved one is the winning
 * page rule once the freeze is set aside.
 */
function authoredTransition(node: Element): string {
  const inline = (node as HTMLElement).style?.getPropertyValue("transition");
  if (inline) {
    return inline.trim();
  }
  const parts: Partial<Record<(typeof TRANSITION_LONGHANDS)[number], string>> =
    {};
  for (const rule of matchedRules(node).rules) {
    if (isMotionFreeze(rule)) {
      continue;
    }
    for (const decl of rule.decls) {
      // The winning rule may say it in one word.
      if (decl.property === "transition" && !Object.keys(parts).length) {
        return decl.value.trim();
      }
      const name = decl.property as (typeof TRANSITION_LONGHANDS)[number];
      if (TRANSITION_LONGHANDS.includes(name) && !(name in parts)) {
        parts[name] = decl.value;
      }
    }
  }
  return composeTransition(parts);
}

export function renderTransitions(
  ctx: SectionContext,
  node: Element
): HTMLElement {
  const body = el("div", { class: cls("sect-body") });
  const authored = authoredTransition(node);
  const rows = parseTransitions(authored);
  if (rows === null) {
    const raw = el("span", { class: cls("filter-raw"), text: authored });
    raw.dataset.tip = "Written in code. Edit it in the Code tab.";
    body.append(raw);
    return ctx.section("studio-transitions", "Transitions", body);
  }
  const list: RowListHandle<TransitionRow> = createRowList<TransitionRow>(
    {
      actionSlot: (content) =>
        content.querySelector<HTMLElement>(`.${cls("filter-shadow-head")}`),
      blank: (): TransitionRow =>
        blankTransition(list.rows().map((r: TransitionRow) => r.property)),
      cssProperty: "transition",
      enabled: (row) => row.enabled,
      parse: (css) => parseTransitions(css) ?? [],
      render: (row, onEdit, onDispose) =>
        transitionRow(row, onEdit, onDispose, ctx.gestures),
      serialize: formatTransitions,
      setEnabled: (row, on) => ({ ...row, enabled: on }),
    },
    authored,
    ctx.onChange
  );
  // Re-seeds hand every control its computed value, which the motion
  // freeze zeroes here; the list re-reads what is written instead.
  ctx.register({
    element: list.element,
    properties: ["transition"],
    setValue: (property) => list.setValue(property, authoredTransition(node)),
  });
  body.append(list.element);
  const add = ctx.headerAction("plus", "Add transition", () => list.add());
  return ctx.section("studio-transitions", "Transitions", body, {
    actions: [add],
    addWhenEmpty: { button: add, isEmpty: () => list.rows().length === 0 },
    startCollapsed: rows.length === 0,
  });
}

// -- Grid child ----------------------------------------------------------------

const SPAN = /^span\s+(\d+)$/;
const LINE = /^\d+$/;

/** Start and span for one axis of a grid item, from computed style. */
export function readPlacement(
  start: string,
  end: string
): { span: number; start: string } {
  const s = start.trim() || "auto";
  const e = end.trim() || "auto";
  const spanMatch = SPAN.exec(e) ?? SPAN.exec(s);
  let span = spanMatch ? Number(spanMatch[1]) : 1;
  if (!spanMatch && LINE.test(s) && LINE.test(e)) {
    span = Math.max(1, Number(e) - Number(s));
  }
  return { span, start: LINE.test(s) ? s : "auto" };
}

/** One `grid-column` / `grid-row` value; `auto` for a plain one-cell item. */
export function formatPlacement(start: string, span: number): string {
  const n = Math.max(1, Math.round(span));
  if (start === "auto") {
    return n === 1 ? "auto" : `span ${n} / span ${n}`;
  }
  return `${start} / span ${n}`;
}

export function parentIsGrid(node: Element): boolean {
  const parent = node.parentElement;
  if (!parent) {
    return false;
  }
  const display = readValue(parent, "display");
  return display === "grid" || display === "inline-grid";
}

export function renderGridChild(
  ctx: SectionContext,
  node: Element
): HTMLElement {
  const body = el("div", { class: cls("sect-body") });
  for (const [axis, label] of [
    ["column", "Column"],
    ["row", "Row"],
  ] as const) {
    const property = `grid-${axis}`;
    const read = (): { span: number; start: string } =>
      readPlacement(
        readValue(node, `${property}-start`),
        readValue(node, `${property}-end`)
      );
    const lane = el("div", { class: cls("lane") });
    const start = ctx.numControl(
      {
        fieldKey: `st-${axis}-start`,
        glyph: axis === "column" ? "grid-column" : "grid-row",
        integer: true,
        keywords: ["auto"],
        label: `${label} start`,
        min: 1,
        placeholder: "auto",
        step: 1,
        unit: "",
      },
      read().start === "auto" ? "" : read().start,
      (css) => {
        const value = css.trim() || "auto";
        ctx.onChange(property, formatPlacement(value, read().span));
      },
      [property, `${property}-start`, `${property}-end`],
      () => (read().start === "auto" ? "" : read().start)
    );
    const span = ctx.numControl(
      {
        fieldKey: `st-${axis}-span`,
        glyph: axis === "column" ? "↔" : "↕",
        integer: true,
        label: `${label} span`,
        min: 1,
        step: 1,
        unit: "",
      },
      String(read().span),
      (css) => {
        const n = Number.parseInt(css, 10);
        if (!Number.isNaN(n)) {
          ctx.onChange(property, formatPlacement(read().start, n));
        }
      },
      [property, `${property}-start`, `${property}-end`],
      () => String(read().span)
    );
    lane.append(start.element, span.element);
    body.append(labelled(label, lane));
  }
  return ctx.section("studio-grid-child", "Grid child", body);
}
