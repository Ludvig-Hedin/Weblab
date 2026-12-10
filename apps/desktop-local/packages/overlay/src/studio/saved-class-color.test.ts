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
    const check = savedClassColor(title, "hero", change);
    expect(check).toBeTypeOf("function");
    sheet.textContent = ".hero { color: #c2410c; } h1.hero { color: black; }";
    expect(await check?.()).toBe("unchanged");
  });

  it("recognises the requested colour when it wins", async () => {
    const { title, sheet, change } = fixture();
    const check = savedClassColor(title, "hero", change);
    sheet.textContent = ".hero { color: #c2410c; }";
    expect(await check?.()).toBe("changed");
  });

  it("refuses existing rules and ambiguous selections", () => {
    const { title, sheet, change } = fixture();
    sheet.textContent = ".hero { color: #c2410c; }";
    expect(savedClassColor(title, "hero", change)).toBeUndefined();
    sheet.textContent = "";
    document.body.append(title.cloneNode());
    expect(savedClassColor(title, "hero", change)).toBeUndefined();
  });
});
