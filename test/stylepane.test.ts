// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { matchRules, selectorsForLine } from '../src/modules/doc/StylePane';
import { parseStyle } from '../plugins/ink-style';

describe('selectorsForLine', () => {
  it('maps braced figures, with and without label', () => {
    expect(selectorsForLine('![cap](../figure/x.png){#fig:nsclc width=50%}')).toEqual([
      'figure#fig:nsclc',
      'figure',
    ]);
    expect(selectorsForLine('![cap](x.png)')).toEqual(['figure']);
    expect(selectorsForLine('![cap](x.png){width=40%}')).toEqual(['figure']);
  });

  it('maps heading levels and falls back to text/quote', () => {
    expect(selectorsForLine('## Methods').includes('heading.level-2')).toBe(true);
    expect(selectorsForLine('# Title')[0]).toBe('heading.level-1');
    expect(selectorsForLine('> a quote')).toEqual(['quote']);
    expect(selectorsForLine('plain prose here')).toEqual(['text']);
  });
});

describe('matchRules', () => {
  const src = 'text { size: 10pt }\nfigure { width: 50% }\nfigure#fig:one { at: left }';
  const rules = parseStyle(src).rules;

  it('prefers the label rule and keeps candidate order', () => {
    const hits = matchRules(rules, ['figure#fig:one', 'figure']);
    expect(hits.map((r) => r.selector)).toEqual(['figure#fig:one', 'figure']);
  });

  it('skips selectors with no rule', () => {
    expect(matchRules(rules, ['heading.level-2', 'heading']).length).toBe(0);
    expect(matchRules(rules, ['figure#fig:nope', 'figure']).map((r) => r.selector)).toEqual(['figure']);
  });
});
