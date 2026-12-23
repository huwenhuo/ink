import { describe, expect, it } from 'vitest';
import {
  clampScale,
  docToStage,
  docToUser,
  fitViewport,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  rectDocToStage,
  stageToDoc,
  stageToUser,
  userToStage,
  zoomAtPoint,
  type ViewportState,
} from '../src/core/view/coords';

const size = { widthPx: 576, heightPx: 384 };
const vbScaled = { x: -10, y: 5, width: 1152, height: 768 }; // offset + 2x user:px

describe('zoomAtPoint', () => {
  it('keeps the anchor point fixed on screen', () => {
    const vp: ViewportState = { tx: 40, ty: -20, scale: 0.7 };
    const anchor = { x: 300, y: 220 };
    const zoomed = zoomAtPoint(vp, anchor, 1.8);
    const before = docToStage(stageToDoc(anchor, vp), vp);
    const after = docToStage(stageToDoc(anchor, zoomed), zoomed);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('clamps to scale limits', () => {
    const vp: ViewportState = { tx: 0, ty: 0, scale: 1 };
    expect(zoomAtPoint(vp, { x: 0, y: 0 }, 1e6).scale).toBe(MAX_SCALE);
    expect(zoomAtPoint(vp, { x: 0, y: 0 }, 1e-6).scale).toBe(MIN_SCALE);
  });
});

describe('round trips', () => {
  it('stage <-> doc is invertible', () => {
    const vp: ViewportState = { tx: -123.5, ty: 77.25, scale: 3.7 };
    const p = { x: 411.3, y: 88.9 };
    const back = docToStage(stageToDoc(p, vp), vp);
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it('stage <-> user is invertible with offset viewBox', () => {
    const vp: ViewportState = { tx: 12, ty: 34, scale: 0.5 };
    const p = { x: 250, y: 160 };
    const back = userToStage(stageToUser(p, vp, vbScaled, size), vp, vbScaled, size);
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it('docToUser maps corners with viewBox offset and scale', () => {
    // doc px (0,0) -> user (-10,5); doc px (576,384) -> user (-10+1152, 5+768)
    expect(docToUser({ x: 0, y: 0 }, vbScaled, size)).toEqual({ x: -10, y: 5 });
    expect(docToUser({ x: 576, y: 384 }, vbScaled, size)).toEqual({ x: 1142, y: 773 });
  });
});

describe('fitViewport', () => {
  it('centers and fits with margin', () => {
    const vp = fitViewport(1000, 500, 576, 384);
    expect(vp.scale).toBeCloseTo(Math.min(1000 / 576, 500 / 384) * 0.94);
    // doc centered: left/right margins equal
    expect(vp.tx).toBeCloseTo((1000 - 576 * vp.scale) / 2);
    expect(vp.ty).toBeCloseTo((500 - 384 * vp.scale) / 2);
  });
});

describe('panBy / clampScale / rectDocToStage', () => {
  it('pans without touching scale', () => {
    const vp = panBy({ tx: 1, ty: 2, scale: 4 }, 10, -5);
    expect(vp).toEqual({ tx: 11, ty: -3, scale: 4 });
  });

  it('clamps scale', () => {
    expect(clampScale(0)).toBe(MIN_SCALE);
    expect(clampScale(1e9)).toBe(MAX_SCALE);
    expect(clampScale(2)).toBe(2);
  });

  it('projects a rect through scale and translation', () => {
    const vp: ViewportState = { tx: 10, ty: 20, scale: 2 };
    const r = rectDocToStage({ x: 5, y: 5, width: 10, height: 8 }, vp);
    expect(r).toEqual({ x: 20, y: 30, width: 20, height: 16 });
  });
});
