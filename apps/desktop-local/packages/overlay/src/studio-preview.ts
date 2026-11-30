import { isEditorSheet } from "./motion-gate";
// Capture evidence before inspector styles are applied. Browsers may deny access
// to external sheets; in that case the agent handles the edit.
export function studioStyles(node: Element, readingSave = false) {
  const doc = node.ownerDocument;
  const sheets: { path?: string; css: string }[] = [];
  let utility: string | undefined;
  let total = 0;
  const active: string[] = [];
  function selector(style: CSSStyleRule, base: boolean) {
    if (
      (style.style.display || style.style.getPropertyValue("all")) &&
      node.matches(style.selectorText)
    ) {
      active.push(
        base &&
          style.style.display ===
            doc.defaultView?.getComputedStyle(node).display
          ? style.selectorText
          : ""
      );
    }
  }
  function inspect(rules: CSSRuleList, base = true) {
    for (const rule of Array.from(rules)) {
      if ("selectorText" in rule && "style" in rule) {
        const style = rule as CSSStyleRule;
        selector(style, base);
        if (style.cssRules?.length) {
          inspect(style.cssRules, false);
        }
      } else if ("cssRules" in rule) {
        inspect(
          (rule as CSSGroupingRule).cssRules,
          base && rule.constructor.name === "CSSLayerBlockRule"
        );
      } else if (rule.type === 3) {
        throw new Error("Imported sheet");
      }
    }
  }
  try {
    if (
      node.getRootNode() !== doc ||
      // The editor's own motion freeze is not page styling.
      doc.adoptedStyleSheets.some((sheet) => !isEditorSheet(sheet)) ||
      (!readingSave && node.hasAttribute("style"))
    ) {
      return {};
    }
    for (const sheet of Array.from(doc.styleSheets)) {
      if (sheet.disabled) {
        continue;
      }
      if (sheet.media.mediaText && sheet.media.mediaText !== "all") {
        return {};
      }
      const rules = sheet.cssRules;
      inspect(rules);
      const css = Array.from(rules, (rule) => rule.cssText).join("\n");
      total += css.length;
      if (sheets.length >= 12 || total > 256_000) {
        return {};
      }
      const url = sheet.href ? new URL(sheet.href, doc.baseURI) : null;
      sheets.push({
        css,
        path: url?.origin === doc.location.origin ? url.pathname : undefined,
      });
    }
    if (active.length === 1) {
      utility = Array.from(node.classList).find(
        (cls) => active[0] === `.${cls}`
      );
    }
    return { sheets, utility };
  } catch {
    return {};
  }
}
