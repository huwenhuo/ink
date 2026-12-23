// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isStrokeOnly } from '../src/core/edit/hitTol.ts';

const mk = (style: string, attrs: Record<string, string> = {}) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  if (style) el.setAttribute('style', style);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

describe('isStrokeOnly', () => {
  it('accepts fill:none with a real stroke', () => {
    expect(isStrokeOnly(mk('fill:none;stroke:#2a78d6;stroke-width:1'))).toBe(true);
  });
  it('rejects filled paths', () => {
    expect(isStrokeOnly(mk('fill:#ffffff;fill-opacity:1;stroke:none'))).toBe(false);
  });
  it('rejects stroke:none', () => {
    expect(isStrokeOnly(mk('fill:none;stroke:none'))).toBe(false);
  });
  it('reads presentation attributes when no style', () => {
    expect(isStrokeOnly(mk('', { fill: 'none', stroke: 'red' }))).toBe(true);
    expect(isStrokeOnly(mk('', { fill: 'red', stroke: 'red' }))).toBe(false);
  });
});
