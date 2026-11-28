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
  /** Screen px of padding inside the safe area, each side. */
  pad?: number;
  /** The canvas area no panel covers, screen px. */
  safe: { height: number; width: number };
  /** Screen px reserved above the frames (the "changes flow" line). */
  top?: number;
}

export interface Placement {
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
  for (const frame of input.frames) {
    if (frame.id === active.id) {
      continue;
    }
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

export type ToolbarSide = "above" | "below" | "right" | "left";

export interface ToolbarSpot {
  left: number;
  side: ToolbarSide;
  top: number;
}

function overlaps(a: Box, b: Box): number {
  const w =
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h =
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function inside(box: Box, area: Box): boolean {
  return (
    box.left >= area.left &&
    box.top >= area.top &&
    box.left + box.width <= area.left + area.width &&
    box.top + box.height <= area.top + area.height
  );
}

/**
 * Where the floating selection toolbar goes.
 *
 * Tried in order: above the selection (left edges aligned, as approved),
 * below it, then beside it on the right and the left. The first spot that is
 * inside the visible canvas and covers neither the selection nor a sibling
 * wins. When none is clean, the spot with the least covered area wins, and a
 * spot is always slid back inside the canvas horizontally.
 */
export function placeToolbar(opts: {
  area: Box;
  /** Gap between selection and toolbar, px. */
  gap?: number;
  /** Height of the selection's name tag above it, px. */
  tagRoom?: number;
  selection: Box;
  /** Boxes the toolbar should not cover (siblings), screen px. */
  avoid?: readonly Box[];
  size: { height: number; width: number };
}): ToolbarSpot {
  const gap = opts.gap ?? 8;
  // The selection's name tag sits on its top edge; above, clear it too.
  const tag = opts.tagRoom ?? 22;
  const { area, selection: s, size } = opts;
  const avoid = opts.avoid ?? [];
  const clampX = (x: number): number =>
    Math.max(
      area.left + 4,
      Math.min(x, area.left + area.width - size.width - 4)
    );
  const candidates: ToolbarSpot[] = [
    {
      left: clampX(s.left),
      side: "above",
      top: s.top - gap - tag - size.height,
    },
    { left: clampX(s.left), side: "below", top: s.top + s.height + gap },
    { left: s.left + s.width + gap, side: "right", top: s.top },
    { left: s.left - gap - size.width, side: "left", top: s.top },
  ];
  let best: { cost: number; spot: ToolbarSpot } | null = null;
  for (const spot of candidates) {
    const box = { ...size, left: spot.left, top: spot.top };
    const covered =
      overlaps(box, s) + avoid.reduce((sum, b) => sum + overlaps(box, b), 0);
    const off = inside(box, area) ? 0 : size.width * size.height;
    const cost = covered + off;
    if (cost === 0) {
      return spot;
    }
    if (!best || cost < best.cost) {
      best = { cost, spot };
    }
  }
  return (best as { spot: ToolbarSpot }).spot;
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
