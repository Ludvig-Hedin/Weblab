import type { CreateJobRequest, ElementContext } from "@airship/protocol";
import { describe, expect, it, vi } from "vitest";
import { ChangeSet } from "../change-set";
import { ScopeStamps, splitByScope } from "./scope-stamps";
import { unlayeredProperties } from "./utility-priority";

const element = { classes: ["work-card"], tagName: "div" } as ElementContext;

describe("Studio scope per edit", () => {
  it("keeps each edit's scope and splits the save by it", () => {
    const node = document.createElement("div");
    const set = new ChangeSet();
    const stamps = new ScopeStamps();
    let scope: "class" | "only" = "class";
    const edit = (property: string, to: string) => {
      set.record({ element, from: "", node, property, source: null, to });
      stamps.stamp(set, () => scope);
    };
    edit("overflow", "hidden");
    scope = "only";
    edit("rotate", "2deg");
    scope = "class";
    edit("cursor", "help");
    const request = {
      prompt: "",
      visualChanges: set.targets(),
    } as unknown as CreateJobRequest;
    const split = splitByScope(
      request,
      () => node,
      (n, change) => stamps.scopeOf(n as Element, change, "class")
    );
    const summary = split.visualChanges?.map((t) => [
      t.studioMode ?? "class",
      t.changes.map((c) => c.property).sort(),
    ]);
    expect(summary).toEqual([
      ["class", ["cursor", "overflow"]],
      ["only-this-one", ["rotate"]],
    ]);
  });

  it("a later edit of the same property takes the newer scope", () => {
    const node = document.createElement("div");
    const set = new ChangeSet();
    const stamps = new ScopeStamps();
    set.record({
      element,
      from: "",
      node,
      property: "cursor",
      source: null,
      to: "help",
    });
    stamps.stamp(set, () => "only");
    set.record({
      element,
      from: "",
      node,
      property: "cursor",
      source: null,
      to: "move",
    });
    stamps.stamp(set, () => "class");
    const [change] = set.entries()[0].changes;
    expect(stamps.scopeOf(node, change, "only")).toBe("class");
  });
});

describe("the class a Studio edit targets", () => {
  it("skips a one-off utility the project does not count as a class", async () => {
    const { classTargetIndex } = await import("./classes");
    expect(
      classTargetIndex([
        { name: "work-card", usage: 3 },
        { name: "[rotate:2deg]", usage: null },
      ])
    ).toBe(0);
    expect(classTargetIndex([{ name: "x", usage: null }])).toBe(0);
  });
});

it("gives a one-off priority only for a matching unlayered declaration", () => {
  const { head, body } = document;
  const css = document.createElement("style");
  css.textContent = ".owned { color: red } .elsewhere { opacity: .8 }";
  const node = document.createElement("h1");
  node.className = "owned";
  head.append(css);
  body.append(node);
  try {
    expect(unlayeredProperties(node, ["color", "opacity"])).toEqual(["color"]);
  } finally {
    css.remove();
    node.remove();
  }
});

it("accounts for the enclosing selector of a nested unlayered rule", () => {
  const banner = document.createElement("section");
  banner.className = "banner";
  const title = document.createElement("h1");
  title.className = "title";
  banner.append(title);
  document.body.append(banner);
  const css = document.createElement("style");
  document.head.append(css);
  const { sheet } = css;
  if (!sheet) {
    throw new Error("Missing fixture stylesheet");
  }
  sheet.insertRule(".banner {}");
  const parent = sheet.cssRules[0] as CSSStyleRule;
  const child = new CSSStyleSheet();
  child.insertRule(".title { color: red }");
  Object.defineProperty(parent, "cssRules", { value: child.cssRules });
  try {
    expect(unlayeredProperties(title, ["color"])).toEqual(["color"]);
    banner.className = "elsewhere";
    expect(unlayeredProperties(title, ["color"])).toEqual([]);
  } finally {
    banner.remove();
    css.remove();
  }
});

it("reads declarations that CSSOM nests directly under a matching media rule", () => {
  const css = document.createElement("style");
  const title = document.createElement("h1");
  title.className = "title";
  document.body.append(title);
  document.head.append(css);
  const media = vi.spyOn(window, "matchMedia");
  try {
    const child = new CSSStyleSheet();
    child.insertRule(".probe { color: red }");
    const { style } = child.cssRules[0] as CSSStyleRule;
    const { sheet } = css;
    if (!sheet) {
      throw new Error("Missing fixture stylesheet");
    }
    sheet.insertRule(".title {}");
    const [parent] = Array.from(sheet.cssRules);
    Object.defineProperty(parent, "cssRules", {
      value: [
        {
          constructor: { name: "CSSMediaRule" },
          conditionText: "(min-width: 700px)",
          cssRules: [{ constructor: { name: "CSSNestedDeclarations" }, style }],
        },
      ],
    });
    for (const matches of [true, false]) {
      media.mockReturnValue({ matches } as MediaQueryList);
      expect(unlayeredProperties(title, ["color"])).toEqual(
        matches ? ["color"] : []
      );
    }
  } finally {
    media.mockRestore();
    css.remove();
    title.remove();
  }
});
