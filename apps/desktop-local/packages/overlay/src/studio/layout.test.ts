import { describe, expect, it } from "vitest";
import {
  breakpointOfWidth,
  breakpointsOf,
  frameNames,
  hits,
  pathOf,
  placeTag,
  placeToolbar,
  sideBySide,
  sideScale,
  singleFrame,
  swapPaths,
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
  const frame = { height: 760, left: 20, top: 30, width: 900 };
  const size = { height: 40, width: 300 };
  const text = (top: number, left = 100, width = 400) => ({
    box: { height: 20, left, top, width },
    weight: 6,
  });

  it("goes above the selection when that covers nothing", () => {
    const spot = placeToolbar({
      area,
      frame,
      selection: { height: 40, left: 100, top: 300, width: 120 },
      size,
    });
    expect(spot).toEqual({ left: 100, side: "above", top: 252 });
  });

  it("goes below when text sits above", () => {
    const spot = placeToolbar({
      area,
      content: [text(260)],
      frame,
      selection: { height: 40, left: 100, top: 300, width: 120 },
      size,
    });
    expect(spot.side).toBe("below");
  });

  it("docks above the frame when every near spot covers text", () => {
    const spot = placeToolbar({
      area,
      content: [text(260, 0, 1000), text(350, 0, 1000), text(300, 230, 800)],
      frame: { ...frame, top: 80 },
      selection: { height: 40, left: 100, top: 300, width: 120 },
      size,
    });
    expect(spot).toEqual({ left: 616, side: "dock", top: 34 });
  });

  it("docks clear of the frame's name and the cascade line", () => {
    const content = [
      text(260, 0, 1000),
      text(350, 0, 1000),
      text(300, 230, 800),
    ];
    const selection = { height: 40, left: 100, top: 300, width: 120 };
    const fr = { ...frame, top: 160 };
    // The frame's name runs across the label row; the cascade line above it.
    const name = { height: 22, left: 20, top: 136, width: 900 };
    const line = { height: 22, left: 20, top: 66, width: 900 };
    const spot = placeToolbar({
      area,
      avoid: [name, line],
      content,
      frame: fr,
      selection,
      size,
    });
    expect(spot.side).toBe("dock");
    const box = { ...size, left: spot.left, top: spot.top };
    expect(hits(box, name)).toBe(false);
    expect(hits(box, line)).toBe(false);
  });

  it("covers the least text when the frame edge is off screen", () => {
    const spot = placeToolbar({
      area,
      content: [
        { box: { height: 60, left: 0, top: 240, width: 1000 }, weight: 6 },
        { box: { height: 60, left: 0, top: 345, width: 1000 }, weight: 2 },
        text(300, 230, 800),
      ],
      frame: { ...frame, top: 0 },
      selection: { height: 40, left: 100, top: 300, width: 120 },
      size,
    });
    // One step further up (72 px) is free, as in the prototype.
    expect(spot).toEqual({ left: 100, side: "above", top: 188 });
  });

  it("stays inside the canvas horizontally", () => {
    const spot = placeToolbar({
      area,
      frame,
      selection: { height: 40, left: 880, top: 300, width: 30 },
      size,
    });
    expect(spot.left + size.width).toBeLessThanOrEqual(1000);
  });
});

describe("placeTag", () => {
  it("tucks inside a box that fills the frame's top", () => {
    const frame = { height: 760, left: 20, top: 30, width: 900 };
    const body = {
      box: { height: 16, left: 20, top: 760, width: 900 },
      weight: 6,
    };
    expect(
      placeTag({
        content: [body],
        frame,
        selection: { height: 760, left: 20, top: 30, width: 900 },
        size: { height: 20, width: 120 },
        toolbar: "dock",
      })
    ).toBe("inside");
  });

  const frame = { height: 760, left: 20, top: 30, width: 900 };
  const size = { height: 20, width: 120 };
  const selection = { height: 48, left: 100, top: 300, width: 127 };

  it("hides while the toolbar sits next to the selection", () => {
    expect(placeTag({ frame, selection, size, toolbar: "below" })).toBe("hide");
  });

  it("sits above when that covers nothing", () => {
    expect(placeTag({ frame, selection, size, toolbar: null })).toBe("above");
  });

  it("flips below, then hides, when it would cover text", () => {
    const above = {
      box: { height: 16, left: 90, top: 284, width: 300 },
      weight: 6,
    };
    const below = {
      box: { height: 16, left: 90, top: 350, width: 300 },
      weight: 6,
    };
    expect(
      placeTag({ content: [above], frame, selection, size, toolbar: "dock" })
    ).toBe("below");
    expect(
      placeTag({
        content: [above, below],
        frame,
        selection,
        size,
        toolbar: null,
      })
    ).toBe("hide");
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

describe("swapPaths", () => {
  // Desktop large at 50%, Tablet and Phone thumbnails in the column.
  const view = { height: 812, left: 56, top: 56, width: 1064 };
  const before = new Map([
    ["d", { height: 450, left: 84, top: 144, width: 640 }],
    ["t", { height: 282, left: 748, top: 144, width: 184 }],
    ["p", { height: 470, left: 748, top: 470, width: 160 }],
  ]);

  const mid = (path: { steps: [unknown, number][] }, at: number) =>
    path.steps.find(([, o]) => o === at)?.[0] as {
      height: number;
      left: number;
      top: number;
      width: number;
    };

  for (const [clicked, index, after] of [
    [
      "t",
      0,
      new Map([
        ["t", { height: 500, left: 84, top: 144, width: 560 }],
        ["d", { height: 130, left: 668, top: 144, width: 230 }],
        ["p", { height: 470, left: 668, top: 320, width: 160 }],
      ]),
    ],
    [
      "p",
      1,
      new Map([
        ["p", { height: 700, left: 84, top: 144, width: 351 }],
        ["t", { height: 282, left: 459, top: 144, width: 184 }],
        ["d", { height: 130, left: 459, top: 470, width: 230 }],
      ]),
    ],
  ] as const) {
    it(`never crosses pages when ${clicked} becomes large`, () => {
      const paths = swapPaths({
        bp: clicked,
        first: before,
        index,
        last: after,
        parked: ["t", "p"].filter((id) => id !== clicked),
        previous: "d",
        view,
      });
      if (!paths) {
        throw new Error("no paths");
      }
      const incoming = paths.get(clicked);
      const outgoing = paths.get("d");
      if (!(incoming && outgoing)) {
        throw new Error("missing path");
      }
      const parkedId = clicked === "t" ? "p" : "t";
      for (const at of [0.3, 0.68]) {
        const a = mid(incoming, at);
        const b = mid(outgoing, at);
        expect(hits(a, b)).toBe(false);
        const parked = at === 0.3 ? before.get(parkedId) : after.get(parkedId);
        if (parked) {
          expect(hits(a, parked)).toBe(false);
          expect(hits(b, parked)).toBe(false);
        }
      }
      expect(incoming.steps.at(-1)?.[0]).toEqual(after.get(clicked));
    });
  }
});

describe("singleFrame", () => {
  const frames = [
    { height: 2000, id: "d", name: "Desktop", width: 1440 },
    { height: 2400, id: "t", name: "Tablet", width: 991 },
    { height: 2600, id: "l", name: "Phone landscape", width: 767 },
    { height: 3000, id: "p", name: "Phone", width: 479 },
  ];

  it("shows only the active frame, at 50% or more on a 1280 window", () => {
    // 1280 window, Navigator folded: rail 56, inspector 320, gutter 8.
    const layout = singleFrame({
      activeId: "d",
      frames,
      safe: { height: 700, width: 1280 - 56 - 8 - 320 - 8 },
    });
    expect(layout?.scale).toBeGreaterThanOrEqual(0.5);
    expect(layout?.placements.get("d")?.hidden).toBeFalsy();
    for (const id of ["t", "l", "p"]) {
      expect(layout?.placements.get(id)?.hidden).toBe(true);
    }
  });

  it("caps each breakpoint and centres the frame", () => {
    const layout = singleFrame({
      activeId: "p",
      frames,
      safe: { height: 900, width: 1200 },
    });
    expect(layout?.scale).toBe(0.9);
    const left = layout?.offset.x ?? 0;
    expect(left + 479 * 0.9 + left).toBeCloseTo(1200);
  });
});

describe("frameNames", () => {
  it("names a Webflow-style site's four breakpoints", () => {
    expect(frameNames([1440, 991, 767, 479])).toEqual([
      "Desktop",
      "Tablet",
      "Phone landscape",
      "Phone",
    ]);
  });

  it("adds the width only when two frames share a name", () => {
    expect(frameNames([1920, 1440, 390])).toEqual([
      "Desktop 1920",
      "Desktop 1440",
      "Phone",
    ]);
  });
});
