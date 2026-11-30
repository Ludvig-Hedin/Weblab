/**
 * `transition` as a list of rows: what animates, for how long, and how it
 * eases. The Studio Style panel's Transitions section edits these and writes
 * the whole list back as one `transition` declaration, so a save is one
 * property however many rows there are.
 *
 * A delay is kept when the source has one, but is not edited here: Webflow's
 * Transitions row has no delay either, and dropping it silently would change
 * the site.
 */
import { splitTop, splitWords } from "./css-value";

export interface TransitionRow {
  delay: string;
  /** In milliseconds, as a CSS time: `200ms`. */
  duration: string;
  easing: string;
  enabled: boolean;
  property: string;
}

export const TRANSITION_PROPERTIES: readonly {
  label: string;
  value: string;
}[] = [
  { label: "All properties", value: "all" },
  { label: "Opacity", value: "opacity" },
  // `transform` here is the Skew row: Move, Scale and Rotate write their
  // own properties and have their own entries.
  { label: "Skew", value: "transform" },
  { label: "Move", value: "translate" },
  { label: "Scale", value: "scale" },
  { label: "Rotate", value: "rotate" },
  { label: "Background color", value: "background-color" },
  { label: "Text color", value: "color" },
  { label: "Border color", value: "border-color" },
  { label: "Box shadow", value: "box-shadow" },
  { label: "Filter", value: "filter" },
  { label: "Width", value: "width" },
  { label: "Height", value: "height" },
];

export const TRANSITION_EASINGS: readonly { label: string; value: string }[] = [
  { label: "Ease", value: "ease" },
  { label: "Linear", value: "linear" },
  { label: "Ease in", value: "ease-in" },
  { label: "Ease out", value: "ease-out" },
  { label: "Ease in and out", value: "ease-in-out" },
];

const TIME = /^(-?\d*\.?\d+(?:e[+-]?\d+)?)(ms|s)$/i;
const EASING_WORDS = new Set([
  "ease",
  "linear",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "step-start",
  "step-end",
]);
const EASING_FUNCTION = /^(?:cubic-bezier|steps|linear)\(/i;

/** A CSS time as whole milliseconds, or null for anything else. */
export function toMs(value: string): number | null {
  const match = TIME.exec(value.trim());
  if (!match) {
    return null;
  }
  const n = Number(match[1]);
  return Math.round(match[2].toLowerCase() === "s" ? n * 1000 : n);
}

/** Split one transition entry into time, easing and property tokens. */
function parseEntry(entry: string): TransitionRow | null {
  const tokens = splitWords(entry.trim());
  if (!tokens.length) {
    return null;
  }
  const times: string[] = [];
  let easing = "";
  let property = "";
  for (const token of tokens) {
    if (TIME.test(token)) {
      times.push(token);
    } else if (EASING_WORDS.has(token) || EASING_FUNCTION.test(token)) {
      easing = token;
    } else if (property) {
      // A second bare word is a `transition-behavior` or something newer
      // than this model; the row cannot round-trip it.
      return null;
    } else {
      property = token;
    }
  }
  const duration = toMs(times[0] ?? "0s") ?? 0;
  const delay = toMs(times[1] ?? "0s") ?? 0;
  return {
    delay: delay ? `${delay}ms` : "",
    duration: `${duration}ms`,
    easing: easing || "ease",
    enabled: true,
    property: property || "all",
  };
}

/**
 * Rows for a `transition` value. Computed style reports "no transition" as
 * `all 0s ease 0s`, which is no row at all. Returns null when an entry
 * cannot be modelled, so the panel can show the value as written instead.
 */
export function parseTransitions(css: string): TransitionRow[] | null {
  const value = css.trim();
  if (!value || value === "none") {
    return [];
  }
  const rows: TransitionRow[] = [];
  for (const entry of splitTop(value)) {
    const row = parseEntry(entry);
    if (!row) {
      return null;
    }
    if (row.duration === "0ms" && !row.delay && row.property === "all") {
      continue;
    }
    rows.push(row);
  }
  return rows;
}

/** One `transition` value for the enabled rows; `none` when there are none. */
export function formatTransitions(rows: readonly TransitionRow[]): string {
  const on = rows.filter((row) => row.enabled);
  if (!on.length) {
    return "none";
  }
  return on
    .map((row) =>
      [row.property, row.duration, row.easing, row.delay]
        .filter(Boolean)
        .join(" ")
    )
    .join(", ");
}

/** The row the `+` adds: something that animates, at a pace that reads. */
export function blankTransition(taken: readonly string[]): TransitionRow {
  const property =
    ["all", "opacity", "transform", "background-color", "color"].find(
      (p) => !taken.includes(p)
    ) ?? "all";
  return {
    delay: "",
    duration: "200ms",
    easing: "ease",
    enabled: true,
    property,
  };
}
