// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { sanitize } from '../src/core/doc/sanitizer';

let svg: SVGSVGElement;

beforeAll(() => {
  // vitest runs with cwd = project root; jsdom env makes import.meta.url non-file.
  const text = readFileSync('test/fixtures/dirty.svg', 'utf8');
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  svg = doc.documentElement as unknown as SVGSVGElement;
  sanitize(svg);
});

describe('sanitize', () => {
  it('removes script elements and event handlers', () => {
    expect(svg.querySelector('script')).toBeNull();
    expect(svg.innerHTML).not.toMatch(/on(error|load)\s*=/i);
  });

  it('strips external hrefs but keeps self-contained data: images', () => {
    const images = Array.from(svg.querySelectorAll('image'));
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute('href')).toBeNull(); // http:// stripped
    expect(images[1].getAttribute('href')).toMatch(/^data:image\/png/); // kept
  });

  it('strips external style urls but keeps the element', () => {
    const text = svg.querySelector('text')!;
    expect(text).not.toBeNull();
    expect(text.getAttribute('style') ?? '').not.toMatch(/http/);
  });

  it('keeps benign content', () => {
    expect(svg.querySelectorAll('rect').length).toBeGreaterThanOrEqual(2);
    expect(svg.querySelector('circle')).not.toBeNull(); // <a> href stripped, child kept
  });
});
