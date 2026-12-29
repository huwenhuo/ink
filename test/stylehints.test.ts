// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import type { CompletionContext } from '@codemirror/autocomplete';
import { describe, expect, it } from 'vitest';
import { enclosingSelector, styleComplete } from '../src/modules/doc/styleHints';

/** Minimal CompletionContext: explicit, with CM's backwards-match behavior. */
function ctx(doc: string, pos: number): CompletionContext {
  const state = EditorState.create({ doc });
  return {
    state,
    pos,
    explicit: true,
    matchBefore: (re: RegExp) => {
      const m = new RegExp(`${re.source}$`).exec(doc.slice(0, pos));
      if (!m || m[0] === '') return null;
      return { from: pos - m[0].length, to: pos, orig: m[0], validFor: null };
    },
  } as unknown as CompletionContext;
}

const labels = (doc: string, pos: number) => (styleComplete(ctx(doc, pos))?.options ?? []).map((o) => o.label);

describe('enclosingSelector', () => {
  it('finds the block the caret sits in', () => {
    const src = 'figure { width: 50% }\ntext { }';
    expect(enclosingSelector(src, src.indexOf('50'))).toBe('figure');
    expect(enclosingSelector(src, src.indexOf('text'))).toBe('');
  });
  it('keeps the figure#label context', () => {
    const src = 'figure#fig:x { }';
    expect(enclosingSelector(src, src.indexOf('}'))).toBe('figure#fig:x');
  });
});

describe('styleComplete', () => {
  it('offers selectors outside any block', () => {
    const got = labels('pag', 3);
    expect(got).toContain('page');
    expect(got).toContain('figure');
  });
  it('offers the selector’s properties inside a block', () => {
    const src = 'figure { }';
    const got = labels(src, src.indexOf('}'));
    expect(got).toEqual(expect.arrayContaining(['width', 'placement']));
    expect(got).not.toContain('margin');
  });
  it('figure#label adds at and wrap', () => {
    const src = 'figure#fig:x { }';
    const got = labels(src, src.indexOf('}'));
    expect(got).toEqual(expect.arrayContaining(['at', 'wrap', 'width']));
  });
  it('offers values right after a property', () => {
    const src = 'figure { placement: }';
    const got = labels(src, src.length - 1);
    expect(got).toEqual(expect.arrayContaining(['left', 'right', 'none']));
  });
  it('page size completes papers, text size completes points', () => {
    let src = 'page { size: }';
    expect(labels(src, src.length - 1)).toContain('a4');
    src = 'text { size: }';
    expect(labels(src, src.length - 1)).toContain('10pt');
  });
});
