/** A normal, unlayered site rule beats a Tailwind utility regardless of specificity. */
export function unlayeredProperties(
  node: Element,
  properties: string[]
): string[] {
  const view = node.ownerDocument?.defaultView;
  if (!(view && node.isConnected)) {
    return [];
  }
  const found = new Set<string>();
  function record(rule: CSSStyleRule) {
    if (!node.matches(rule.selectorText)) {
      return;
    }
    for (const property of properties) {
      if (
        rule.style.getPropertyValue(property) ||
        rule.style.getPropertyValue("all")
      ) {
        found.add(property);
      }
    }
  }
  function visit(rules: CSSRuleList) {
    for (const rule of rules) {
      // Use the owning realm's rule names. Canvas nodes live in an iframe.
      switch (rule.constructor.name) {
        case "CSSStyleRule": {
          record(rule as CSSStyleRule);
          break;
        }
        case "CSSMediaRule": {
          const media = rule as CSSMediaRule;
          if (view?.matchMedia(media.conditionText).matches) {
            visit(media.cssRules);
          }
          break;
        }
        case "CSSSupportsRule": {
          const supports = rule as CSSSupportsRule;
          if (view?.CSS.supports(supports.conditionText)) {
            visit(supports.cssRules);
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
