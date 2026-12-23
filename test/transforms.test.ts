// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  IDENTITY,
  matrixToToken,
  multiply,
  parseTransformList,
  prependTokens,
  prependTranslate,
  tokenToMatrix,
} from '../src/core/edit/transforms';

describe('tokenToMatrix', () => {
  it('parses translate and scale', () => {
    expect(tokenToMatrix('translate(3,4)')).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 3, f: 4 });
    expect(tokenToMatrix('scale(2)')).toEqual({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 });
    expect(tokenToMatrix('scale(2,3)')).toEqual({ a: 2, b: 0, c: 0, d: 3, e: 0, f: 0 });
  });

  it('parses rotate about origin and about a point', () => {
    const r = tokenToMatrix('rotate(90)')!;
    expect(r.a).toBeCloseTo(0);
    expect(r.b).toBeCloseTo(1);
    expect(r.c).toBeCloseTo(-1);
    expect(r.d).toBeCloseTo(0);
    const rp = tokenToMatrix('rotate(180, 10, 20)')!;
    // rotate(180,c) = translate(2*cx,2*cy) * scale(-1,-1)
    expect(rp.e).toBeCloseTo(20);
    expect(rp.f).toBeCloseTo(40);
    expect(rp.a).toBeCloseTo(-1);
  });

  it('round-trips matrix token', () => {
    const m = { a: 2, b: 0, c: 0.5, d: 1, e: -3, f: 7 };
    expect(tokenToMatrix(matrixToToken(m))).toEqual(m);
  });

  it('rejects garbage', () => {
    expect(tokenToMatrix('warp(1)')).toBeNull();
    expect(tokenToMatrix('translate(1,2')).toBeNull();
  });
});

describe('multiply', () => {
  it('identity is neutral', () => {
    const m = { a: 2, b: 1, c: -1, d: 3, e: 5, f: 6 };
    expect(multiply(m, IDENTITY)).toEqual(m);
    expect(multiply(IDENTITY, m)).toEqual(m);
  });

  it('translate after scale composes correctly', () => {
    // scale(2) then translate(10,0) applied to point (1,1): scale -> (2,2), translate -> (12,2)
    const m = multiply({ a: 1, b: 0, c: 0, d: 1, e: 10, f: 0 }, { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 });
    expect({ x: m.a * 1 + m.c * 1 + m.e, y: m.b * 1 + m.d * 1 + m.f }).toEqual({ x: 12, y: 2 });
  });
});

describe('parseTransformList', () => {
  it('splits lists with mixed separators', () => {
    expect(parseTransformList('translate(72,288) scale(2)')).toEqual([
      'translate(72,288)',
      'scale(2)',
    ]);
    expect(parseTransformList('rotate(90) translate(1 2)')).toEqual(['rotate(90)', 'translate(1 2)']);
    expect(parseTransformList(null)).toEqual([]);
  });
});

describe('prepend (DOM)', () => {
  const mk = () => document.createElementNS('http://www.w3.org/2000/svg', 'rect');

  it('prepends to existing list, leftmost applies last in parent space', () => {
    const el = mk();
    el.setAttribute('transform', 'translate(72,288)');
    prependTranslate(el, 5, -3);
    expect(el.getAttribute('transform')).toBe('translate(5 -3) translate(72,288)');
  });

  it('creates the attribute when absent', () => {
    const el = mk();
    prependTokens(el, 'scale(2)');
    expect(el.getAttribute('transform')).toBe('scale(2)');
  });
});
