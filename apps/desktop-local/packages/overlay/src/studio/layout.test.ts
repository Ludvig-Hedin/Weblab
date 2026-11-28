import { describe, expect, it } from "vitest";
import {
  breakpointOfWidth,
  breakpointsOf,
  pathOf,
  placeToolbar,
  sideBySide,
  sideScale,
} from "./layout";

const desktop = { height: 2000, id: "d", name: "Desktop", width: 1280 };
const tablet = { height: 2400, id: "t", name: "Tablet", width: 768 };
const phone = { height: 3000, id: "p", name: "Phone", width: 390 };

describe("breakpointsOf", () => {
  it("buckets frames by width", () => {
    expect(breakpointOfWidth(1440)).toBe("desktop");
    expect(breakpointOfWidth(1024)).toBe("desktop");
    expect(breakpointOfWidth(820)).toBe("tablet");
    expect(breakpointOfWidth(402)).toBe("phone");
  });

  it("keeps a slot for a breakpoint with no frame", () => {
    const slots = breakpointsOf([desktop, phone]);
    expect(slots.map((s) => [s.id, s.frame?.id ?? null])).toEqual([
      ["desktop", "d"],
      ["tablet", null],
      ["phone", "p"],
    ]);
  });

  it("takes the first frame in canvas order for a breakpoint", () => {
    const second = { ...phone, id: "p2" };
    expect(breakpointsOf([second, phone])[2].frame?.id).toBe("p2");
  });
});

describe("sideBySide", () => {
  it("draws the large frame at 50% or more on a 1280 window with the Navigator folded", () => {
    // 1280 window: rail 56 + inspector 320, a gutter each side.
    expect(sideScale(1280 - 56 - 320 - 8 - 56, 1280)).toBeGreaterThanOrEqual(
      0.48
    );
    const layout = sideBySide({
      activeId: "d",
      frames: [desktop, tablet, phone],
      safe: { height: 800, width: 1440 - 56 - 320 - 8 },
    });
    expect(layout?.scale).toBeGreaterThanOrEqual(0.5);
    expect(layout?.placements.get("d")).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it("keeps 50% on a 1280 window and narrows the thumbnails to fit", () => {
    const width = 1280 - 56 - 320 - 8;
    const layout = sideBySide({
      activeId: "d",
      frames: [desktop, tablet, phone],
      safe: { height: 800, width },
    });
    if (!layout) {
      throw new Error("no layout");
    }
    expect(layout.scale).toBe(0.5);
    const t = layout.placements.get("t");
    const right =
      ((t?.x ?? 0) + tablet.width * (t?.scale ?? 0)) * layout.scale +
      layout.offset.x;
    expect(right).toBeLessThanOrEqual(width);
  });

  it("caps the large frame's zoom per breakpoint", () => {
    const layout = sideBySide({
      activeId: "p",
      frames: [desktop, tablet, phone],
      safe: { height: 900, width: 2400 },
    });
    expect(layout?.scale).toBe(0.9);
  });

  it("sizes thumbnails to the column, phones narrower, stacked in order", () => {
    const layout = sideBySide({
      activeId: "d",
      frames: [desktop, tablet, phone],
      safe: { height: 800, width: 1100 },
    });
    if (!layout) {
      throw new Error("no layout");
    }
    const t = layout.placements.get("t");
    const p = layout.placements.get("p");
    if (!(t && p)) {
      throw new Error("no thumbs");
    }
    expect(tablet.width * t.scale * layout.scale).toBeCloseTo(
      layout.thumbWidth
    );
    expect(phone.width * p.scale * layout.scale).toBeCloseTo(
      Math.min(layout.thumbWidth, 160)
    );
    expect(p.y).toBeGreaterThan(t.y + tablet.height * t.scale);
    expect(t.x).toBeGreaterThan(desktop.width);
    const right =
      (t.x + tablet.width * t.scale) * layout.scale + layout.offset.x;
    expect(right).toBeLessThanOrEqual(1100);
  });

  it("swapping the active frame swaps who is large", () => {
    const a = sideBySide({
      activeId: "t",
      frames: [desktop, tablet, phone],
      safe: { height: 800, width: 1100 },
    });
    expect(a?.placements.get("t")?.scale).toBe(1);
    expect(a?.placements.get("d")?.scale).toBeLessThan(1);
  });

  it("returns null without the active frame", () => {
    expect(
      sideBySide({
        activeId: "x",
        frames: [desktop],
        safe: { height: 1, width: 1 },
      })
    ).toBeNull();
  });
});

describe("placeToolbar", () => {
  const area = { height: 800, left: 0, top: 0, width: 1000 };
  const size = { height: 40, width: 300 };

  it("goes above the selection, left edges aligned", () => {
    const spot = placeToolbar({
      area,
      selection: { height: 40, left: 100, top: 300, width: 120 },
      size,
    });
    expect(spot).toEqual({ left: 100, side: "above", top: 230 });
  });

  it("flips below when there is no room above", () => {
    const spot = placeToolbar({
      area,
      selection: { height: 40, left: 100, top: 10, width: 120 },
      size,
    });
    expect(spot.side).toBe("below");
  });

  it("avoids covering a sibling above", () => {
    const spot = placeToolbar({
      area,
      avoid: [{ height: 60, left: 100, top: 210, width: 400 }],
      selection: { height: 40, left: 100, top: 300, width: 120 },
      size,
    });
    expect(spot.side).toBe("below");
  });

  it("goes beside a selection that fills the height", () => {
    const spot = placeToolbar({
      area,
      selection: { height: 790, left: 100, top: 5, width: 300 },
      size,
    });
    expect(spot.side).toBe("right");
  });

  it("slides back inside the canvas horizontally", () => {
    const spot = placeToolbar({
      area,
      selection: { height: 40, left: 900, top: 300, width: 80 },
      size,
    });
    expect(spot.left + size.width).toBeLessThanOrEqual(1000);
  });
});

describe("pathOf", () => {
  it("lists ancestors outermost first, stopping at the root", () => {
    const body = { name: "body", parentElement: null };
    const main = { name: "main", parentElement: body };
    const a = { name: "a", parentElement: main };
    expect(pathOf<any>(a, (n) => n.name === "body").map((n) => n.name)).toEqual(
      ["body", "main", "a"]
    );
  });
});
