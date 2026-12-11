/** A normal, unlayered site rule beats a Tailwind utility regardless of specificity. */
export function unlayeredProperties(
  node: Element,
  properties: string[]
): string[] {
  // The matrix runs this same reader through Playwright's evaluate(). Keep
  // its selector logic inside the function that crosses into the page.
  function nestedSelector(local: string, parent: string) {
    if (!parent) {
      return local;
    }
    const scope = `:is(${parent})`;
    if (local.includes("&")) {
      return local.replaceAll("&", () => scope);
    }
    // A relative combinator follows the parent directly. For a selector list
    // group its alternatives so that every branch stays under the parent.
    return local.startsWith(">") ||
      local.startsWith("+") ||
      local.startsWith("~")
      ? `${scope} ${local}`
      : `${scope} :is(${local})`;
  }
  const view = node.ownerDocument?.defaultView;
  if (!(view && node.isConnected)) {
    return [];
  }
  const found = new Set<string>();
  function record(style: CSSStyleDeclaration, selector: string) {
    if (!(selector && node.matches(selector))) {
      return;
    }
    for (const property of properties) {
      if (style.getPropertyValue(property) || style.getPropertyValue("all")) {
        found.add(property);
      }
    }
  }
  function visit(rules: CSSRuleList, parent = "") {
    for (const rule of rules) {
      // Use the owning realm's rule names. Canvas nodes live in an iframe.
      switch (rule.constructor.name) {
        case "CSSStyleRule": {
          const style = rule as CSSStyleRule;
          const selector = nestedSelector(style.selectorText, parent);
          record(style.style, selector);
          if (style.cssRules?.length) {
            visit(style.cssRules, selector);
          }
          break;
        }
        case "CSSNestedDeclarations":
          record((rule as CSSStyleRule).style, parent);
          break;
        case "CSSMediaRule": {
          const media = rule as CSSMediaRule;
          if (view?.matchMedia(media.conditionText).matches) {
            visit(media.cssRules, parent);
          }
          break;
        }
        case "CSSSupportsRule": {
          const supports = rule as CSSSupportsRule;
          if (view?.CSS.supports(supports.conditionText)) {
            visit(supports.cssRules, parent);
          }
          break;
        }
        default:
          break;
      }
    }
  }
  for (const sheet of node.ownerDocument.styleSheets) {
    if (
      sheet.disabled ||
      (sheet.media?.mediaText &&
        !view.matchMedia(sheet.media.mediaText).matches)
    ) {
      continue;
    }
    try {
      visit(sheet.cssRules);
    } catch {
      /* An unreadable sheet supplies no evidence. */
    }
  }
  return [...found];
}
