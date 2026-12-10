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

function confirmedTarget(
  doc: Document,
  target: string,
  selectors: ReadonlySet<string>,
  desired: string
) {
  const matches = doc.querySelectorAll<HTMLElement>(target);
  const [current] = matches;
  return matches.length === 1 &&
    current &&
    !current.style.color &&
    hasColor(doc, selectors, desired)
    ? current
    : undefined;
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
  const frame = view.frameElement as HTMLIFrameElement | null;
  return (_predicted?: boolean, signal?: AbortSignal) =>
    new Promise<"changed" | "unchanged" | undefined>((resolve) => {
      let observed: Document | undefined;
      let previous = "";
      let timer: ReturnType<typeof setTimeout>;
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
        clearTimeout(timer);
        timer = setTimeout(inspect, 100);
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
        if (doc.head) {
          observer.observe(doc.head, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
          });
        }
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
        const current = confirmedTarget(doc, target, selectors, desired);
        if (!current) {
          previous = "";
          return;
        }
        if (current.getAnimations().some((a) => a.playState === "running")) {
          previous = "";
          schedule();
          return;
        }
        confirm(win.getComputedStyle(current).color);
      }
      function confirm(actual: string) {
        if (actual === desired) {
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
}
