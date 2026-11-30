import type { CreateJobRequest } from "@airship/protocol";
import { describe, expect, it } from "vitest";
import { withStudioSource } from "./source-ops";

const element = {
  classes: ["card"],
  displayName: null,
  tagName: "div",
  textPreview: "",
};
const source = {
  file: "app/page.tsx",
  line: 12,
  studioPreview: "5d3c0f5e-6b1a-4c55-9a8f-0e3f6e2b7c11",
};
const base: CreateJobRequest = { prompt: "" };

describe("withStudioSource", () => {
  it("moves added blocks, attributes, text, props and component actions to Studio", () => {
    const callSite = { file: "app/page.tsx", line: 20 };
    const component = {
      callSite,
      definition: "components/Card.tsx",
      name: "Card",
      pages: [],
    };
    const out = withStudioSource(
      {
        ...base,
        attrChanges: [
          {
            changes: [{ attribute: "alt", from: "", to: "Team" }],
            element,
            source,
          },
        ],
        componentActions: [
          { action: "create-component", element, name: "Hero", source },
          { action: "detach", component, element, source },
        ],
        propChanges: [
          { component, control: "text", from: null, prop: "title", to: "Arka" },
        ],
        structuralChanges: [
          {
            element,
            html: "<p>Hi</p>",
            op: "insert",
            position: "after",
            source,
          },
          {
            element,
            html: "<form></form>",
            op: "insert",
            position: "inside",
            source,
          },
        ],
        textChanges: [{ element, from: "Lumen", source, to: "Lumen 2" }],
      },
      [{}, { block: { kind: "form" } }]
    );
    expect(out.attrChanges).toBeUndefined();
    expect(out.structuralChanges).toBeUndefined();
    expect(out.textChanges).toBeUndefined();
    expect(out.propChanges).toBeUndefined();
    expect(out.componentActions).toBeUndefined();
    expect(out.studioSource?.map((op) => op.op)).toEqual([
      "insert",
      "insert",
      "attr",
      "text",
      "prop",
      "create-component",
      "detach",
    ]);
    expect(out.studioSource?.[0]).toMatchObject({
      block: { html: "<p>Hi</p>", kind: "html" },
      position: "after",
    });
    expect(out.studioSource?.[1]).toMatchObject({ block: { kind: "form" } });
    expect(out.studioSource?.[4]).toEqual({
      instance: { callSite, definition: "components/Card.tsx", name: "Card" },
      op: "prop",
      prop: "title",
      value: "Arka",
    });
  });

  it("adds next to an instance where it is used", () => {
    const instance = {
      callSite: { file: "app/page.tsx", line: 30 },
      definition: null,
      name: "Hero",
    };
    const out = withStudioSource(
      {
        ...base,
        structuralChanges: [
          {
            element,
            html: "<p>x</p>",
            op: "insert",
            position: "after",
            source: null,
          },
        ],
      },
      [{ instance }]
    );
    expect(out.studioSource?.[0]).toMatchObject({ instance, op: "insert" });
  });

  it("leaves what Studio cannot write where it was", () => {
    const request: CreateJobRequest = {
      ...base,
      componentActions: [{ action: "create-component", element, source }],
      structuralChanges: [{ element, op: "delete", source }],
      textChanges: [{ element, from: "a", source: null, to: "b" }],
    };
    expect(withStudioSource(request, [])).toBe(request);
  });
});
