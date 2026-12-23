// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readText, writeText } from '../src/modules/text/TextModule';

const SVG_NS = 'http://www.w3.org/2000/svg';

function mkText(attrs: Record<string, string>, lines?: string[]): SVGTextElement {
  const el = document.createElementNS(SVG_NS, 'text') as SVGTextElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (lines) {
    lines.forEach((line, i) => {
      const ts = document.createElementNS(SVG_NS, 'tspan');
      ts.setAttribute('x', attrs.x ?? '0');
      if (i === 0) ts.setAttribute('y', attrs.y ?? '0');
      else ts.setAttribute('dy', '14');
      ts.textContent = line;
      el.append(ts);
    });
  } else {
    el.textContent = attrs.text ?? '';
  }
  return el;
}

describe('readText', () => {
  it('reads plain text content', () => {
    const el = mkText({ x: '10', y: '20', text: 'Hello' });
    expect(readText(el)).toBe('Hello');
  });

  it('joins tspans with newlines', () => {
    const el = mkText({ x: '10', y: '20' }, ['Alpha', 'beta']);
    expect(readText(el)).toBe('Alpha\nbeta');
  });
});

describe('writeText', () => {
  it('single line into plain text keeps the flat structure', () => {
    const el = mkText({ x: '10', y: '20', text: 'old' });
    writeText(el, 'new title');
    expect(el.children.length).toBe(0);
    expect(el.textContent).toBe('new title');
  });

  it('single line into a lone tspan updates the tspan in place', () => {
    const el = mkText({ x: '10', y: '20' }, ['old']);
    writeText(el, 'new');
    const tspans = Array.from(el.children);
    expect(tspans.length).toBe(1);
    expect(tspans[0].getAttribute('x')).toBe('10');
    expect(tspans[0].getAttribute('y')).toBe('20');
    expect(tspans[0].textContent).toBe('new');
  });

  it('multi-line from plain text creates tspans with shared x and dy', () => {
    const el = mkText({ x: '10', y: '20', text: 'one' });
    writeText(el, 'one\ntwo\nthree');
    const tspans = Array.from(el.children);
    expect(tspans.length).toBe(3);
    expect(tspans[0].getAttribute('x')).toBe('10');
    expect(tspans[0].getAttribute('y')).toBe('20');
    expect(tspans[1].getAttribute('x')).toBe('10');
    expect(tspans[1].getAttribute('dy')).toBe('1.2em');
    expect(tspans[2].textContent).toBe('three');
  });

  it('multi-line reuses existing tspan x/y and median dy', () => {
    const el = mkText({ x: '10', y: '20' }, ['a', 'b', 'c']);
    writeText(el, 'x\ny');
    const tspans = Array.from(el.children);
    expect(tspans.length).toBe(2);
    expect(tspans[0].getAttribute('x')).toBe('10');
    expect(tspans[0].getAttribute('y')).toBe('20');
    expect(tspans[1].getAttribute('dy')).toBe('14');
  });

  it('keeps non-position attributes of the first line', () => {
    const el = mkText({ x: '10', y: '20' }, ['a']);
    (el.children[0] as Element).setAttribute('class', 'cl13');
    writeText(el, 'a\nb');
    const tspans = Array.from(el.children);
    expect(tspans[0].getAttribute('class')).toBe('cl13');
    expect(tspans[1].getAttribute('class')).toBeNull();
  });

  it('round-trips through readText', () => {
    const el = mkText({ x: '10', y: '20', text: 'start' });
    writeText(el, 'line one\nline two');
    expect(readText(el)).toBe('line one\nline two');
  });
});
