// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { key, locateParas, normalize, type PdfLine } from '../plugins/ink-paras';

const L = (page: number, y: number, t: string, x = 56, w = 450, h = 11): PdfLine => ({ page, x, y, w, h, t });

const MD = `---
title: T
---

## Study hypothesis

First paragraph about the cohort design and why we care about the primary endpoint, which we track at every visit in the study.

Second paragraph explains the secondary endpoints in more detail than needed.
`;

describe('normalize/key', () => {
  it('strips md syntax the renderer removes', () => {
    expect(normalize('**bold** and `code` and *em*')).toBe('bold and code and em');
    expect(normalize('[text](https://x.com) stays')).toBe('text stays');
    expect(normalize('[Lead-in:]{.underline} text')).toBe('Lead-in: text');
    expect(normalize('see #fig:spider and @sec:methods')).toBe('see and');
    expect(normalize('work by [@smith20] on curves')).toBe('work by on curves');
    expect(normalize('![alt](f.svg){#fig:f}')).toBe('');
    expect(normalize('## Heading')).toBe('Heading');
  });
  it('key keeps alphanumerics only', () => {
    expect(key('The 5-year, overall- survival rate—')).toBe('the5yearoverallsurvivalrate');
  });
});

describe('locateParas', () => {
  // realistic geometry: body pitch 12 pt, paragraph gap 18 pt
  const lines: PdfLine[] = [
    L(1, 70, 'Study hypothesis', 56, 120),
    L(1, 88, 'First paragraph about the cohort design and why we care'),
    L(1, 100, 'about the primary endpoint, which we track at'),
    L(1, 112, 'every visit in the study.'),
    L(1, 130, 'Second paragraph explains the secondary endpoints'),
    L(1, 142, 'in more detail than needed.'),
  ];

  it('maps paragraphs to gap-delimited line runs', () => {
    const paras = locateParas(MD, lines, []);
    expect(paras.map((p) => p.kind)).toEqual(['heading', 'para', 'para']);
    const [h, p1, p2] = paras;
    expect(h.rects).toEqual([{ page: 1, x: 56, y: 70, w: 120, h: 11 }]);
    expect(p1.rects).toEqual([{ page: 1, x: 56, y: 88, w: 450, h: 35 }]);
    expect(p2.rects).toEqual([{ page: 1, x: 56, y: 130, w: 450, h: 23 }]);
    // offsets point at the md block text itself
    expect(MD.slice(p1.start, p1.end)).toContain('First paragraph');
    expect(MD.slice(p2.start, p2.end)).toContain('Second paragraph');
  });

  it('follows a paragraph across a page break when the tail continues', () => {
    const md = 'A paragraph that starts here and keeps going with plenty of words to pad the median pitch out and then test the split.\n';
    const lns = [
      L(1, 100, 'A paragraph that starts here and keeps going with'),
      L(1, 112, 'plenty of words to pad the median pitch out'),
      L(1, 124, 'and then'),
      L(2, 70, 'test the split.'), // continuation: carries the block's tail text
      L(2, 88, 'An unrelated next block starts a fresh topic here.'),
    ];
    const paras = locateParas(md, lns, []);
    expect(paras).toHaveLength(1);
    expect(paras[0].rects).toHaveLength(2);
    expect(paras[0].rects[0].page).toBe(1);
    expect(paras[0].rects[1].page).toBe(2);
    expect(paras[0].rects[1].y).toBe(70);
  });

  it('does not follow a new paragraph that starts the next page', () => {
    const md = 'First block ends with a distinctive closing phrase about dupilumab dosing.\n';
    const lns = [
      L(1, 100, 'First block ends with a distinctive closing phrase'),
      L(1, 112, 'about dupilumab dosing.'),
      L(2, 70, 'Totally different opening on the new page starts here.'),
    ];
    const paras = locateParas(md, lns, []);
    expect(paras[0].rects).toHaveLength(1);
    expect(paras[0].rects[0].page).toBe(1);
  });

  it('matches headings through typst numbering', () => {
    const md = '## Methods {#sec:m}\n\nSome paragraph body with enough words to match on here.\n';
    const lns = [L(1, 70, '1.1 Methods'), L(1, 88, 'Some paragraph body with enough words to match on here.')];
    const paras = locateParas(md, lns, []);
    expect(paras[0].kind).toBe('heading');
    expect(paras[0].rects[0].y).toBe(70);
  });

  it('figures map by label, not text', () => {
    const md = '![Spider plot](../figure/s.svg){#fig:spider width=42%}\n';
    const paras = locateParas(md, [], [{ label: 'fig:spider', page: 2, x: 100, y: 200, w: 200, h: 150 }]);
    expect(paras[0]).toMatchObject({
      kind: 'figure',
      src: '../figure/s.svg',
      rects: [{ page: 2, x: 100, y: 200, w: 200, h: 150 }],
    });
  });

  it('unlabeled figures pair with the unlabeled rects in document order', () => {
    const md = '![](figs/a.png){width=95%}\n\nSome prose between the two pictures, long enough to match on the page.\n\n![](figs/b.png){width=82%}\n';
    const lns = [L(1, 100, 'Some prose between the two pictures, long enough')];
    const paras = locateParas(md, lns, [
      { label: '', page: 1, x: 40, y: 20, w: 300, h: 200 },
      { label: 'fig:x', page: 2, x: 10, y: 10, w: 50, h: 50 },
      { label: '', page: 2, x: 40, y: 300, w: 260, h: 180 },
    ]);
    const figs = paras.filter((p) => p.kind === 'figure');
    expect(figs).toHaveLength(2);
    expect(figs[0].rects[0]).toEqual({ page: 1, x: 40, y: 20, w: 300, h: 200 });
    expect(figs[1].rects[0]).toEqual({ page: 2, x: 40, y: 300, w: 260, h: 180 });
    expect(figs[0].src).toBe('figs/a.png');
  });

  it('drops unmatched blocks without breaking later matches', () => {
    const md = '$$\n\\sum_i x_i = 5\n$$\n\nA real paragraph with normal prose that renders as text on the page.\n';
    const lns = [
      L(1, 100, 'X i∈i xi = 5'), // math: no md text match
      L(1, 140, 'A real paragraph with normal prose that renders as text'),
      L(1, 152, 'on the page.'),
    ];
    const paras = locateParas(md, lns, []);
    expect(paras).toHaveLength(1);
    expect(paras[0].kind).toBe('para');
  });

  it('repeated text matches forward of the cursor, never behind', () => {
    const sentence = 'The primary endpoint was the change from baseline in score measured at week sixteen.\n';
    const interlude = 'Interlude paragraph that sits between the two identical sentences above and below, with an extra line to pad.\n';
    const md = `${sentence}\n${interlude}\n${sentence}`;
    const lns = [
      L(1, 100, 'The primary endpoint was the change from baseline in'),
      L(1, 112, 'score measured at week sixteen.'),
      L(1, 130, 'Interlude paragraph that sits between the two'),
      L(1, 142, 'identical sentences above and below, with an'),
      L(1, 154, 'extra line to pad.'),
      L(1, 172, 'The primary endpoint was the change from baseline in'),
      L(1, 184, 'score measured at week sixteen.'),
    ];
    const paras = locateParas(md, lns, []);
    expect(paras).toHaveLength(3);
    expect(paras[0].rects[0].y).toBe(100);
    expect(paras[1].rects[0].y).toBe(130);
    expect(paras[2].rects[0].y).toBe(172);
  });

  it('excludes lines inside a figure rect from the paragraph union', () => {
    const md = 'A long paragraph whose lines beside the figure should not stretch its rect oddly at all.\n';
    const lns = [
      L(1, 100, 'A long paragraph whose lines beside the figure should'),
      L(1, 112, 'not stretch its rect oddly at all.', 300, 200),
    ];
    const fig = { label: 'f', page: 1, x: 290, y: 105, w: 220, h: 20 };
    const paras = locateParas(md, lns, [fig]);
    expect(paras[0].rects).toEqual([{ page: 1, x: 56, y: 100, w: 450, h: 11 }]);
  });
});
