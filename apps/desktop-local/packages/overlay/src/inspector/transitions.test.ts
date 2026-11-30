import { describe, expect, it } from "vitest";
import {
  blankTransition,
  formatTransitions,
  parseTransitions,
  toMs,
} from "./transitions";

describe("parseTransitions", () => {
  it("reads computed 'no transition' as no rows", () => {
    expect(parseTransitions("all 0s ease 0s")).toEqual([]);
    expect(parseTransitions("none")).toEqual([]);
    expect(parseTransitions("")).toEqual([]);
  });

  it("reads authored and computed lists in milliseconds", () => {
    expect(
      parseTransitions(
        "opacity 0.2s ease-out 0s, transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1) 50ms"
      )
    ).toEqual([
      {
        delay: "",
        duration: "200ms",
        easing: "ease-out",
        enabled: true,
        property: "opacity",
      },
      {
        delay: "50ms",
        duration: "300ms",
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
        enabled: true,
        property: "transform",
      },
    ]);
  });

  it("defaults a bare duration to all and ease", () => {
    expect(parseTransitions("150ms")).toEqual([
      {
        delay: "",
        duration: "150ms",
        easing: "ease",
        enabled: true,
        property: "all",
      },
    ]);
  });

  it("refuses an entry it cannot round-trip", () => {
    expect(parseTransitions("opacity 1s allow-discrete ease")).toBeNull();
  });
});

describe("formatTransitions", () => {
  it("writes one declaration and keeps an authored delay", () => {
    const rows = parseTransitions("color 0.1s linear 0.3s, opacity 1s");
    expect(rows && formatTransitions(rows)).toBe(
      "color 100ms linear 300ms, opacity 1000ms ease"
    );
  });

  it("drops switched-off rows and writes none when empty", () => {
    const rows = parseTransitions("color 100ms, opacity 200ms") ?? [];
    expect(
      formatTransitions(rows.map((r, i) => ({ ...r, enabled: i === 1 })))
    ).toBe("opacity 200ms ease");
    expect(formatTransitions([])).toBe("none");
  });

  it("round-trips its own output", () => {
    const css = "transform 250ms ease-in-out, background-color 150ms ease";
    const rows = parseTransitions(css) ?? [];
    expect(formatTransitions(rows)).toBe(css);
  });
});

describe("transition helpers", () => {
  it("converts times", () => {
    expect(toMs("0.25s")).toBe(250);
    expect(toMs("90ms")).toBe(90);
    expect(toMs("fast")).toBeNull();
  });

  it("offers a property not already animated", () => {
    expect(blankTransition([]).property).toBe("all");
    expect(blankTransition(["all", "opacity"]).property).toBe("transform");
  });
});

describe("computed time spellings", () => {
  it("reads exponent times as milliseconds", () => {
    expect(toMs("1e-05s")).toBe(0);
    expect(parseTransitions("all 1e-05s ease 0s")).toEqual([]);
  });
});

describe("composeTransition", () => {
  it("zips the four longhands into one value the rows can read", async () => {
    const { composeTransition } = await import("./sections/studio-style");
    const css = composeTransition({
      "transition-delay": "0s",
      "transition-duration": "0.3s, 150ms",
      "transition-property": "transform, opacity",
      "transition-timing-function": "ease-out",
    });
    expect(css).toBe("transform 0.3s ease-out 0s, opacity 150ms ease-out 0s");
    expect(parseTransitions(css)?.map((r) => r.duration)).toEqual([
      "300ms",
      "150ms",
    ]);
    expect(composeTransition({})).toBe("");
  });
});
