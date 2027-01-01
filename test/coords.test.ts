import { describe, expect, it } from 'vitest';
import {
  clampScale,
  clampView,
  contentBox,
  CONTENT_PAD,
  docToStage,
  docToUser,
  fitViewport,
  MAX_SCALE,
  maxOffset,
  maxScroll,
  MIN_SCALE,
  rectDocToStage,
  stageToDoc,
  stageToUser,
  userToStage,
  zoomAtCursor,
  zoomStep,
  type ViewportState,
  type ViewState,
} from '../src/core/view/coords';

const size = { widthPx: 576, heightPx: 384 };
const vbScaled = { x: -10, y: 5, width: 1152, height: 768 }; // offset + 2x user:px

describe('contentBox / maxOffset / maxScroll', () => {
  it('leaves the port alone when the figure fits (no scrollbars)', () => {
    expect(contentBox(800, 500)).toBe(800);
    expect(maxOffset(800, 500)).toBe(300); // the transform can still centre it
    expect(maxScroll(800, 800)).toBe(0);
  });

  it('gives a bigger figure its padding and a scroll range', () => {
    const box = contentBox(800, 2000);
    expect(box).toBe(2000 + 2 * CONTENT_PAD);
    expect(maxOffset(box, 2000)).toBe(2 * CONTENT_PAD);
    expect(maxScroll(box, 800)).toBe(2000 + 2 * CONTENT_PAD - 800);
  });

  it('is exactly as reachable from either half', () => {
    // whatever the transform cannot absorb, the scroll must be able to cover —
    // otherwise part of the figure would be unreachable off either edge
    for (const [port, doc] of [[800, 500], [800, 800], [800, 2000]] as const) {
      const box = contentBox(port, doc);
      expect(maxOffset(box, doc) + doc).toBe(box);
      expect(maxScroll(box, port) + port).toBe(box);
    }
  });
});

describe('clampView', () => {
  const port = { w: 800, h: 600 };
  const big = { w: 2000, h: 1500 };

  it('leaves a legal view alone', () => {
    const ok: ViewState = { tx: 24, ty: 24, scale: 1, scrollX: 600, scrollY: 400 };
    expect(clampView(ok, port, big)).toEqual(ok);
  });

  it('pulls an impossible view back to the box instead of losing the figure', () => {
    const c = clampView({ tx: 9e6, ty: 9e6, scale: 1, scrollX: 1e9, scrollY: -3 }, port, big);
    const boxX = contentBox(port.w, big.w);
    const boxY = contentBox(port.h, big.h);
    expect(c.tx).toBe(maxOffset(boxX, big.w));
    expect(c.ty).toBe(maxOffset(boxY, big.h));
    expect(c.scrollX).toBe(maxScroll(boxX, port.w));
    expect(c.scrollY).toBe(0);
  });

  it('clamps scale and is idempotent', () => {
    const v = clampView({ tx: 10, ty: 10, scale: 1e9, scrollX: 5, scrollY: 5 }, port, big);
    expect(v.scale).toBe(MAX_SCALE);
    expect(clampView(v, port, big)).toEqual(v);
  });

  it('cannot be scrolled at all while the figure fits', () => {
    const small = { w: 400, h: 300 };
    const v = clampView({ tx: 0, ty: 0, scale: 0.5, scrollX: 500, scrollY: 500 }, port, small);
    expect(v).toEqual({ tx: 0, ty: 0, scale: 0.5, scrollX: 0, scrollY: 0 });
    // ... and the transform alone still has the room to centre it
    expect(maxOffset(contentBox(port.w, small.w * 0.5), small.w * 0.5)).toBeGreaterThan(0);
  });
});

describe('zoomAtCursor', () => {
  const port = { w: 800, h: 600 };
  const big = { w: 2000, h: 1500 };
  /** A cursor handed in as stage px is `screen px + scroll`; #stage moves with
   *  the scroll, so this is how far into the visible canvas it is. */
  const screenX = (cursorStage: number, scroll: number) => cursorStage - scroll;

  it('holds the figure point under the pointer on screen', () => {
    const from: ViewState = { tx: 24, ty: 24, scale: 1, scrollX: 600, scrollY: 400 };
    const cursor = { x: 900, y: 700 }; // screen (300, 300)
    const to = zoomAtCursor(from, port, big, cursor, 1.5);
    const docPoint = stageToDoc(cursor, from);
    expect(docToStage(docPoint, to).x - to.scrollX).toBeCloseTo(screenX(cursor.x, from.scrollX));
    expect(docToStage(docPoint, to).y - to.scrollY).toBeCloseTo(screenX(cursor.y, from.scrollY));
  });

  it('the transform takes the move while it has room, the scroll the rest', () => {
    // zooming a centred figure that still fits: no scrollbars appear at all
    const fits: ViewState = { tx: 200, ty: 100, scale: 1, scrollX: 0, scrollY: 0 };
    const small = { w: 400, h: 300 };
    const to = zoomAtCursor(fits, port, small, { x: 400, y: 300 }, 1.5);
    expect(to.scrollX).toBe(0);
    expect(to.tx).toBeCloseTo(100);
    expect(docToStage({ x: 200, y: 200 }, to).x).toBeCloseTo(400); // centre stays under it
  });

  it('forces the scroll to zero once the figure fits again', () => {
    const from: ViewState = { tx: 0, ty: 0, scale: 1, scrollX: 600, scrollY: 400 };
    const to = zoomAtCursor(from, port, big, { x: 900, y: 700 }, 0.3);
    expect(contentBox(port.w, big.w * to.scale)).toBe(port.w); // the box is the port now
    expect(to.scrollX).toBe(0);
    expect(to.scrollY).toBe(0);
    expect(to.tx).toBe(maxOffset(port.w, big.w * to.scale)); // the transform holds it in
  });

  it('a zoom round trip returns the same rendered view', () => {
    // the split between transform and scroll is free (only tx - scroll is what
    // the user sees), so that is what must survive, not each half
    const from: ViewState = { tx: 24, ty: 24, scale: 1, scrollX: 600, scrollY: 400 };
    const cursor = { x: 900, y: 700 };
    const to = zoomAtCursor(from, port, big, cursor, 1.5);
    const back = zoomAtCursor(
      to,
      port,
      big,
      { x: screenX(cursor.x, from.scrollX) + to.scrollX, y: screenX(cursor.y, from.scrollY) + to.scrollY },
      1 / 1.5,
    );
    expect(back.scale).toBeCloseTo(1);
    expect(back.tx - back.scrollX).toBeCloseTo(from.tx - from.scrollX);
    expect(back.ty - back.scrollY).toBeCloseTo(from.ty - from.scrollY);
  });

  it('clamps to scale limits', () => {
    const vp: ViewState = { tx: 0, ty: 0, scale: 1, scrollX: 0, scrollY: 0 };
    expect(zoomAtCursor(vp, port, big, { x: 0, y: 0 }, 1e6).scale).toBe(MAX_SCALE);
    expect(zoomAtCursor(vp, port, big, { x: 0, y: 0 }, 1e-6).scale).toBe(MIN_SCALE);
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

describe('clampScale / rectDocToStage', () => {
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

describe('zoomStep', () => {
  const UP = 1.25;
  const DOWN = 1 / 1.25;

  it('lands on exactly 100 % when a step crosses it', () => {
    expect(zoomStep(0.93, UP)).toBe(1); // fit → zoom in: was 116 %
    expect(zoomStep(1.12, DOWN)).toBe(1); // fit above 1 → zoom out: was 90 %
    expect(zoomStep(0.5, UP * 4)).toBe(1); // big step across 1
  });

  it('steps normally when it does not cross 100 %', () => {
    expect(zoomStep(1, UP)).toBeCloseTo(1.25); // never stuck at 100
    expect(zoomStep(1, DOWN)).toBeCloseTo(0.8);
    expect(zoomStep(1.25, UP)).toBeCloseTo(1.5625);
    expect(zoomStep(2, DOWN)).toBeCloseTo(1.6);
  });

  it('lands on 100 % exactly, and respects the clamps', () => {
    expect(zoomStep(0.8, UP)).toBe(1); // 0.8 × 1.25 = 1 exactly
    expect(zoomStep(60, UP)).toBe(MAX_SCALE); // clamp, not cross
    expect(zoomStep(0.016, DOWN)).toBe(MIN_SCALE); // 0.0128 → clamped up
  });
});
