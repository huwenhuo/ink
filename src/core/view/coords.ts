/**
 * Pure screen<->document coordinate math — the correctness anchor for the
 * viewport, overlay chrome, and marquee hit-testing. No DOM access.
 *
 * Spaces:
 *   stage px   — CSS pixels relative to the #stage element's top-left.
 *   doc px     — CSS pixels inside the transformed wrapper; equals the doc
 *                svg's CSS box (0,0 at its top-left).
 *   user units — the svg's own viewBox coordinate system.
 */

import type { DocSize, ViewBox } from '../doc/units';

export interface ViewportState {
  tx: number;
  ty: number;
  scale: number;
}

/**
 * What the view actually is: the transform's offset plus the browser's scroll
 * of the canvas. Both move the figure on screen, and which one absorbs a given
 * gesture is decided by how much room each has (`clampView`), so a figure
 * smaller than the panel pans by `tx` with no scrollbars, and a bigger one
 * pans by scrolling and gets them.
 */
export interface ViewState extends ViewportState {
  scrollX: number;
  scrollY: number;
}

/** Breathing room around a figure that overflows the panel, in stage px. */
export const CONTENT_PAD = 24;

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 64;

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Target scale for one stepped zoom (− / + buttons, `zoom in|out`): a step
 * that crosses 100 % lands on exactly 100 %. Multiplicative steps (×1.25)
 * otherwise ride a ladder (fit 93 % → 116 %) that never contains 1 — the
 * complaint this fixes. Continuous wheel zoom must NOT use this: snapping
 * there feels sticky.
 */
export function zoomStep(scale: number, factor: number): number {
  const next = clampScale(scale * factor);
  if (scale !== 1 && (scale - 1) * (next - 1) <= 0) return 1; // crossed (or landed on) 1
  return next;
}

/** Center the doc in the stage at `margin` fraction of the smaller fit ratio. */
export function fitViewport(
  stageW: number,
  stageH: number,
  docW: number,
  docH: number,
  margin = 0.94,
): ViewportState {
  const scale = clampScale(Math.min(stageW / docW, stageH / docH) * margin);
  return {
    scale,
    tx: (stageW - docW * scale) / 2,
    ty: (stageH - docH * scale) / 2,
  };
}

/**
 * Scrollable extent of the canvas on one axis: the panel itself when the figure
 * fits (it stays put and no scrollbar appears), the figure plus padding when it
 * does not. `Stage` sizes `#stage` with this and the browser draws scrollbars
 * from the difference.
 */
export function contentBox(port: number, docScaled: number, pad = CONTENT_PAD): number {
  return Math.max(port, docScaled + 2 * pad);
}

/** How far the transform may still push the figure along a box. */
export function maxOffset(box: number, docScaled: number): number {
  return Math.max(0, box - docScaled);
}

/** How far the panel may scroll along a box. */
export function maxScroll(box: number, port: number): number {
  return Math.max(0, box - port);
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A legal view for the current panel and figure: nothing reachable is lost. */
export function clampView(
  vp: ViewState,
  port: { w: number; h: number },
  doc: { w: number; h: number },
  pad = CONTENT_PAD,
): ViewState {
  const scale = clampScale(vp.scale);
  const boxX = contentBox(port.w, doc.w * scale, pad);
  const boxY = contentBox(port.h, doc.h * scale, pad);
  return {
    scale,
    tx: clamp(vp.tx, 0, maxOffset(boxX, doc.w * scale)),
    ty: clamp(vp.ty, 0, maxOffset(boxY, doc.h * scale)),
    scrollX: clamp(vp.scrollX, 0, maxScroll(boxX, port.w)),
    scrollY: clamp(vp.scrollY, 0, maxScroll(boxY, port.h)),
  };
}

/** One axis of `zoomAtCursor`: the transform absorbs the move while it has
 *  room, the scroll takes whatever it can no longer reach. */
function zoomAxis(
  off: number,
  scroll: number,
  docPx: number,
  portPx: number,
  cursorStage: number,
  from: number,
  to: number,
  pad: number,
): { off: number; scroll: number } {
  const docX = (cursorStage - off) / from; // figure point under the cursor
  const box = contentBox(portPx, docPx * to, pad);
  const nextOff = clamp(off + docX * (from - to), 0, maxOffset(box, docPx * to));
  // the cursor has not moved on screen, and stage px = screen px + scroll
  const nextScroll = clamp(nextOff + docX * to - (cursorStage - scroll), 0, maxScroll(box, portPx));
  return { off: nextOff, scroll: nextScroll };
}

/**
 * Zoom by `factor` keeping the figure point under `cursor` (stage px, straight
 * from `Stage.stagePointFrom` — it already includes the scroll, since `#stage`
 * moves with it) under the pointer.
 */
export function zoomAtCursor(
  vp: ViewState,
  port: { w: number; h: number },
  doc: { w: number; h: number },
  cursor: Point,
  factor: number,
  pad = CONTENT_PAD,
): ViewState {
  const scale = clampScale(vp.scale * factor);
  const x = zoomAxis(vp.tx, vp.scrollX, doc.w, port.w, cursor.x, vp.scale, scale, pad);
  const y = zoomAxis(vp.ty, vp.scrollY, doc.h, port.h, cursor.y, vp.scale, scale, pad);
  return { scale, tx: x.off, ty: y.off, scrollX: x.scroll, scrollY: y.scroll };
}

export function stageToDoc(p: Point, vp: ViewportState): Point {
  return { x: (p.x - vp.tx) / vp.scale, y: (p.y - vp.ty) / vp.scale };
}

export function docToStage(p: Point, vp: ViewportState): Point {
  return { x: p.x * vp.scale + vp.tx, y: p.y * vp.scale + vp.ty };
}

/**
 * doc px -> user units. Exact when the svg's CSS box is proportional to its
 * viewBox (true for every plot export we target, and enforced by
 * DocumentModel); the default preserveAspectRatio then maps 1:1.
 */
export function docToUser(p: Point, vb: ViewBox, size: DocSize): Point {
  return {
    x: vb.x + (p.x * vb.width) / size.widthPx,
    y: vb.y + (p.y * vb.height) / size.heightPx,
  };
}

export function userToDoc(p: Point, vb: ViewBox, size: DocSize): Point {
  return {
    x: ((p.x - vb.x) * size.widthPx) / vb.width,
    y: ((p.y - vb.y) * size.heightPx) / vb.height,
  };
}

export function stageToUser(p: Point, vp: ViewportState, vb: ViewBox, size: DocSize): Point {
  return docToUser(stageToDoc(p, vp), vb, size);
}

export function userToStage(p: Point, vp: ViewportState, vb: ViewBox, size: DocSize): Point {
  return docToStage(userToDoc(p, vb, size), vp);
}

/** Project a doc-px rect through the viewport to stage px (axis-aligned). */
export function rectDocToStage(r: Rect, vp: ViewportState): Rect {
  const a = docToStage({ x: r.x, y: r.y }, vp);
  const b = docToStage({ x: r.x + r.width, y: r.y + r.height }, vp);
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}
