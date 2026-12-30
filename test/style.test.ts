import { describe, expect, it } from 'vitest';
import { parseStyle, upsertRule } from '../plugins/ink-style';

describe('parseStyle', () => {
  it('compiles page and text blocks to #set rules', () => {
    const r = parseStyle(`page { margin: 1in; size: letter }\ntext { font: "Yale 2024"; size: 10pt }`);
    expect(r.ok).toBe(true);
    expect(r.typst).toBe('#set page(margin: 1in, paper: "us-letter")\n#set text(font: "Yale 2024", size: 10pt)\n');
  });

  it('maps a two-value margin to the typst (x, y) dict', () => {
    const r = parseStyle('page { margin: 1in, 0.8in }');
    expect(r.ok).toBe(true);
    expect(r.typst).toContain('margin: (x: 1in, y: 0.8in)');
  });

  it('bare heading styles all levels; .level-N targets one', () => {
    const r = parseStyle('heading.level-2 { size: 10.5pt; bold }\nheading { size: 12pt }');
    expect(r.ok).toBe(true);
    expect(r.typst).toContain('#show heading.where(level: 2): set text(size: 10.5pt, weight: "bold")');
    expect(r.typst).toContain('#show heading: set text(size: 12pt)');
  });

  it('routes caption through figure.caption and italic style', () => {
    const r = parseStyle('caption { size: 9pt; style: italic }');
    expect(r.ok).toBe(true);
    expect(r.typst).toBe('#show figure.caption: set text(size: 9pt, style: "italic")\n');
  });

  it('align gets its own set rule (paragraph property, not text)', () => {
    const r = parseStyle('caption { size: 9pt; align: left }');
    expect(r.ok).toBe(true);
    expect(r.typst).toContain('#show figure.caption: set text(size: 9pt)');
    expect(r.typst).toContain('#show figure.caption: set align(left)');
    expect(r.styles?.caption?.align).toBe('left');
    expect(parseStyle('caption { align: justify)').ok).toBe(false);
  });

  it('hex colors become rgb(), names pass through', () => {
    const r = parseStyle('strong { color: #b31824 }\nem { color: navy }');
    expect(r.ok).toBe(true);
    expect(r.typst).toContain('fill: rgb("#b31824")');
    expect(r.typst).toContain('fill: navy');
  });

  it('figure block yields lua-filter defaults, not typst', () => {
    const r = parseStyle('figure { width: 50%; placement: right }');
    expect(r.ok).toBe(true);
    expect(r.typst).toBe('');
    expect(r.figureDefaults).toEqual({ width: '50%', placement: 'right' });
  });

  it('placement none clears the default', () => {
    const r = parseStyle('figure { width: 45%; placement: none }');
    expect(r.ok).toBe(true);
    expect(r.figureDefaults).toEqual({ width: '45%' });
  });

  it('ignores // and /* */ comments but keeps line numbers', () => {
    const r = parseStyle('// hi\n/* multi\nline */\ntext { size: 11pt }\nfigre { size: 9pt }');
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(/^line 5: unknown selector "figre"/);
    expect(r.typst).toContain('#set text(size: 11pt)');
  });

  it('rejects unknown properties with the selector context', () => {
    const r = parseStyle('text { leading: 3pt }');
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('text { leading }');
    expect(r.errors[0]).toContain('size, font, color, bold, style');
  });

  it('rejects bad values', () => {
    const r = parseStyle('text { size: huge }\npage { margin: wide }\nfigure { width: half }');
    expect(r.errors).toHaveLength(3);
    expect(r.errors[0]).toContain('want a size like 10pt');
    expect(r.errors[1]).toContain('1in');
    expect(r.errors[2]).toContain('percentage');
  });

  it('flags unbalanced braces', () => {
    const r = parseStyle('text { size: 10pt\n');
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.includes('unbalanced'))).toBe(true);
  });

  it('figure#label declares per-object layout (L1)', () => {
    const r = parseStyle('figure#fig:nsclc { at: top-right; width: 35% }\nfigure { width: 50% }');
    expect(r.ok).toBe(true);
    expect(r.typst).toBe('');
    expect(r.objectLayouts).toEqual({ 'fig:nsclc': { at: 'top-right', width: '35%' } });
    expect(r.figureDefaults).toEqual({ width: '50%' });
  });

  it('keeps label case but lowercases the selector', () => {
    const r = parseStyle('FIGURE#fig:NSCLC { at: left }');
    expect(r.ok).toBe(true);
    expect(r.objectLayouts['fig:NSCLC']).toEqual({ at: 'left' });
  });

  it('accepts every at: shape and rejects nonsense', () => {
    expect(parseStyle('figure#a { at: bottom-left }').objectLayouts.a.at).toBe('bottom-left');
    expect(parseStyle('figure#a { at: middle }').objectLayouts.a.at).toBe('middle');
    expect(parseStyle('figure#a { at: center }').objectLayouts.a.at).toBe('center');
    const bad = parseStyle('figure#a { at: sideways }');
    expect(bad.ok).toBe(false);
    expect(bad.errors[0]).toContain('top-left');
  });

  it('wrap: true opts a figure#label into text-beside-corner (L2b)', () => {
    const r = parseStyle('figure#fig:survival { at: bottom-right; wrap: true }');
    expect(r.ok).toBe(true);
    expect(r.objectLayouts['fig:survival']).toEqual({ at: 'bottom-right', wrap: true });
    expect(parseStyle('figure#a { wrap: false }').objectLayouts.a.wrap).toBe(false);
  });

  it('wrap needs a label and a boolean', () => {
    const bare = parseStyle('figure { wrap: true }');
    expect(bare.ok).toBe(false);
    expect(bare.errors[0]).toContain('figure#label');
    const bad = parseStyle('figure#a { wrap: yes }');
    expect(bad.ok).toBe(false);
    expect(bad.errors[0]).toContain('true or false');
  });

  it('reports rule spans covering selector through closing brace', () => {
    const src = 'text { size: 10pt }\nfigure#fig:x { at: left }';
    const r = parseStyle(src);
    expect(r.rules.map((x) => x.selector)).toEqual(['text', 'figure#fig:x']);
    expect(src.slice(r.rules[0].start, r.rules[0].end)).toBe('text { size: 10pt }');
    expect(src.slice(r.rules[1].start, r.rules[1].end)).toBe('figure#fig:x { at: left }');
  });

  it('drops spans for blocks with unknown selectors', () => {
    const r = parseStyle('text { size: 10pt }\nfigre { size: 9pt }');
    expect(r.rules.map((x) => x.selector)).toEqual(['text']);
  });

  it('accepts empty blocks and stray semicolons', () => {
    const r = parseStyle('text { ; }\nfigure { width: 60%; ; }');
    expect(r.ok).toBe(true);
    expect(r.typst).toBe('');
    expect(r.figureDefaults.width).toBe('60%');
  });
});

describe('upsertRule', () => {
  it('appends a new block when the selector has none', () => {
    const src = 'text { size: 10pt }\n';
    const out = upsertRule(src, 'figure#fig:bl', 'at', 'bottom-left');
    expect(out).toBe(src + 'figure#fig:bl { at: bottom-left }\n');
    expect(parseStyle(out).objectLayouts['fig:bl']).toEqual({ at: 'bottom-left' });
  });

  it('updates an existing prop in place, other bytes untouched', () => {
    const src = '# comment\nfigure#fig:x { at: top-left; width: 40% }\ntext { size: 9pt }\n';
    const out = upsertRule(src, 'figure#fig:x', 'at', 'bottom-right');
    expect(out).toBe('# comment\nfigure#fig:x { at: bottom-right; width: 40% }\ntext { size: 9pt }\n');
  });

  it('adds a missing prop to an existing block', () => {
    const out = upsertRule('figure#t { width: 30% }', 'figure#t', 'at', 'top');
    expect(out).toBe('figure#t { width: 30%; at: top }');
    expect(parseStyle(out).objectLayouts['t']).toEqual({ at: 'top', width: '30%' });
  });

  it('removes a prop with an empty value', () => {
    const a = upsertRule('figure#t { at: left; width: 30% }', 'figure#t', 'at', '');
    expect(a).toBe('figure#t { width: 30% }');
    const b = upsertRule('figure#t { width: 30%; at: left }', 'figure#t', 'at', '');
    expect(b).toBe('figure#t { width: 30% }');
  });

  it('does not match label prefixes (fig:x vs fig:x2)', () => {
    const src = 'figure#fig:x2 { at: left }';
    const out = upsertRule(src, 'figure#fig:x', 'at', 'top');
    expect(out).toBe(src + '\nfigure#fig:x { at: top }\n');
  });

  it('round-trips through parseStyle for the Place panel', () => {
    let src = '';
    src = upsertRule(src, 'figure#fig:a', 'at', 'top-right');
    src = upsertRule(src, 'figure#fig:a', 'width', '35%');
    const st = parseStyle(src);
    expect(st.ok).toBe(true);
    expect(st.objectLayouts['fig:a']).toEqual({ at: 'top-right', width: '35%' });
  });
});
