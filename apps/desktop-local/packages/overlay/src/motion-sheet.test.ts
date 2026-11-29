import { describe, expect, it } from "vitest";
import { isEditorSheet, markEditorSheet } from "./motion-gate";
import { studioStyles } from "./studio-preview";

describe("Studio evidence beside the editor's motion freeze", () => {
  it("captures page sheets when only the editor adopted one", () => {
    const style = document.createElement("style");
    style.textContent = ".card { display: flex; }";
    document.head.append(style);
    const node = document.createElement("div");
    node.className = "card";
    document.body.append(node);
    const freeze = new CSSStyleSheet();
    freeze.replaceSync("* { transition-duration: 0.01ms !important; }");
    markEditorSheet(freeze);
    document.adoptedStyleSheets = [freeze];
    expect(isEditorSheet(freeze)).toBe(true);
    expect(studioStyles(node).sheets?.length).toBe(1);

    const page = new CSSStyleSheet();
    document.adoptedStyleSheets = [freeze, page];
    expect(studioStyles(node).sheets).toBeUndefined();
    document.adoptedStyleSheets = [];
    style.remove();
    node.remove();
  });
});
