import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendEntry, editEntry, removeEntry, serializeEntry, uniqueKey } from '../src/modules/cite/bibEdit';
import { parseBib, tagList } from '../src/modules/cite/parseBib';
import { INKWELL } from './inkwell';

const SRC = `@string{jnat = "J. Tests"}
% keep me

@article{a2024,
  author = {Alpha, A.},
  title  = {First paper},
  year   = {2024},
  keywords = {spider, il4},
}

@book{b2023, title = {A book}, year = {2023}}
`;

describe('serializeEntry', () => {
  it('writes canonical form, skips empty fields', () => {
    expect(serializeEntry('article', 'k2025', { author: 'X, Y.', year: '2025', pages: '  ' })).toBe(
      '@article{k2025,\n  author = {X, Y.},\n  year = {2025},\n}',
    );
  });
});

describe('editEntry / removeEntry', () => {
  it('rewrites only the edited span; comments and siblings untouched', () => {
    const e = parseBib(SRC).find((x) => x.key === 'a2024')!;
    const out = editEntry(SRC, e, { ...e.fields, year: '2025' });
    expect(out).toContain('year = {2025}');
    expect(out).toContain('@string{jnat = "J. Tests"}');
    expect(out).toContain('% keep me');
    expect(out).toContain('@book{b2023, title = {A book}, year = {2023}}');
    // reparse: fields survive the round trip
    const again = parseBib(out).find((x) => x.key === 'a2024')!;
    expect(again.fields.year).toBe('2025');
    expect(again.fields.author).toBe('Alpha, A.');
  });

  it('recovers from stale offsets by content match', () => {
    const e = parseBib(SRC).find((x) => x.key === 'a2024')!;
    const shifted = `// prefix added\n${SRC}`;
    const out = editEntry(shifted, e, { year: '2030' });
    expect(out).toContain('year = {2030}');
    expect(out).not.toContain('First paper');
  });

  it('removeEntry deletes just that entry', () => {
    const e = parseBib(SRC).find((x) => x.key === 'b2023')!;
    const out = removeEntry(SRC, e);
    expect(parseBib(out).map((x) => x.key)).toEqual(['a2024']);
    expect(out).toContain('% keep me');
  });
});

describe('appendEntry + uniqueKey', () => {
  it('appends and dedupes keys', () => {
    const out = appendEntry(SRC, 'misc', uniqueKey(SRC, 'a2024'), { title: 'dup' });
    expect(out).toContain('@misc{a2024a,');
    expect(parseBib(out)).toHaveLength(3);
    expect(uniqueKey(SRC, 'brandnew')).toBe('brandnew');
  });
});

describe('the real library round-trips', () => {
  it('edit + reparse of every entry keeps counts and other entries', () => {
    const text = readFileSync(join(INKWELL, 'refs/library.bib'), 'utf8');
    const entries = parseBib(text);
    let out = text;
    for (const e of entries) {
      out = editEntry(out, e, { ...e.fields, note: 'roundtrip' });
    }
    const again = parseBib(out);
    expect(again.map((x) => x.key)).toEqual(entries.map((x) => x.key));
    expect(again.every((x) => x.fields.note === 'roundtrip')).toBe(true);
  });
});

describe('tagList', () => {
  it('splits keywords', () => {
    const e = parseBib(SRC).find((x) => x.key === 'a2024')!;
    expect(tagList(e)).toEqual(['spider', 'il4']);
    expect(tagList(parseBib(SRC)[1])).toEqual([]);
  });
});
