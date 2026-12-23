// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildChecklist, imagePaths, wordCount, wordsMax } from '../src/modules/doc/docStats.ts';
import { svgSizePt } from '../plugins/ink-figure.ts';

const DOC = `---
title: Spider venom IL-4
author: Hu et al
bibliography: ../refs/library.bib
words-max: 100
---

# Abstract

Venom proteins modulate immunity [@Smith_2020].

# Results

One two three four five.
`;

describe('wordCount', () => {
  it('counts prose, drops frontmatter/images/citations', () => {
    const n = wordCount(DOC);
    // "Abstract"(1) + "Venom proteins modulate immunity ."(5, the stripped
    // [@cite] leaves its period) + "Results"(1) + "One two three four
    // five."(5) — frontmatter and the [@cite] itself excluded
    expect(n).toBe(12);
  });

  it('strips include lines and code fences', () => {
    expect(wordCount('a b\n!INCLUDE[x.md]\n```\nc d e\n```\nf')).toBe(3);
  });
});

describe('imagePaths / wordsMax', () => {
  it('extracts image targets without anchors', () => {
    expect(imagePaths('![a](../figure/x.svg#p){width=40%}\n![](y.png "t")')).toEqual([
      '../figure/x.svg',
      'y.png',
    ]);
  });
  it('reads words-max', () => {
    expect(wordsMax(DOC)).toBe(100);
    expect(wordsMax('---\ntitle: x\n---\n')).toBe(0);
  });
});

describe('buildChecklist', () => {
  const ctx = {
    words: 50,
    wordsMax: 100,
    pages: 2,
    pagesMax: 4,
    bibField: '../refs/library.bib',
    bibLoaded: true,
    unknownKeys: [] as string[],
    missingFigures: [] as string[],
    figureCount: 1,
  };

  it('passes a complete doc', () => {
    const full = DOC.replace('words-max: 100', 'words-max: 100\nkeywords: IL-4, venom');
    const rows = buildChecklist(full, ctx);
    expect(rows.every((r) => r.state === 'ok')).toBe(true);
  });

  it('flags missing title, unknown keys, over word budget', () => {
    const rows = buildChecklist('# Body\n', {
      ...ctx,
      words: 150,
      unknownKeys: ['Nope_1999'],
      bibField: '',
    });
    const bad = rows.filter((r) => r.state === 'bad').map((r) => r.text);
    expect(bad.some((t) => t.includes('title'))).toBe(true);
    expect(bad.some((t) => t.includes('bibliography'))).toBe(true);
    expect(bad.some((t) => t.includes('over budget'))).toBe(true);
  });

  it('flags missing figures and over-page budget', () => {
    const rows = buildChecklist(DOC, { ...ctx, pages: 9, pagesMax: 4, missingFigures: ['../figure/x.svg'] });
    const bad = rows.filter((r) => r.state === 'bad').map((r) => r.text);
    expect(bad.some((t) => t.includes('figure files missing'))).toBe(true);
    expect(bad.some((t) => t.includes('9 / 4 pages'))).toBe(true);
  });
});

describe('svgSizePt', () => {
  it('prefers width/height attrs with unit conversion', () => {
    expect(svgSizePt('<svg width="400px" height="200px">')).toEqual([300, 150]);
    expect(svgSizePt('<svg width="5in" height="3in">')).toEqual([360, 216]);
  });
  it('falls back to viewBox (px units)', () => {
    const [w, h] = svgSizePt('<svg viewBox="0 0 800 400" preserveAspectRatio="xMidYMid">')!;
    expect(w).toBeCloseTo(600);
    expect(h).toBeCloseTo(300);
  });
  it('null when no size info', () => {
    expect(svgSizePt('<svg xmlns="http://www.w3.org/2000/svg">')).toBeNull();
  });
});
