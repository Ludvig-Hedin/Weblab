import { describe, expect, it } from "vitest";
import {
  formatOrigin,
  formatScale,
  formatSkew,
  formatTranslate,
  parseOrigin,
  parseScale,
  parseSkew,
  parseTranslate,
} from "./transforms";

describe("scale", () => {
  it("reads none, one and two factors", () => {
    expect(parseScale("none")).toEqual({ x: "1", y: "1" });
    expect(parseScale("1.2")).toEqual({ x: "1.2", y: "1.2" });
    expect(parseScale("1.2 0.8")).toEqual({ x: "1.2", y: "0.8" });
    expect(parseScale("150%")).toEqual({ x: "1.5", y: "1.5" });
  });

  it("writes a single factor when uniform and none at 1", () => {
    expect(formatScale({ x: "1.1", y: "1.1" })).toBe("1.1");
    expect(formatScale({ x: "1.1", y: "0.9" })).toBe("1.1 0.9");
    expect(formatScale({ x: "1", y: "1" })).toBe("none");
  });
});

describe("skew", () => {
  it("reads skew functions and nothing else", () => {
    expect(parseSkew("none")).toEqual({ x: "0", y: "0" });
    expect(parseSkew("skew(10deg, 5deg)")).toEqual({ x: "10", y: "5" });
    expect(parseSkew("skewX(10deg) skewY(-4deg)")).toEqual({
      x: "10",
      y: "-4",
    });
    expect(parseSkew("skew(12deg)")).toEqual({ x: "12", y: "0" });
    expect(parseSkew("rotate(4deg)")).toBeNull();
    expect(parseSkew("matrix(1, 0, 0, 1, 0, 0)")).toBeNull();
    expect(parseSkew("translate3d(0, 10px, 0) skewX(4deg)")).toBeNull();
  });

  it("writes the shortest skew", () => {
    expect(formatSkew({ x: "0", y: "0" })).toBe("none");
    expect(formatSkew({ x: "8", y: "0" })).toBe("skewX(8deg)");
    expect(formatSkew({ x: "0", y: "-3" })).toBe("skewY(-3deg)");
    expect(formatSkew({ x: "8", y: "3" })).toBe("skew(8deg, 3deg)");
    expect(parseSkew(formatSkew({ x: "8", y: "3" }))).toEqual({
      x: "8",
      y: "3",
    });
  });
});

describe("translate", () => {
  it("round-trips offsets", () => {
    expect(parseTranslate("none")).toEqual({ x: "0px", y: "0px" });
    expect(parseTranslate("4px 50%")).toEqual({ x: "4px", y: "50%" });
    expect(formatTranslate({ x: "4px", y: "0px" })).toBe("4px 0px");
    expect(formatTranslate({ x: "0px", y: "0%" })).toBe("none");
  });
});

describe("origin", () => {
  it("names the nine points in any order", () => {
    expect(parseOrigin("")).toEqual({ x: "center", y: "center" });
    expect(parseOrigin("left top")).toEqual({ x: "left", y: "top" });
    expect(parseOrigin("top left")).toEqual({ x: "left", y: "top" });
    expect(parseOrigin("center bottom")).toEqual({ x: "center", y: "bottom" });
    expect(parseOrigin("100% 0%")).toEqual({ x: "right", y: "top" });
    expect(parseOrigin("12px 30px")).toBeNull();
  });

  it("writes center for the middle", () => {
    expect(formatOrigin("center", "center")).toBe("center");
    expect(formatOrigin("right", "bottom")).toBe("right bottom");
  });
});
