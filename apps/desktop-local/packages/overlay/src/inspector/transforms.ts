/**
 * The values behind Studio's Transforms section.
 *
 * Move, Scale and Rotate write the individual CSS properties (`translate`,
 * `scale`, `rotate`), which compose with each other and with anything else
 * on the element without one control overwriting another. Skew has no
 * property of its own, so it is the one control that writes `transform` —
 * and only while `transform` holds nothing but a skew. Any other authored
 * `transform` is shown as written, never rewritten.
 */
import { splitWords } from "./css-value";

export interface Pair {
  x: string;
  y: string;
}

const NUMBER = /^-?\d*\.?\d+$/;
const SKEW_FN = /^skew(X|Y)?\((.*)\)$/i;
const ANGLE = /^(-?\d*\.?\d+)(deg)?$/i;

/** `scale` as two factors; `none` is 1 by 1. */
export function parseScale(value: string): Pair {
  const words = splitWords(value.trim()).filter((w) => w !== "none");
  const [x = "1", y = x] = words.map((w) =>
    w.endsWith("%") ? String(Number.parseFloat(w) / 100) : w
  );
  return { x, y };
}

/** One `scale` value: a single factor when uniform, `none` at 1. */
export function formatScale({ x, y }: Pair): string {
  const sx = NUMBER.test(x) ? x : "1";
  const sy = NUMBER.test(y) ? y : sx;
  if (Number(sx) === 1 && Number(sy) === 1) {
    return "none";
  }
  return sx === sy ? sx : `${sx} ${sy}`;
}

/** A bare number of degrees for an angle token, or null. */
function degrees(token: string | undefined): string | null {
  const match = ANGLE.exec((token ?? "0").trim());
  return match ? String(Number(match[1])) : null;
}

/**
 * The skew in an authored `transform`, or null when that transform holds
 * anything else (a matrix, a translate, a rotate) the Skew fields would lose.
 */
export function parseSkew(transform: string): Pair | null {
  const value = transform.trim();
  if (!value || value === "none") {
    return { x: "0", y: "0" };
  }
  const skew = { x: "0", y: "0" };
  for (const fn of splitWords(value)) {
    const match = SKEW_FN.exec(fn);
    if (!match) {
      return null;
    }
    const [first, second] = match[2].split(",");
    const axis = match[1]?.toUpperCase();
    const a = degrees(first);
    if (a === null) {
      return null;
    }
    if (axis === "Y") {
      skew.y = a;
    } else if (axis === "X") {
      skew.x = a;
    } else {
      const b = degrees(second);
      if (b === null) {
        return null;
      }
      skew.x = a;
      skew.y = b;
    }
  }
  return skew;
}

/** The `transform` for a skew; `none` when both angles are zero. */
export function formatSkew({ x, y }: Pair): string {
  const sx = Number(x) || 0;
  const sy = Number(y) || 0;
  if (!(sx || sy)) {
    return "none";
  }
  if (!sy) {
    return `skewX(${sx}deg)`;
  }
  if (!sx) {
    return `skewY(${sy}deg)`;
  }
  return `skew(${sx}deg, ${sy}deg)`;
}

/** `translate` as two lengths, `0px` where missing. */
export function parseTranslate(value: string): Pair {
  const words = splitWords(value.trim()).filter((w) => w !== "none");
  const [x = "0px", y = "0px"] = words;
  return { x, y };
}

/** One `translate` value; `none` when both offsets are zero. */
export function formatTranslate({ x, y }: Pair): string {
  const zero = (v: string): boolean => Number.parseFloat(v) === 0;
  if (zero(x) && zero(y)) {
    return "none";
  }
  return `${x} ${y}`;
}

export const ORIGIN_X = ["left", "center", "right"] as const;
export const ORIGIN_Y = ["top", "center", "bottom"] as const;
export type OriginX = (typeof ORIGIN_X)[number];
export type OriginY = (typeof ORIGIN_Y)[number];

const PERCENT_X: Record<string, OriginX> = {
  "0%": "left",
  "50%": "center",
  "100%": "right",
};
const PERCENT_Y: Record<string, OriginY> = {
  "0%": "top",
  "50%": "center",
  "100%": "bottom",
};

interface Point {
  x?: string;
  y?: string;
}

/** Which axis one origin word sets, and to what; null for a length. */
function originSlot(
  word: string,
  index: number,
  point: Point
): ["x" | "y", string] | null {
  if (word === "left" || word === "right") {
    return ["x", word];
  }
  if (word === "top" || word === "bottom") {
    return ["y", word];
  }
  const axis = index === 0 && point.x === undefined ? "x" : "y";
  if (word === "center") {
    return [point.x === undefined ? "x" : "y", word];
  }
  const table: Record<string, string> = axis === "x" ? PERCENT_X : PERCENT_Y;
  return word in table ? [axis, table[word]] : null;
}

/**
 * Which of the nine origin points a `transform-origin` names, or null for
 * any other point, which the panel keeps as written.
 */
export function parseOrigin(value: string): { x: OriginX; y: OriginY } | null {
  const words = splitWords(value.trim() || "center")
    .slice(0, 2)
    .map((w) => w.toLowerCase());
  const point: Point = {};
  for (const [index, word] of words.entries()) {
    const slot = originSlot(word, index, point);
    if (!slot) {
      return null;
    }
    point[slot[0]] = slot[1];
  }
  return {
    x: (point.x ?? "center") as OriginX,
    y: (point.y ?? "center") as OriginY,
  };
}

/** The `transform-origin` for a point: `center` for the middle. */
export function formatOrigin(x: OriginX, y: OriginY): string {
  if (x === "center" && y === "center") {
    return "center";
  }
  return `${x} ${y}`;
}
