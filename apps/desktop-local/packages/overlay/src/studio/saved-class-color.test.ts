import { afterEach, describe, expect, it, vi } from "vitest";
import { savedStyleCheck } from "./saved-class-color";

afterEach(() => {
  document.body.replaceChildren();
  for (const node of document.head.querySelectorAll("style[data-test]")) {
    node.remove();
  }
  vi.useRealTimers();
});

function fixture() {
  const title = document.createElement("h1");
  title.className = "hero";
  document.body.append(title);
  Object.defineProperty(title, "getAnimations", { value: () => [] });
  const sheet = document.createElement("style");
  sheet.dataset.test = "";
  document.head.append(sheet);
  const change = { from: "black", property: "color", to: "#c2410c" };
  return { change, sheet, title };
}

describe("saved class colour evidence", () => {
  it("reports a competing colour only after the actual class declaration arrives", async () => {
    const { title, sheet, change } = fixture();
    const check = savedStyleCheck(title, change);
    expect(check).toBeTypeOf("function");
    sheet.textContent = ".hero { color: #c2410c; } h1.hero { color: black; }";
    expect(await check?.()).toBe("unchanged");
  });

  it("checks a JSX-only colour after the saved utility arrives", async () => {
    const { title, sheet, change } = fixture();
    const check = savedStyleCheck(title, change, true);
    const token = "[color:#c2410c]";
    title.classList.add(token);
    sheet.textContent = `.${CSS.escape(token)} { color: #c2410c; } h1.hero { color: black; }`;
    expect(await check?.(false, AbortSignal.timeout(600), [token])).toBe(
      "unchanged"
    );
  });

  it.each([
    ["42px", "42px", "changed"],
    ["42.1px", "42.0938px", "changed"],
    ["42.1px", "42.1094px", "unchanged"],
    ["2.105rem", "42.0938px", "changed"],
    ["2.105rem", "42.1094px", "unchanged"],
    ["4.21em", "42.0938px", "changed"],
    ["4.21em", "42.1094px", "unchanged"],
    ["42.1px", "42.125px", "unchanged"],
    ["42px", "90px", "unchanged"],
  ])(
    "checks the requested width when an important rule defeated the preview (%s)",
    async (requested, actual, expected) => {
      const { title, sheet } = fixture();
      title.style.width = requested;
      const computed = vi.spyOn(window, "getComputedStyle");
      try {
        const result = document.createElement("span").style;
        result.width = "68px";
        result.fontSize = "10px";
        const root = document.createElement("span").style;
        root.fontSize = "20px";
        computed.mockImplementation((el) =>
          el === document.documentElement ? root : result
        );
        const check = savedStyleCheck(
          title,
          { property: "width", from: "68px", to: requested },
          true
        );
        title.style.removeProperty("width");
        const token = `md:[width:${requested}]!`;
        title.classList.add(token);
        sheet.textContent = `.${CSS.escape(token)} { width:${requested} !important; }`;
        result.width = actual;
        expect(await check?.(false, AbortSignal.timeout(1000), [token])).toBe(
          expected
        );
      } finally {
        computed.mockRestore();
      }
    }
  );

  it("recognises the requested colour when it wins", async () => {
    const { title, sheet, change } = fixture();
    const check = savedStyleCheck(title, change);
    sheet.textContent = ".hero { color: #c2410c; }";
    expect(await check?.()).toBe("changed");
  });

  it("checks a late stylesheet load and stops listening after Undo", async () => {
    vi.useFakeTimers();
    const { title, sheet, change } = fixture();
    const observe = savedStyleCheck(title, change);
    if (!observe) {
      throw new Error("missing colour check");
    }
    const lifecycle = new AbortController();
    const cancelled = observe(false, lifecycle.signal);
    lifecycle.abort();
    expect(await cancelled).toBeUndefined();
    const result = observe();
    await vi.advanceTimersByTimeAsync(15_000);
    sheet.textContent = ".hero { color: #c2410c; } h1.hero { color: black; }";
    sheet.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toBe("unchanged");
  });

  it("refuses existing rules and ambiguous selections", () => {
    const { title, sheet, change } = fixture();
    sheet.textContent = ".hero { color: #c2410c; }";
    expect(savedStyleCheck(title, change)).toBeUndefined();
    sheet.textContent = "";
    document.body.append(title.cloneNode());
    expect(savedStyleCheck(title, change)).toBeUndefined();
  });
});
