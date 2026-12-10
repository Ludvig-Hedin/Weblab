import type { StyleChange } from "@airship/protocol";

const literal = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

/** Does the browser have this exact class declaration in an active rule? */
function hasDeclaration(
  doc: Document,
  selectors: ReadonlySet<string>,
  property: string,
  value?: string
): boolean {
  const view = doc.defaultView;
  if (!view) {
    return false;
  }
  function declares(style: CSSStyleDeclaration) {
    const actual = style.getPropertyValue(property);
    return value === undefined ? Boolean(actual) : actual === value;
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
        return inside && declares((rule as CSSStyleRule).style);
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
        (declares(style.style) ||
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

function observedTarget(
  doc: Document,
  node: Element,
  target: string,
  oneOff: boolean
) {
  if (oneOff && node.isConnected && node.ownerDocument === doc) {
    return node.matches(target) ? (node as HTMLElement) : undefined;
  }
  const matches = doc.querySelectorAll<HTMLElement>(target);
  return matches.length === 1 ? matches[0] : undefined;
}

// Compare against the requested layout unit, even if a competing style
// prevented the inspector's temporary width from taking effect.
function layoutWidth(node: Element, view: Window, requested: string) {
  const match = /^(-?[\d.]+)(px|rem|em)$/.exec(requested);
  if (!match) {
    return;
  }
  const [, amount, unit] = match;
  const base = unit === "rem" ? node.ownerDocument.documentElement : node;
  const font =
    unit === "px" ? 1 : Number.parseFloat(view.getComputedStyle(base).fontSize);
  return Math.round(Number(amount) * font * 64) / 64;
}

/** Capture the inspector preview before it is cleared. For one-offs, the
 * writer supplies the actual added class names after the JSX save. */
export function savedStyleCheck(
  node: Element,
  change: StyleChange,
  oneOff = false
) {
  const view = node.ownerDocument.defaultView;
  const { property } = change;
  if (
    !view ||
    (!oneOff && (property !== "color" || !literal.test(change.to)))
  ) {
    return;
  }
  const original = new Set(
    Array.from(node.classList, (name) => `.${CSS.escape(name)}`)
  );
  const target = node.localName + [...original].join("");
  if (
    !oneOff &&
    (!original.size || node.ownerDocument.querySelectorAll(target).length !== 1)
  ) {
    return;
  }
  const probe = node.ownerDocument.createElement("span").style;
  probe.setProperty(property, change.to);
  const inline = (node as HTMLElement).style?.getPropertyValue(property);
  const requested = probe.getPropertyValue(property);
  // An existing important rule can defeat the temporary inline preview.
  const widthPx =
    property === "width" ? layoutWidth(node, view, requested) : undefined;
  const comparable =
    widthPx !== undefined || (property === "color" && literal.test(change.to));
  const desired =
    oneOff && inline && !comparable
      ? view.getComputedStyle(node).getPropertyValue(property)
      : requested;
  if (
    !desired ||
    (!oneOff && hasDeclaration(node.ownerDocument, original, property, desired))
  ) {
    return;
  }
  const { href } = view.location;
  const width = view.innerWidth;
  const frame = view.frameElement as HTMLIFrameElement | null;
  return (
    _predicted?: boolean,
    signal?: AbortSignal,
    tokens?: readonly string[]
  ) => {
    if (oneOff && !tokens?.length) {
      return;
    }
    const selectors = oneOff
      ? new Set((tokens ?? []).map((name) => `.${CSS.escape(name)}`))
      : original;
    return new Promise<"changed" | "unchanged" | undefined>((resolve) => {
      let observed: Document | undefined;
      let previous = "";
      let timer: ReturnType<typeof setTimeout> | undefined;
      const observer = new MutationObserver(schedule);
      // A save can outlive the original document during hot reload. Listen
      // for CSS delivery on its replacement as well as late-loading links.
      const expiry = setTimeout(finish, 120_000);
      function finish(result?: "changed" | "unchanged") {
        clearTimeout(expiry);
        clearTimeout(timer);
        observer.disconnect();
        observed?.removeEventListener("load", schedule, true);
        frame?.removeEventListener("load", inspect);
        signal?.removeEventListener("abort", cancel);
        resolve(result);
      }
      function cancel() {
        finish();
      }
      function schedule() {
        if (timer !== undefined) {
          return;
        }
        timer = setTimeout(() => {
          timer = undefined;
          inspect();
        }, 100);
      }
      function observeDocument(doc: Document) {
        if (observed === doc) {
          return;
        }
        observed?.removeEventListener("load", schedule, true);
        observer.disconnect();
        observed = doc;
        previous = "";
        observed.addEventListener("load", schedule, true);
        if (doc.documentElement) {
          observer.observe(oneOff ? doc.documentElement : doc.head, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
          });
        }
      }
      function delivered(doc: Document) {
        const current = observedTarget(
          doc,
          node,
          oneOff ? node.localName + [...selectors].join("") : target,
          oneOff
        );
        return current &&
          !current.style.getPropertyValue(property) &&
          hasDeclaration(doc, selectors, property, oneOff ? undefined : desired)
          ? current
          : undefined;
      }
      function inspect() {
        const win = frame ? frame.contentWindow : view;
        if (
          !win ||
          signal?.aborted ||
          win.location.href !== href ||
          win.innerWidth !== width
        ) {
          finish();
          return;
        }
        const doc = win.document;
        observeDocument(doc);
        const current = delivered(doc);
        if (!current) {
          previous = "";
          return;
        }
        if (current.getAnimations().some((a) => a.playState === "running")) {
          previous = "";
          schedule();
          return;
        }
        confirm(win.getComputedStyle(current).getPropertyValue(property));
      }
      function confirm(actual: string) {
        const matches =
          widthPx === undefined
            ? actual === desired
            : actual.endsWith("px") &&
              Math.abs(Number(actual.slice(0, -2)) - widthPx) < 1e-4;
        if (matches) {
          finish("changed");
        } else if (actual && actual === previous) {
          finish("unchanged");
        } else {
          previous = actual;
          schedule();
        }
      }
      frame?.addEventListener("load", inspect);
      signal?.addEventListener("abort", cancel, { once: true });
      inspect();
    });
  };
}
