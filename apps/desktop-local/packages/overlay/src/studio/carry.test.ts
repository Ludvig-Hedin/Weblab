import type { ElementContext } from "@airship/protocol";
import { describe, expect, it } from "vitest";
import { ChangeSet } from "../change-set";
import { changesSince, restoreLater, snapshotSent } from "./carry";

const element = { classes: ["card"], tagName: "div" } as ElementContext;

describe("edits made while a Studio save runs", () => {
  it("survive the clear after the save, and only those", () => {
    const node = document.createElement("div");
    document.body.append(node);
    const set = new ChangeSet();
    const record = (property: string, to: string, state?: ":hover") =>
      set.record({
        element,
        from: "",
        node,
        property,
        source: null,
        target: { state },
        to,
      });
    record("opacity", "0.5");
    record("rotate", "4deg");
    const sent = snapshotSent(set);
    // While saving: one new field, one changed again, one untouched.
    record("cursor", "pointer");
    record("rotate", "8deg");
    record("scale", "1.1", ":hover");
    const later = changesSince(set, sent);
    set.clearPreviews();
    set.clear();
    restoreLater(set, later);
    const kept = set
      .entries()
      .flatMap((e) =>
        e.changes.map((c) => `${c.property}:${c.to}:${c.state ?? ""}`)
      )
      .sort();
    expect(kept).toEqual([
      "cursor:pointer:",
      "rotate:8deg:",
      "scale:1.1::hover",
    ]);
    expect(node.style.getPropertyValue("cursor")).toBe("pointer");
    node.remove();
  });
});
