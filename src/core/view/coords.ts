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

/** Zoom by `factor` keeping the given stage point fixed on screen. */
export function zoomAtPoint(vp: ViewportState, stage: Point, factor: number): ViewportState {
  const scale = clampScale(vp.scale * factor);
  const k = scale / vp.scale;
  return {
    scale,
    tx: stage.x - (stage.x - vp.tx) * k,
    ty: stage.y - (stage.y - vp.ty) * k,
  };
}

export function panBy(vp: ViewportState, dx: number, dy: number): ViewportState {
  return { tx: vp.tx + dx, ty: vp.ty + dy, scale: vp.scale };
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
