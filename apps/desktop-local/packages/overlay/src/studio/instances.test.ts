import { describe, expect, it } from "vitest";
import { instanceOrdinal, propLabel, StudioInstances } from "./instances";

describe("Studio instances", () => {
  it("names properties as a designer reads them", () => {
    expect(propLabel("cardTitle")).toBe("Card title");
    expect(propLabel("title")).toBe("Title");
    expect(propLabel("ctaURL")).toBe("Cta url");
  });

  it("selects the whole instance until its component is opened", () => {
    document.body.innerHTML =
      '<main><div data-weblab-component="Card"><h3 id="t">Lumen</h3></div><section><div id="second" data-weblab-component="Card"><h3>Arka</h3></div></section></main>';
    const instances = new StudioInstances();
    const title = document.getElementById("t") as Element;
    const first = title.parentElement as Element;
    expect(instances.retarget(title)).toBe(first);
    expect(instances.isInstance(first)).toBe(true);
    instances.enter(first);
    expect(instances.retarget(title)).toBe(title);
    instances.follow(document.getElementById("second") as Element);
    expect(instances.open()).toBeNull();
    expect(
      instanceOrdinal(document.getElementById("second") as Element, "Card")
    ).toBe(1);
    expect(instances.ref(first)).toMatchObject({ name: "Card", ordinal: 0 });
  });
});
