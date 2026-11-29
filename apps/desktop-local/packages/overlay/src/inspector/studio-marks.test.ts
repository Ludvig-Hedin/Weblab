import { afterEach, describe, expect, it } from "vitest";
import {
  longhandsSetHere,
  propertySet,
  selectorState,
  targetsBreakpoint,
  widthConditions,
} from "./studio-marks";

describe("widthConditions", () => {
  it("reads legacy and range media syntax", () => {
    expect(widthConditions("(max-width: 991px)")).toEqual([
      { direction: "max", px: 991 },
    ]);
    expect(widthConditions("(width >= 48rem)")).toEqual([
      { direction: "min", px: 768 },
    ]);
    expect(widthConditions("(width < 992px)")[0].direction).toBe("max");
    expect(widthConditions("(hover: hover)")).toEqual([]);
  });
});

describe("targetsBreakpoint", () => {
  const tablet = { direction: "max" as const, width: 991 };
  it("matches Studio's own one-off and class media for the frame", () => {
    expect(targetsBreakpoint(widthConditions("(width < 992px)"), tablet)).toBe(
      true
    );
    expect(
      targetsBreakpoint(widthConditions("(max-width: 991.98px)"), tablet)
    ).toBe(true);
    expect(
      targetsBreakpoint(widthConditions("(max-width: 767px)"), tablet)
    ).toBe(false);
    expect(
      targetsBreakpoint(widthConditions("(width >= 48rem)"), {
        direction: "min",
        width: 768,
      })
    ).toBe(true);
  });

  it("treats an unbounded rule as the base and nothing else", () => {
    expect(targetsBreakpoint([], null)).toBe(true);
    expect(targetsBreakpoint([], tablet)).toBe(false);
    expect(targetsBreakpoint(widthConditions("(max-width: 991px)"), null)).toBe(
      false
    );
  });
});

describe("selectorState", () => {
  it("names the longest state a selector mentions", () => {
    expect(selectorState(".card:hover")).toBe(":hover");
    expect(selectorState(".card:focus-visible")).toBe(":focus-visible");
    expect(selectorState(".card")).toBeNull();
    expect(selectorState(".hover\\:x:hover")).toBe(":hover");
  });
});

describe("longhandsSetHere", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("finds the declarations for this breakpoint and state only", () => {
    const style = document.createElement("style");
    style.textContent = `
      .card { opacity: 1; }
      .card:hover { box-shadow: 0 1px 2px black; }
      @media (max-width: 991px) {
        .card { transition: opacity 200ms ease; }
        .card:hover { rotate: 4deg; }
      }`;
    document.head.append(style);
    const node = document.createElement("div");
    node.className = "card";
    document.body.append(node);
    const tablet = { direction: "max" as const, width: 991 };

    const base = longhandsSetHere(node, { breakpoint: null, state: null });
    expect(propertySet(document, base, "opacity")).toBe(true);
    expect(propertySet(document, base, "box-shadow")).toBe(false);

    const hover = longhandsSetHere(node, { breakpoint: null, state: ":hover" });
    expect(propertySet(document, hover, "box-shadow")).toBe(true);
    expect(propertySet(document, hover, "opacity")).toBe(false);

    const tabletBase = longhandsSetHere(node, {
      breakpoint: tablet,
      state: null,
    });
    expect(propertySet(document, tabletBase, "transition")).toBe(true);
    expect(propertySet(document, tabletBase, "opacity")).toBe(false);

    const tabletHover = longhandsSetHere(node, {
      breakpoint: tablet,
      state: ":hover",
    });
    expect(propertySet(document, tabletHover, "rotate")).toBe(true);
    expect(propertySet(document, tabletHover, "box-shadow")).toBe(false);
  });
});
