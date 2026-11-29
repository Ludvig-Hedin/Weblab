import type { Box, FrameLike } from "./layout";

/**
 * What Studio's frame needs from the canvas stage. Only the canvas stage
 * implements it; the inline overlay has one page and no breakpoints, and the
 * public flavor never asks.
 */
export interface StudioCanvas {
  activeId: () => string | null;
  /** Give frames that still carry an automatic name their breakpoint name. */
  adoptNames: () => void;
  /** Side by side on or off, with `activeId` large. */
  arrange: (
    on: boolean,
    activeId: string | null,
    order?: readonly string[]
  ) => void;
  /** Make a frame the active one and bring it into view at a working zoom. */
  focus: (id: string) => void;
  /** A frame's live document, or null before it has loaded. */
  frameDocument: (id: string) => Document | null;
  /** The frame a node lives in, or null for a node on no frame. */
  frameOf: (node: Element) => string | null;
  /** Screen rect of a frame as drawn (thumbnail scale included). */
  frameRect: (id: string) => Box | null;
  frames: () => FrameLike[];
  onChange: (cb: () => void) => void;
  /** The current canvas zoom, for the rail's readout. */
  scale: () => number;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToFit: () => void;
}
