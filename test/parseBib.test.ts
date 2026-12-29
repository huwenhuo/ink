import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INKWELL } from './inkwell';
import {
  bibDisplayAuthor,
  bibDisplayTitle,
  citeKeys,
  frontmatterField,
  parseBib,
  resolveBibPath,
} from '../src/modules/cite/parseBib';

const BIB = `
% a bibtex comment line
@string{jnat = "J. Nature Studies"}
@string{mar = "Mar"}
@preamble{ \\newcommand{\\noop}[1]{} }

@article{smith2024spider,
  author  = {Smith, John A. and Doe, Jane and {O'Brien}, Pat},
  title   = {Spider {T}hermops {R}evisited: a {B}ig {S}tudy},
  journal = jnat,
  year    = 2024,
  month   = mar,
  volume  = {12},
  pages   = {1--23},
  note    = {has an @ sign and a {nested {brace}} inside},
}

@book{doe2023handbook,
  title = {The Handbook},
  publisher = {Springer},
  year = {2023},
  edition = third,
  author = "Doe, Jane",
}

@comment{ this whole entry is ignored @article{fake2000, title={no}} }

@misc{anon2025data,
  title = {Some dataset},
  year = {2025},
  howpublished = {https://example.com/x},
  note = {doi:10.1234/\\#5},
}
`;

describe('parseBib', () => {
  const entries = parseBib(BIB);
  const byKey = new Map(entries.map((e) => [e.key, e]));

  it('parses all real entries and skips comment/preamble/string', () => {
    expect(entries.map((e) => e.key)).toEqual(['smith2024spider', 'doe2023handbook', 'anon2025data']);
  });

  it('handles nested braces, brace-protected capitals, quoted values', () => {
    const e = byKey.get('smith2024spider')!;
    expect(e.type).toBe('article');
    expect(e.fields.title).toBe('Spider {T}hermops {R}evisited: a {B}ig {S}tudy');
    expect(e.fields.author).toContain('Smith, John A.');
    expect(e.fields.author).toContain('{O\'Brien}, Pat');
    expect(byKey.get('doe2023handbook')!.fields.author).toBe('Doe, Jane');
  });

  it('resolves @string macros (bare tokens) and keeps numbers', () => {
    const e = byKey.get('smith2024spider')!;
    expect(e.fields.journal).toBe('J. Nature Studies');
    expect(e.fields.month).toBe('Mar');
    expect(e.fields.year).toBe('2024');
    expect(byKey.get('doe2023handbook')!.fields.edition).toBe('third'); // undefined macro passes through
  });

  it('does not misparse @ or # inside values', () => {
    expect(byKey.get('smith2024spider')!.fields.note).toContain('@ sign');
    expect(byKey.get('anon2025data')!.fields.note).toContain('#5');
  });

  it('survives an empty/garbage input', () => {
    expect(parseBib('')).toEqual([]);
    expect(parseBib('not bibtex at all')).toEqual([]);
    expect(parseBib('@article{lonely}').map((e) => e.key)).toEqual(['lonely']);
  });
});

describe('citeKeys', () => {
  it('extracts simple, multi, locative, suppress-author and negate forms', () => {
    expect(citeKeys('as shown [@smith2024spider].')).toEqual(['smith2024spider']);
    expect(citeKeys('both [@smith2024spider, p. 5; @doe2023handbook] here')).toEqual([
      'smith2024spider',
      'doe2023handbook',
    ]);
    expect(citeKeys('[@doe2023handbook, ch. 2; -@smith2024spider]')).toEqual(['doe2023handbook', 'smith2024spider']);
    expect(citeKeys('![@smith2024spider]')).toEqual(['smith2024spider']);
  });

  it('ignores markdown links and non-cite brackets', () => {
    expect(citeKeys('![cap](../figure/x.svg){width=42%}')).toEqual([]);
    expect(citeKeys('[see the figure](fig.pdf) and [TODO] later')).toEqual([]);
    expect(citeKeys('email [a@b.com](mailto:a@b.com)')).toEqual([]);
  });
});

describe('resolveBibPath', () => {
  it('joins relative refs against the doc dir', () => {
    expect(resolveBibPath('/repo/tm/doc/report.md', '../refs/library.bib')).toBe('/repo/tm/refs/library.bib');
    expect(resolveBibPath('/repo/tm/doc/report.md', 'refs.bib')).toBe('/repo/tm/doc/refs.bib');
    expect(resolveBibPath('/a/b/c/d.md', '../../x/y.bib')).toBe('/a/x/y.bib');
    expect(resolveBibPath('/a/b/c.md', '../../x/y.bib')).toBe('/x/y.bib');
  });
});

describe('frontmatterField', () => {
  const MD = '---\ntitle: My Doc\nbibliography: ../refs/library.bib\ncsl: "nature.csl"\n---\n\nbody [@x]\n';
  it('reads plain and quoted values', () => {
    expect(frontmatterField(MD, 'bibliography')).toBe('../refs/library.bib');
    expect(frontmatterField(MD, 'csl')).toBe('nature.csl');
    expect(frontmatterField(MD, 'missing')).toBe('');
    expect(frontmatterField('no frontmatter [@x]', 'title')).toBe('');
  });
});

describe('the real lab library', () => {
  it('parses tm/refs/library.bib (crossref-generated single-line entries)', () => {
    const entries = parseBib(readFileSync(join(INKWELL, 'refs/library.bib'), 'utf8'));
    expect(entries.length).toBeGreaterThanOrEqual(5);
    expect(entries.every((e) => e.key && e.fields.title)).toBe(true);
    const pardoll = entries.find((e) => e.key === 'Pardoll_2012');
    expect(pardoll?.fields.journal).toContain('Nature Reviews Cancer');
    expect(bibDisplayAuthor(pardoll!)).toBe('Pardoll');
  });
});

describe('display helpers', () => {
  const e = parseBib(BIB)[0];
  it('strips braces for display and shortens authors', () => {
    expect(bibDisplayTitle(e)).toBe('Spider Thermops Revisited: a Big Study');
    expect(bibDisplayAuthor(e)).toBe('Smith');
    expect(bibDisplayAuthor(parseBib(BIB)[2])).toBe(''); // anon entry: no author
  });
});
