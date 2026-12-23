// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  bitmapIoU,
  contoursFromPath,
  glyphBitmap,
  groupGlyphs,
  matchGlyph,
} from '../src/core/../modules/textrecover/glyphMatch.ts';

describe('contoursFromPath', () => {
  it('closes a simple rect', () => {
    const cs = contoursFromPath('M 0,0 L 10,0 L 10,10 L 0,10 Z');
    expect(cs).toHaveLength(1);
    expect(cs[0][0]).toEqual(cs[0][cs[0].length - 1]);
  });
  it('keeps pen state across relative m chains (PDF-import style)', () => {
    // second subpath starts relative to the first one's end
    const cs = contoursFromPath('M 0,0 L 4,0 L 4,4 L 0,4 Z m 10,0 l 2,0 l 0,2 l -2,0 z');
    expect(cs).toHaveLength(2);
    expect(cs[1][0].x).toBeCloseTo(10);
  });
  it('flattens cubics', () => {
    const cs = contoursFromPath('M 0,0 C 0,10 10,10 10,0 Z');
    expect(cs[0].length).toBeGreaterThan(8);
  });
});

describe('groupGlyphs', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    contoursFromPath(`M ${x0},${y0} L ${x1},${y0} L ${x1},${y1} L ${x0},${y1} Z`)[0];

  it('merges a hole into its outer contour', () => {
    const g = groupGlyphs([rect(0, 0, 10, 10), rect(3, 3, 7, 7)]);
    expect(g).toHaveLength(1);
    expect(g[0]).toHaveLength(2);
  });
  it('merges stacked strokes at the same x (equals sign)', () => {
    const g = groupGlyphs([rect(0, 0, 8, 1.5), rect(0, 4, 8, 5.5)]);
    expect(g).toHaveLength(1);
  });
  it('splits side-by-side glyphs', () => {
    const g = groupGlyphs([rect(0, 0, 4, 8), rect(7, 0, 11, 8)]);
    expect(g).toHaveLength(2);
  });
  it('splits tightly kerned digits (x-gap smaller than any height fraction)', () => {
    // "10"-style kerning: gap 0.15 units on 5-unit-tall glyphs — an x-gap
    // tolerance would merge these; bbox containment + x-overlap do not.
    const g = groupGlyphs([rect(0, 0, 1.8, 5), rect(1.95, 0, 5.2, 5)]);
    expect(g).toHaveLength(2);
  });
});

describe('glyphBitmap + IoU', () => {
  it('fills a square completely', () => {
    const bits = glyphBitmap(contoursFromPath('M 0,0 L 10,0 L 10,10 L 0,10 Z'))!;
    expect(pop(bits)).toBe(400);
  });
  it('punches a nonzero-rule hole', () => {
    // outer CW, hole CCW (in y-down space) -> center empty
    const bits = glyphBitmap([
      contoursFromPath('M 0,0 L 10,0 L 10,10 L 0,10 Z')[0],
      contoursFromPath('M 3,3 L 3,7 L 7,7 L 7,3 Z')[0],
    ])!;
    expect(pop(bits)).toBeLessThan(380);
    expect(pop(bits)).toBeGreaterThan(300);
  });
  it('IoU is 1 for identical, 0 for disjoint', () => {
    const a = glyphBitmap(contoursFromPath('M 0,0 L 10,0 L 10,10 L 0,10 Z'))!;
    const b = glyphBitmap(contoursFromPath('M 0,0 L 4,0 L 4,4 L 0,4 Z'))!;
    expect(bitmapIoU(a, a)).toBe(1);
    const empty = glyphBitmap(contoursFromPath('M 100,100 L 110,100 L 110,110 L 100,110 Z'))!;
    const far = glyphBitmap([contoursFromPath('M 0,0 L 1,0 L 1,100 L 0,100 Z')[0]])!;
    void b;
    expect(bitmapIoU(empty, far)).toBe(0);
  });
  it('matchGlyph picks the same shape', () => {
    const square = glyphBitmap(contoursFromPath('M 0,0 L 10,0 L 10,10 L 0,10 Z'))!;
    const bar = glyphBitmap(contoursFromPath('M 4,0 L 6,0 L 6,10 L 4,10 Z'))!;
    const fonts = [{ name: 'f', glyphs: new Map([['O', square], ['I', bar]]) }];
    expect(matchGlyph(bar, fonts, 1)[0].ch).toBe('I');
    expect(matchGlyph(square, fonts, 1)[0].ch).toBe('O');
  });
});

function pop(x: bigint): number {
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}
