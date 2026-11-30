/**
 * Which properties are set for an element at exactly one breakpoint and
 * state, for Weblab Studio's orange "set here" mark.
 *
 * The approved rule: only fields changed for the breakpoint or state you
 * are editing carry the mark. A value that comes from Desktop or from
 * Default shows plainly. "Set" means a stylesheet rule written for this
 * breakpoint and state (a class rule inside its media query, or a
 * `max-[992px]:hover:` one-off) or an edit not saved yet.
 */
import { PSEUDO_STATES, type PseudoState } from "@airship/protocol";
import { stripStates } from "./cascade";
import { asImportRule, resolveNested, splitSelectorList } from "./css-rules";
import { propertyNames } from "./style-model";

export interface MarkScope {
  /** The frame's breakpoint; null or width 0 for the base. */
  breakpoint: { direction: "max" | "min"; width: number } | null;
  state: PseudoState | null;
}

export interface WidthCondition {
  direction: "max" | "min";
  px: number;
}

const ROOT_PX = 16;
const LEGACY = /\((min|max)-width\s*:\s*([\d.]+)(px|rem|em)\)/gi;
const RANGE = /\(\s*width\s*(<=?|>=?)\s*([\d.]+)(px|rem|em)\s*\)/gi;
const IDENT_CHAR = /[\w-]/;

function toPx(value: string, unit: string): number {
  const n = Number(value);
  return unit.toLowerCase() === "px" ? n : n * ROOT_PX;
}

/**
 * The width bounds in a media condition. `(width < 992px)` and
 * `(max-width: 991.98px)` both bound from above; `(width >= 48rem)` and
 * `(min-width: 768px)` from below.
 */
export function widthConditions(media: string): WidthCondition[] {
  const out: WidthCondition[] = [];
  for (const [, kind, value, unit] of media.matchAll(LEGACY)) {
    out.push({
      direction: kind.toLowerCase() === "max" ? "max" : "min",
      px: toPx(value, unit),
    });
  }
  for (const [, op, value, unit] of media.matchAll(RANGE)) {
    const px = toPx(value, unit);
    if (op.startsWith("<")) {
      // `< 992` covers 991.x; `<= 991` covers 991.
      out.push({ direction: "max", px: op === "<" ? px - 0.01 : px });
    } else {
      out.push({ direction: "min", px: op === ">" ? px + 0.01 : px });
    }
  }
  return out;
}

/**
 * Does a rule's set of width bounds target this breakpoint and nothing
 * wider or narrower? The base matches a rule with no width bound.
 */
export function targetsBreakpoint(
  bounds: readonly WidthCondition[],
  breakpoint: MarkScope["breakpoint"]
): boolean {
  if (!breakpoint?.width) {
    return bounds.length === 0;
  }
  if (bounds.length !== 1) {
    return false;
  }
  const [bound] = bounds;
  if (bound.direction !== breakpoint.direction) {
    return false;
  }
  return breakpoint.direction === "max"
    ? Math.floor(bound.px) === breakpoint.width
    : Math.ceil(bound.px) === breakpoint.width;
}

/** The interaction state one compound selector names, or null for none. */
export function selectorState(selector: string): PseudoState | null {
  let found: PseudoState | null = null;
  for (const state of PSEUDO_STATES) {
    let at = selector.indexOf(state);
    while (at !== -1) {
      const after = selector[at + state.length];
      if (!(after && IDENT_CHAR.test(after))) {
        // The longest name wins: `:focus-visible` is not `:focus`.
        if (!found || state.length > found.length) {
          found = state;
        }
        break;
      }
      at = selector.indexOf(state, at + 1);
    }
  }
  return found;
}

const longhandCache = new Map<string, string[]>();

/** The longhands a property expands to, `[property]` for a longhand. */
function longhands(doc: Document, property: string): string[] {
  const cached = longhandCache.get(property);
  if (cached) {
    return cached;
  }
  const probe = doc.createElement("div").style;
  probe.setProperty(property, "inherit");
  const names = propertyNames(probe);
  const out = names.length ? names : [property];
  longhandCache.set(property, out);
  return out;
}

interface Walk {
  bounds: WidthCondition[];
  parent: string;
}

/** Does one rule's selector target this element in this state? */
function ruleTargets(selector: string, node: Element, scope: MarkScope) {
  return splitSelectorList(selector).some((part) => {
    if (selectorState(part) !== scope.state) {
      return false;
    }
    try {
      return node.matches(stripStates(part).trim() || "*");
    } catch {
      return false;
    }
  });
}

function collectStyle(
  rule: CSSStyleRule,
  node: Element,
  scope: MarkScope,
  walk: Walk,
  out: Set<string>
): void {
  const selector = resolveNested(rule.selectorText, walk.parent);
  if (
    targetsBreakpoint(walk.bounds, scope.breakpoint) &&
    ruleTargets(selector, node, scope)
  ) {
    for (const name of propertyNames(rule.style)) {
      out.add(name);
    }
  }
  if (rule.cssRules?.length) {
    collect(rule.cssRules, node, scope, { ...walk, parent: selector }, out);
  }
}

function collect(
  list: CSSRuleList,
  node: Element,
  scope: MarkScope,
  walk: Walk,
  out: Set<string>
): void {
  for (const rule of Array.from(list)) {
    const style = rule as Partial<CSSStyleRule>;
    if (typeof style.selectorText === "string" && style.style) {
      collectStyle(rule as CSSStyleRule, node, scope, walk, out);
      continue;
    }
    const { media } = rule as Partial<CSSMediaRule>;
    const group = rule as Partial<CSSGroupingRule>;
    if (group.cssRules) {
      const bounds = media
        ? [...walk.bounds, ...widthConditions(media.mediaText)]
        : walk.bounds;
      collect(group.cssRules, node, scope, { ...walk, bounds }, out);
      continue;
    }
    const imported = asImportRule(rule);
    if (imported) {
      try {
        collect(imported.cssRules, node, scope, walk, out);
      } catch {
        // A cross-origin import cannot be read; it marks nothing.
      }
    }
  }
}

/**
 * The longhands stylesheets set for `node` at exactly this breakpoint and
 * state. Sheets the page cannot read are skipped.
 */
export function longhandsSetHere(node: Element, scope: MarkScope): Set<string> {
  const out = new Set<string>();
  const doc = node.ownerDocument;
  if (!doc) {
    return out;
  }
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    collect(rules, node, scope, { bounds: [], parent: "" }, out);
  }
  return out;
}

/** Whether any longhand of `property` is in `set`. */
export function propertySet(
  doc: Document,
  set: ReadonlySet<string>,
  property: string
): boolean {
  return longhands(doc, property).some((name) => set.has(name));
}
