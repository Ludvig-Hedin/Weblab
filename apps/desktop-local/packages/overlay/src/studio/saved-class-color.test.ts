import { afterEach, describe, expect, it, vi } from "vitest";
import { savedClassColor } from "./saved-class-color";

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
    const check = savedClassColor(title, change);
    expect(check).toBeTypeOf("function");
    sheet.textContent = ".hero { color: #c2410c; } h1.hero { color: black; }";
    expect(await check?.()).toBe("unchanged");
  });

  it("recognises the requested colour when it wins", async () => {
    const { title, sheet, change } = fixture();
    const check = savedClassColor(title, change);
    sheet.textContent = ".hero { color: #c2410c; }";
    expect(await check?.()).toBe("changed");
  });

  it("checks a late stylesheet load and stops listening after Undo", async () => {
    vi.useFakeTimers();
    const { title, sheet, change } = fixture();
    const observe = savedClassColor(title, change);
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
    expect(savedClassColor(title, change)).toBeUndefined();
    sheet.textContent = "";
    document.body.append(title.cloneNode());
    expect(savedClassColor(title, change)).toBeUndefined();
  });
});
