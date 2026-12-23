import { describe, expect, it } from 'vitest';
import { setFrontmatter, shrinkFigureWidths } from '../plugins/ink-fit';

const MD = `---
title: Report
style: nature
pages-max: 3
---

# Results

![a](../figure/a.svg){width=42% placement=left}
![b](../figure/b.svg){width=60%}
`;

describe('shrinkFigureWidths', () => {
  it('shifts every width attr, floor 30', () => {
    const out = shrinkFigureWidths(MD, 5);
    expect(out).toContain('width=37%');
    expect(out).toContain('width=55%');
  });

  it('floors at 30 %', () => {
    const out = shrinkFigureWidths(MD, 25);
    expect(out).toContain('width=30%');
    expect(out).toContain('width=35%');
    expect(out).not.toMatch(/width=(?:[12]\d)%/);
  });

  it('leaves docs without figure widths untouched', () => {
    expect(shrinkFigureWidths('# hi\n\nno figures here\n', 10)).toBe('# hi\n\nno figures here\n');
  });
});

describe('setFrontmatter', () => {
  it('replaces an existing key in place', () => {
    const out = setFrontmatter(MD, 'pages-max', '2');
    expect(out).toContain('pages-max: 2\n');
    expect(out).not.toContain('pages-max: 3');
    expect(out.match(/---/g)!.length).toBe(2);
  });

  it('appends a new key', () => {
    const out = setFrontmatter(MD, 'margins', '1.5cm');
    expect(out).toContain('margins: 1.5cm');
    expect(out).toContain('style: nature');
    expect(out).toContain('# Results');
  });

  it('creates frontmatter when absent', () => {
    const out = setFrontmatter('# body\n', 'font-size', '9.5pt');
    expect(out.startsWith('---\nfont-size: 9.5pt\n---\n')).toBe(true);
    expect(out).toContain('# body');
  });

  it('is idempotent for repeated replaces', () => {
    const once = setFrontmatter(MD, 'margins', '1.5cm');
    const twice = setFrontmatter(once, 'margins', '1.25cm');
    expect(twice.match(/margins:/g)!.length).toBe(1);
    expect(twice).toContain('1.25cm');
  });
});
