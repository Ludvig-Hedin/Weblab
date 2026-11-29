/**
 * Weblab Studio's frame, the geometry half: pure functions with no DOM, so
 * the arithmetic the approved design depends on is tested without a browser.
 *
 * - `breakpointsOf` names the canvas frames Desktop, Tablet and Phone.
 * - `sideBySide` arranges them: the one you work in large, the rest as a
 *   column of live thumbnails beside it.
 * - `placeToolbar` finds a spot for the floating selection toolbar that does
 *   not cover the selection or its siblings.
 */

export interface Box {
  height: number;
  left: number;
  top: number;
  width: number;
}

export type BreakpointId = "desktop" | "tablet" | "phone";

export interface BreakpointDef {
  id: BreakpointId;
  label: string;
  /** Lowest frame width (px) that counts as this breakpoint. */
  min: number;
}

/** Widest first: a frame belongs to the first entry it is wide enough for. */
export const BREAKPOINTS: readonly BreakpointDef[] = [
  { id: "desktop", label: "Desktop", min: 1024 },
  { id: "tablet", label: "Tablet", min: 600 },
  { id: "phone", label: "Phone", min: 0 },
];

export interface FrameLike {
  /** Drawn height in world px (the whole page, never less than one screen). */
  height: number;
  id: string;
  name: string;
  width: number;
}

export function breakpointOfWidth(width: number): BreakpointId {
  for (const bp of BREAKPOINTS) {
    if (width >= bp.min) {
      return bp.id;
    }
  }
  return "phone";
}

/**
 * Names for a site's breakpoint frames, as Webflow and the approved design
 * name them: Desktop, Tablet, Phone landscape, Phone. Two frames that would
 * share a name both get their width added, so no name is ever ambiguous.
 */
export function frameNames(widths: readonly number[]): string[] {
  const word = (w: number): string => {
    if (w >= 1024) {
      return "Desktop";
    }
    if (w >= 768) {
      return "Tablet";
    }
    if (w >= 568) {
      return "Phone landscape";
    }
    return "Phone";
  };
  const words = widths.map(word);
  return words.map((w, i) =>
    words.filter((x) => x === w).length > 1 ? `${w} ${widths[i]}` : w
  );
}

export interface BreakpointSlot extends BreakpointDef {
  /** The frame that stands for this breakpoint, or null when there is none. */
  frame: FrameLike | null;
}

/**
 * One slot per breakpoint, each holding the first frame (in canvas order)
 * whose width falls in it. A breakpoint with no frame keeps its slot so the
 * switcher can show it as unavailable instead of silently losing a button.
 */
export function breakpointsOf(frames: readonly FrameLike[]): BreakpointSlot[] {
  return BREAKPOINTS.map((bp) => ({
    ...bp,
    frame: frames.find((f) => breakpointOfWidth(f.width) === bp.id) ?? null,
  }));
}

export interface SideBySideInput {
  activeId: string;
  frames: readonly FrameLike[];
  /** Screen px between the large frame and the thumbnail column. */
  gap?: number;
  /** Room left for frame labels above each frame, in screen px. */
  labelRoom?: number;
  /**
   * Thumbnail order, top first. A swap puts the old large frame into the
   * slot the clicked thumbnail left, so the column does not reshuffle.
   * Frames missing from it follow in canvas order.
   */
  order?: readonly string[];
  /** Screen px of padding inside the safe area, each side. */
  pad?: number;
  /** The canvas area no panel covers, screen px. */
  safe: { height: number; width: number };
  /** Screen px reserved above the frames (the "changes flow" line). */
  top?: number;
}

export interface Placement {
  hidden?: boolean;
  scale: number;
  x: number;
  y: number;
}

export interface SideBySideLayout {
  /** Screen offset of world (0, 0) from the safe area's top-left corner. */
  offset: { x: number; y: number };
  placements: Map<string, Placement>;
  /** The canvas zoom that draws the large frame at its chosen size. */
  scale: number;
  /** On-screen width of the thumbnail column. */
  thumbWidth: number;
}

const DEFAULTS = { gap: 24, labelRoom: 40, pad: 28, top: 48 };

/** The thumbnail column's narrowest width for a canvas this wide. */
export function minThumbWidth(canvasWidth: number): number {
  return Math.min(200, Math.max(120, Math.floor(canvasWidth * 0.28)));
}

/** The large frame's highest zoom in side by side, per breakpoint (approved). */
export const SIDE_MAX_ZOOM: Record<BreakpointId, number> = {
  desktop: 0.7,
  phone: 0.9,
  tablet: 0.84,
};

/**
 * The large frame's zoom in side by side, from the approved prototype: as
 * large as the canvas allows once the narrowest thumbnail column and its gap
 * are reserved, capped per breakpoint so a phone never fills the canvas.
 */
export function fitScale(canvasWidth: number, frameWidth: number): number {
  const { gap } = DEFAULTS;
  return Math.min(
    SIDE_MAX_ZOOM[breakpointOfWidth(frameWidth)],
    (canvasWidth - gap - minThumbWidth(canvasWidth)) / frameWidth
  );
}

/** The approved floor: the large frame never drops below 50%. */
export const SIDE_MIN_ZOOM = 0.5;

/** `fitScale`, held at the 50% floor; the thumbnails narrow to make room. */
export function sideScale(canvasWidth: number, frameWidth: number): number {
  return Math.max(
    Math.min(SIDE_MIN_ZOOM, SIDE_MAX_ZOOM[breakpointOfWidth(frameWidth)]),
    fitScale(canvasWidth, frameWidth)
  );
}

/**
 * The approved side-by-side arrangement.
 *
 * The large frame sits at world (0, 0) and sets the zoom (`sideScale`). The
 * thumbnail column takes what is left, between the narrowest column and
 * 260 px; phone thumbnails stop at 160 px. Thumbnails stack top to bottom in
 * canvas order with room for their labels, each at its own scale on top of
 * the canvas zoom.
 */
export function sideBySide(input: SideBySideInput): SideBySideLayout | null {
  const gap = input.gap ?? DEFAULTS.gap;
  const labelRoom = input.labelRoom ?? DEFAULTS.labelRoom;
  const pad = input.pad ?? DEFAULTS.pad;
  const top = input.top ?? DEFAULTS.top;
  const active = input.frames.find((f) => f.id === input.activeId);
  if (!active || active.width <= 0) {
    return null;
  }
  const cw = input.safe.width - pad * 2;
  const scale = sideScale(cw, active.width);
  const column = Math.floor(
    Math.max(120, Math.min(260, cw - active.width * scale - gap))
  );
  const placements = new Map<string, Placement>();
  placements.set(active.id, { scale: 1, x: 0, y: 0 });
  const columnX = active.width + gap / scale;
  let y = 0;
  const rank = (id: string): number => {
    const i = input.order?.indexOf(id) ?? -1;
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  const thumbs = input.frames
    .filter((f) => f.id !== active.id)
    .map((frame, i) => ({ frame, i }))
    .sort((a, b) => rank(a.frame.id) - rank(b.frame.id) || a.i - b.i)
    .map(({ frame }) => frame);
  for (const frame of thumbs) {
    const onScreen =
      breakpointOfWidth(frame.width) === "phone"
        ? Math.min(column, 160)
        : column;
    const thumbScale = Math.min(1, onScreen / (frame.width * scale));
    placements.set(frame.id, { scale: thumbScale, x: columnX, y });
    y += frame.height * thumbScale + labelRoom / scale;
  }
  return {
    offset: { x: pad, y: top + labelRoom },
    placements,
    scale,
    thumbWidth: column,
  };
}

/**
 * Studio outside Side by side, as the prototype draws it: only the frame you
 * work in, centred, as large as the canvas allows up to the breakpoint's cap
 * (desktop 70%, tablet 84%, phone 90%). The other frames stay live but are
 * not drawn.
 */
export function singleFrame(input: {
  activeId: string;
  frames: readonly FrameLike[];
  /** Room for the frame's name above it, screen px. */
  labelRoom?: number;
  safe: { height: number; width: number };
}): SideBySideLayout | null {
  const active = input.frames.find((f) => f.id === input.activeId);
  if (!active || active.width <= 0) {
    return null;
  }
  const { pad } = DEFAULTS;
  const labelRoom = input.labelRoom ?? 48;
  const cw = input.safe.width - pad * 2;
  const scale = Math.max(
    0.05,
    Math.min(SIDE_MAX_ZOOM[breakpointOfWidth(active.width)], cw / active.width)
  );
  const placements = new Map<string, Placement>();
  for (const f of input.frames) {
    placements.set(
      f.id,
      f.id === active.id
        ? { scale: 1, x: 0, y: 0 }
        : { hidden: true, scale: 1, x: 0, y: 0 }
    );
  }
  return {
    offset: {
      x: Math.max(pad, (input.safe.width - active.width * scale) / 2),
      y: labelRoom,
    },
    placements,
    scale,
    thumbWidth: 0,
  };
}

/** The approved swap length, ms. */
export const SWAP_MS = 220;

export interface SwapPath {
  end: Box;
  /** Screen rects with their keyframe offsets, ending at `end`. */
  steps: [Box, number][];
}

function union(rects: (Box | undefined)[]): Box | null {
  const list = rects.filter((r): r is Box => Boolean(r));
  if (!list.length) {
    return null;
  }
  const top = Math.min(...list.map((r) => r.top));
  const left = Math.min(...list.map((r) => r.left));
  const bottom = Math.max(...list.map((r) => r.top + r.height));
  const right = Math.max(...list.map((r) => r.left + r.width));
  return { height: bottom - top, left, top, width: right - left };
}

const sized = (
  left: number,
  top: number,
  width: number,
  height: number
): Box => ({
  height,
  left,
  top,
  width,
});

/**
 * The approved shared-element swap, ported from the prototype's
 * `switchCompareFrame`. The incoming and outgoing pages pass in separate
 * lanes on the same side of the parked thumbnail: each reaches its lane by
 * 30%, crosses by 68%, and settles by the end, so they never slide across
 * each other or the parked thumbnail. When both fit at thumbnail size, the
 * incoming page crosses at that size and grows only once it has arrived.
 * Parked thumbnails wait, move between 30% and 68%, then hold.
 */
export function swapPaths(opts: {
  bp: string;
  first: ReadonlyMap<string, Box>;
  /** The clicked thumbnail's slot, top first. */
  index: number;
  last: ReadonlyMap<string, Box>;
  parked: readonly string[];
  previous: string;
  view: Box;
}): Map<string, SwapPath> | null {
  const { bp, first, last, previous, view } = opts;
  const start = first.get(bp);
  const end = last.get(bp);
  const oldStart = first.get(previous);
  const oldEnd = last.get(previous);
  if (!(start && end && oldStart && oldEnd)) {
    return null;
  }
  const gap = 12;
  const viewBottom = view.top + view.height;
  const pf = union(opts.parked.map((id) => first.get(id)));
  const pl = union(opts.parked.map((id) => last.get(id)));
  const above = opts.index === 0;
  const upper = view.top + 48;
  const laneTop =
    above || !(pf && pl)
      ? upper
      : Math.max(pf.top + pf.height, pl.top + pl.height) + gap;
  const laneBottom =
    above && pf && pl
      ? Math.min(pf.top, pl.top) - gap
      : Math.max(
          viewBottom - gap,
          start.top + start.height,
          oldEnd.top + oldEnd.height
        );
  const laneHeight = Math.max(1, (laneBottom - laneTop - gap) / 2);
  const paths = new Map<string, SwapPath>();
  for (const id of opts.parked) {
    const a = first.get(id);
    const b = last.get(id);
    if (a && b) {
      paths.set(id, {
        end: b,
        steps: [
          [a, 0],
          [a, 0.3],
          [b, 0.68],
          [b, 1],
        ],
      });
    }
  }
  const parkedLeft =
    pf && pl ? Math.min(pf.left, pl.left) : view.left + view.width;
  const turnLeft = end.left + start.width + gap;
  const oldScale = Math.min(
    1,
    oldStart.width / oldEnd.width,
    oldStart.height / oldEnd.height,
    (parkedLeft - gap - turnLeft) / oldEnd.width
  );
  const oldW = oldEnd.width * oldScale;
  const oldH = oldEnd.height * oldScale;
  const incomingY = above ? upper : Math.max(upper + oldH + gap, laneTop);
  const outgoingY = above ? incomingY + start.height + gap : upper;
  const fits =
    oldScale >= 0.65 &&
    end.width >= start.width &&
    end.height >= start.height &&
    incomingY + start.height <= (above ? laneBottom : viewBottom - gap) &&
    outgoingY + oldH <= viewBottom - gap;
  if (fits) {
    const arriving = (left: number): Box =>
      sized(left, incomingY, start.width, start.height);
    const leaving = (left: number, top: number): Box =>
      sized(left, top, oldW, oldH);
    paths.set(bp, {
      end,
      steps: [
        [start, 0],
        [arriving(start.left), 0.3],
        [arriving(end.left), 0.68],
        [arriving(end.left), 0.82],
        [end, 1],
      ],
    });
    paths.set(previous, {
      end: oldEnd,
      steps: [
        [oldStart, 0],
        [leaving(oldStart.left, outgoingY), 0.3],
        [leaving(turnLeft, outgoingY), 0.68],
        [leaving(turnLeft, oldEnd.top), 0.82],
        [oldEnd, 1],
      ],
    });
    return paths;
  }
  const pass = (a: Box, b: Box, y: number): SwapPath => {
    const k = Math.min(
      laneHeight / b.height,
      a.height / b.height,
      a.width / b.width,
      1
    );
    const w = b.width * k;
    const h = b.height * k;
    return {
      end: b,
      steps: [
        [a, 0],
        [sized(a.left, y, w, h), 0.3],
        [sized(b.left, y, w, h), 0.68],
        [b, 1],
      ],
    };
  };
  paths.set(bp, pass(start, end, laneTop));
  paths.set(previous, pass(oldStart, oldEnd, laneTop + laneHeight + gap));
  return paths;
}

export type ToolbarSide =
  | "above"
  | "below"
  | "right"
  | "outR"
  | "outL"
  | "dock";

export interface ToolbarSpot {
  left: number;
  side: ToolbarSide;
  top: number;
}

/** Something on the page the toolbar should leave readable, and how much. */
export interface Content {
  box: Box;
  /** 6 for letters and buttons, 2 for pictures (the prototype's weights). */
  weight: number;
}

function overlaps(a: Box, b: Box): number {
  const w =
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h =
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The prototype's hit test: overlap by more than a 2 px margin. */
export function hits(a: Box, b: Box, margin = 2): boolean {
  return (
    a.left < b.left + b.width - margin &&
    a.left + a.width > b.left + margin &&
    a.top < b.top + b.height - margin &&
    a.top + a.height > b.top + margin
  );
}

/**
 * Where the floating selection toolbar goes, ported from the approved
 * prototype's `placeOverlays`.
 *
 * Near spots are tried in order: above and below the selection (aligned to
 * its left edge, its right edge, then the frame's right edge), beside it on
 * the right, and just outside the frame on either side. The first spot that
 * covers no letters, buttons or pictures, nor the selection, wins. When none
 * is free the toolbar docks above the frame's top edge, where it covers
 * nothing of the page. When that edge is off screen too, the spot covering
 * the least content (weighted) wins.
 */
export function placeToolbar(opts: {
  area: Box;
  /** Editor chrome the toolbar must never cover (frame names, the cascade
   * line). */
  avoid?: readonly Box[];
  content?: readonly Content[];
  /** The frame the selection is in, screen px. */
  frame: Box;
  /** Gap between selection and toolbar, px. */
  gap?: number;
  selection: Box;
  size: { height: number; width: number };
}): ToolbarSpot {
  const gap = opts.gap ?? 8;
  const { area, frame: fr, selection: r, size } = opts;
  const content = opts.content ?? [];
  const tw = size.width;
  const th = size.height;
  const top0 = Math.max(fr.top, area.top + 4);
  const bot0 = area.top + area.height - 8;
  const cost = (c: ToolbarSpot): number => {
    const box = { height: th, left: c.left, top: c.top, width: tw };
    return content.reduce((sum, b) => sum + overlaps(box, b.box) * b.weight, 0);
  };
  const okY = (y: number): boolean => y >= top0 && y + th <= bot0;
  const at = (c: ToolbarSpot): Box => ({
    height: th,
    left: c.left,
    top: c.top,
    width: tw,
  });
  const onSelection = (c: ToolbarSpot): boolean => hits(at(c), r);
  const onChrome = (c: ToolbarSpot): boolean =>
    (opts.avoid ?? []).some((b) => hits(at(c), b));
  const minX = area.left + 4;
  const maxX = area.left + area.width - 4;
  const xl = Math.max(
    minX,
    Math.min(Math.max(r.left, fr.left), fr.left + fr.width - tw)
  );
  const xr = Math.max(
    minX,
    Math.min(r.left + r.width - tw, fr.left + fr.width - tw)
  );
  const xf = Math.max(minX, fr.left + fr.width - tw - 4);
  const ry = Math.max(
    top0,
    Math.min(bot0 - th, Math.round(r.top + r.height / 2 - th / 2))
  );
  const above = r.top - th - gap;
  const below = r.top + r.height + gap;
  const near: ToolbarSpot[] = [
    { left: xl, side: "above", top: above },
    { left: xl, side: "below", top: below },
    { left: xr, side: "above", top: above },
    { left: xr, side: "below", top: below },
    { left: xf, side: "above", top: above },
    { left: xf, side: "below", top: below },
    { left: r.left + r.width + gap, side: "right", top: ry },
    { left: fr.left + fr.width + gap, side: "outR", top: ry },
    { left: fr.left - tw - gap, side: "outL", top: ry },
  ].filter((c): c is ToolbarSpot => {
    const out = c.side === "outR" || c.side === "outL";
    if (c.left < minX || c.left + tw > maxX) {
      return false;
    }
    if (
      !out &&
      (c.left + tw > fr.left + fr.width + 1 || c.left < fr.left - 1)
    ) {
      return false;
    }
    if (c.side === "outR" && c.left - (r.left + r.width) > 40) {
      return false;
    }
    if (c.side === "outL" && r.left - (c.left + tw) > 40) {
      return false;
    }
    if (
      (c.side === "above" || c.side === "below") &&
      !(c.left <= r.left + r.width + 40 && c.left + tw >= r.left - 40)
    ) {
      return false;
    }
    return true;
  });
  const free = near.find(
    (c) => okY(c.top) && cost(c) < 1 && !onSelection(c) && !onChrome(c)
  );
  if (free) {
    return free;
  }
  // Docked at the frame's top edge: beside the frame's name if there is
  // room, otherwise above it. Never on the name or the cascade line.
  const labelRow = 24;
  const docks: ToolbarSpot[] = [
    { left: xf, side: "dock", top: fr.top - th - 6 },
    { left: xl, side: "dock", top: fr.top - th - 6 },
    { left: xf, side: "dock", top: fr.top - labelRow - th - 6 },
    { left: xl, side: "dock", top: fr.top - labelRow - th - 6 },
  ];
  const dock = docks.find(
    (c) =>
      c.top >= area.top + 4 &&
      c.left >= minX &&
      c.left + tw <= maxX &&
      !onChrome(c) &&
      cost(c) < 1
  );
  if (dock) {
    return dock;
  }
  const cy = (v: number): number =>
    Math.min(bot0 - th, Math.max(area.top + 4, v));
  const extra: ToolbarSpot[] = [
    { left: xl, side: "above", top: cy(above) },
    { left: xl, side: "below", top: cy(below) },
    { left: xl, side: "above", top: cy(r.top - th - 72) },
    { left: xl, side: "below", top: cy(r.top + r.height + 72) },
  ];
  const weight = (c: ToolbarSpot): number =>
    cost(c) + (onSelection(c) ? 10_000 : 0) + (onChrome(c) ? 10_000 : 0);
  return [...near.filter((c) => okY(c.top)), ...extra].sort(
    (a, b) => weight(a) - weight(b)
  )[0];
}

export type TagPlace = "above" | "below" | "inside" | "hide";

/**
 * Where the selection's name tag goes. The prototype hides it while the
 * toolbar sits next to the selection (the toolbar already names it) and
 * keeps it outside the selection otherwise: above when that covers
 * nothing, else below, else hidden (inside the corner for a box that fills
 * the frame's top).
 */
export function placeTag(opts: {
  content?: readonly Content[];
  frame: Box;
  selection: Box;
  size: { height: number; width: number };
  toolbar: ToolbarSide | null;
}): TagPlace {
  const { frame: fr, selection: r, size } = opts;
  if (
    opts.toolbar &&
    opts.toolbar !== "dock" &&
    opts.toolbar !== "outR" &&
    opts.toolbar !== "outL"
  ) {
    return "hide";
  }
  const content = opts.content ?? [];
  const free = (b: Box): boolean => !content.some((c) => hits(b, c.box));
  const aboveBox = {
    height: size.height,
    left: r.left,
    top: r.top - size.height,
    width: size.width,
  };
  if (aboveBox.top >= fr.top && free(aboveBox)) {
    return "above";
  }
  const belowBox = { ...aboveBox, top: r.top + r.height };
  if (belowBox.top + size.height <= fr.top + fr.height && free(belowBox)) {
    return "below";
  }
  // No outside spot is free. The prototype hides the tag then (the toolbar
  // names the element); only a box that fills the frame's top keeps it,
  // tucked inside its corner, as the prototype does for Body.
  return r.top <= fr.top + 2 ? "inside" : "hide";
}

/** The ancestors of a node, outermost first, for the selection path. */
export function pathOf<T extends { parentElement: T | null }>(
  node: T,
  stopAt: (n: T) => boolean
): T[] {
  const out: T[] = [];
  let cur: T | null = node;
  while (cur) {
    out.unshift(cur);
    if (stopAt(cur)) {
      break;
    }
    cur = cur.parentElement;
  }
  return out;
}
