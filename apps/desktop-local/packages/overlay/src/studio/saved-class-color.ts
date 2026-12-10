import type { StyleChange } from "@airship/protocol";

const literal = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

/** Does the browser have this exact class declaration in an active rule? */
function hasColor(
  doc: Document,
  selectors: ReadonlySet<string>,
  value: string
): boolean {
  const view = doc.defaultView;
  if (!view) {
    return false;
  }
  function contains(rules: CSSRuleList, inside = false): boolean {
    return Array.from(rules).some((rule) => {
      if (rule.constructor.name === "CSSMediaRule") {
        const media = rule as CSSMediaRule;
        return (
          view?.matchMedia(media.conditionText).matches &&
          contains(media.cssRules, inside)
        );
      }
      if (rule.constructor.name === "CSSLayerBlockRule") {
        return contains((rule as CSSGroupingRule).cssRules, inside);
      }
      if (rule.constructor.name === "CSSNestedDeclarations") {
        return inside && (rule as CSSStyleRule).style.color === value;
      }
      if (rule.constructor.name !== "CSSStyleRule") {
        return false;
      }
      const style = rule as CSSStyleRule;
      const selected =
        selectors.has(style.selectorText) ||
        (inside && style.selectorText === "&");
      return (
        selected &&
        (style.style.color === value ||
          (style.cssRules?.length > 0 && contains(style.cssRules, true)))
      );
    });
  }
  return Array.from(doc.styleSheets).some((sheet) => {
    if (
      sheet.disabled ||
      (sheet.media?.mediaText &&
        !view.matchMedia(sheet.media.mediaText).matches)
    ) {
      return false;
    }
    try {
      return contains(sheet.cssRules);
    } catch {
      return false;
    }
  });
}

/** Check a literal class colour even when the complete site exceeds the
 * cascade analyser's size limit. Only a newly delivered declaration proves
 * that this copy of the page has received the save. */
export function savedClassColor(node: Element, change: StyleChange) {
  const view = node.ownerDocument.defaultView;
  if (
    !view ||
    change.property !== "color" ||
    !literal.test(change.to) ||
    !node.classList.length
  ) {
    return;
  }
  const selectors = new Set(
    Array.from(node.classList, (name) => `.${CSS.escape(name)}`)
  );
  const target = node.localName + [...selectors].join("");
  if (node.ownerDocument.querySelectorAll(target).length !== 1) {
    return;
  }
  const probe = node.ownerDocument.createElement("span").style;
  probe.color = change.to;
  const desired = probe.color;
  if (!desired || hasColor(node.ownerDocument, selectors, desired)) {
    return;
  }
  const { href } = view.location;
  const width = view.innerWidth;
  return async () => {
    const until = performance.now() + 9000;
    let previous = "";
    while (performance.now() < until) {
      if (view.location.href !== href || view.innerWidth !== width) {
        return;
      }
      const matches = view.document.querySelectorAll(target);
      const [current] = matches;
      if (
        matches.length === 1 &&
        current &&
        !(current as HTMLElement).style?.color &&
        !current.getAnimations().some((a) => a.playState === "running") &&
        hasColor(view.document, selectors, desired)
      ) {
        const actual = view.getComputedStyle(current).color;
        if (actual === desired) {
          return "changed" as const;
        }
        if (actual && actual === previous) {
          return "unchanged" as const;
        }
        previous = actual;
      } else {
        previous = "";
      }
      // biome-ignore lint/performance/noAwaitInLoops: Wait for the saved stylesheet, then confirm a stable value.
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };
}
