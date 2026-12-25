// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { anchorOf, findFigureLine, listAnchors, reanchorFigure, stripPlacement } from '../src/modules/doc/mdAnchors';

const MD = `---
title: T
stylesheet: t.style
---

# Intro

First paragraph about the cohort design and why we care.

![Spider plot](f.svg){#fig:spider width=42%}

Second paragraph discusses survival curves in detail.

## Methods

Methods paragraph one.

Methods paragraph two with the second figure.

![KM curve](k.svg){#fig:km}

Closing paragraph.
`;

describe('listAnchors', () => {
  const anchors = listAnchors(MD);

  it('skips frontmatter and classifies blocks', () => {
    expect(anchors[0].snippet).toBe('# Intro'.slice(2));
    expect(anchors[0].kind).toBe('heading');
    const fig = anchors.find((a) => a.kind === 'figure');
    expect(fig?.snippet).toContain('Spider plot');
    const para = anchors.find((a) => a.kind === 'para');
    expect(para?.snippet).toContain('cohort design');
  });

  it('tracks the heading each block sits under', () => {
    const m = anchors.find((a) => a.snippet.includes('Methods paragraph one'));
    expect(m?.heading).toBe('Methods');
    const i = anchors.find((a) => a.snippet.includes('cohort design'));
    expect(i?.heading).toBe('Intro');
  });

  it('spans are exact slices of the source', () => {
    for (const a of anchors) {
      expect(MD.slice(a.start, a.end).trim().length).toBeGreaterThan(0);
      expect(a.start).toBeGreaterThanOrEqual(MD.indexOf('# Intro'));
    }
  });
});

describe('findFigureLine / anchorOf', () => {
  it('finds the labeled figure line', () => {
    const lines = MD.split('\n');
    expect(findFigureLine(lines, 'fig:spider')).toBeGreaterThan(0);
    expect(lines[findFigureLine(lines, 'fig:km')]).toContain('k.svg');
    expect(findFigureLine(lines, 'fig:nope')).toBe(-1);
  });

  it('reports the preceding paragraph as the anchor', () => {
    const anchors = listAnchors(MD);
    expect(anchorOf(MD, 'fig:spider', anchors)?.snippet).toContain('cohort design');
    expect(anchorOf(MD, 'fig:km', anchors)?.snippet).toContain('second figure');
  });
});

describe('reanchorFigure', () => {
  it('moves a figure down after a chosen paragraph', () => {
    const anchors = listAnchors(MD);
    const target = anchors.find((a) => a.snippet.includes('survival curves'))!;
    const out = reanchorFigure(MD, 'fig:spider', target.end)!;
    const lines = out.split('\n');
    const spider = findFigureLine(lines, 'fig:spider');
    const km = findFigureLine(lines, 'fig:km');
    expect(spider).toBeGreaterThan(findFigureLine(lines, 'survival'));
    expect(spider).toBeLessThan(km);
    // still valid: exactly one blank line around it, no doubled blanks
    expect(lines[spider - 1].trim()).toBe('');
    expect(lines[spider + 1].trim()).toBe('');
    expect(out).not.toMatch(/\n[ \t]*\n[ \t]*\n/);
    // the paragraph text itself is untouched
    expect(out).toContain('Second paragraph discusses survival curves in detail.');
  });

  it('moves a figure up (target before its current line)', () => {
    const anchors = listAnchors(MD);
    const target = anchors.find((a) => a.snippet === 'Intro')!;
    const out = reanchorFigure(MD, 'fig:km', target.end)!;
    const lines = out.split('\n');
    expect(findFigureLine(lines, 'fig:km')).toBeLessThan(findFigureLine(lines, 'fig:spider'));
    expect(out).not.toMatch(/\n[ \t]*\n[ \t]*\n/);
  });

  it('returns null for an unknown label', () => {
    expect(reanchorFigure(MD, 'fig:nope', 10)).toBeNull();
  });

  it('the moved doc still parses anchors (round trip)', () => {
    const anchors = listAnchors(MD);
    const target = anchors.find((a) => a.snippet.includes('survival curves'))!;
    const out = reanchorFigure(MD, 'fig:spider', target.end)!;
    expect(anchorOf(out, 'fig:spider', listAnchors(out))?.snippet).toContain('survival curves');
  });
});

describe('stripPlacement', () => {
  it('drops placement but keeps id and width', () => {
    const out = stripPlacement(MD.replace('f.svg){#fig:spider width=42%}', 'f.svg){#fig:spider width=42% placement=right}')!, 'fig:spider');
    expect(out).toContain('{#fig:spider width=42%}');
    expect(out).not.toContain('placement');
  });

  it('drops pos too, returns null when nothing to strip', () => {
    const withPos = MD.replace('k.svg){#fig:km}', 'k.svg){#fig:km pos=bottom-left}');
    expect(stripPlacement(withPos, 'fig:km')).toContain('{#fig:km}');
    expect(stripPlacement(MD, 'fig:km')).toBeNull();
    expect(stripPlacement(MD, 'fig:nope')).toBeNull();
  });

  it('never touches the caption text', () => {
    const tricky = MD.replace('![KM curve]', '![The placement=right of this caption]');
    const out = stripPlacement(tricky.replace('{#fig:km}', '{#fig:km placement=left}'), 'fig:km')!;
    expect(out).toContain('![The placement=right of this caption]');
    expect(out).toContain('{#fig:km}');
  });
});
