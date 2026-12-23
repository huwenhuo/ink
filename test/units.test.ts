import { describe, expect, it } from 'vitest';
import { parseLengthPx, parseViewBox, resolveDocSize } from '../src/core/doc/units';

describe('parseLengthPx', () => {
  it('parses absolute units to CSS px', () => {
    expect(parseLengthPx('6in')).toBeCloseTo(576);
    expect(parseLengthPx('4in')).toBeCloseTo(384);
    expect(parseLengthPx('576')).toBeCloseTo(576); // unitless = px
    expect(parseLengthPx('576px')).toBeCloseTo(576);
    expect(parseLengthPx('72pt')).toBeCloseTo(96);
    expect(parseLengthPx('25.4mm')).toBeCloseTo(96);
    expect(parseLengthPx('2.54cm')).toBeCloseTo(96);
    expect(parseLengthPx('12pc')).toBeCloseTo(192);
  });

  it('rejects unresolvable values', () => {
    expect(parseLengthPx('100%')).toBeNull();
    expect(parseLengthPx('12em')).toBeNull();
    expect(parseLengthPx('auto')).toBeNull();
    expect(parseLengthPx('')).toBeNull();
    expect(parseLengthPx(null)).toBeNull();
  });
});

describe('parseViewBox', () => {
  it('parses space and comma separated', () => {
    expect(parseViewBox('0 0 576 384')).toEqual({ x: 0, y: 0, width: 576, height: 384 });
    expect(parseViewBox('10,20,30,40')).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it('rejects malformed', () => {
    expect(parseViewBox('0 0 576')).toBeNull();
    expect(parseViewBox('0 0 0 384')).toBeNull(); // zero width
    expect(parseViewBox(null)).toBeNull();
  });
});

describe('resolveDocSize', () => {
  it('prefers explicit width/height over viewBox', () => {
    const vb = { x: 0, y: 0, width: 576, height: 384 };
    expect(resolveDocSize('6in', '4in', vb)).toEqual({ widthPx: 576, heightPx: 384 });
    expect(resolveDocSize('100%', '4in', vb)).toEqual({ widthPx: 576, heightPx: 384 });
  });

  it('falls back to viewBox at 1px per unit', () => {
    const vb = { x: 0, y: 0, width: 640, height: 480 };
    expect(resolveDocSize(null, null, vb)).toEqual({ widthPx: 640, heightPx: 480 });
  });

  it('null when nothing resolvable', () => {
    expect(resolveDocSize('100%', '100%', null)).toBeNull();
  });
});
