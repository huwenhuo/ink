import { describe, expect, it } from 'vitest';
import { guessSpec, mergeSpec, parseCsv, serializeCsv, toInches } from '../src/modules/table/csv.ts';

describe('parseCsv / serializeCsv round trip', () => {
  it('keeps a plain csv byte-identical', () => {
    const text = 'lane,volume\nA,12\nB,30\n';
    expect(serializeCsv(parseCsv(text))).toBe(text);
  });

  it('detects tabs and keeps them on write', () => {
    const text = 'lane\tx\ty\nA\t1\t2\n';
    const m = parseCsv(text);
    expect(m.delim).toBe('\t');
    expect(m.headers).toEqual(['lane', 'x', 'y']);
    expect(serializeCsv(m)).toBe(text);
  });

  it('unquotes and re-quotes: commas, quotes, newlines inside fields', () => {
    const text = 'name,note\n"Smith, J","said ""hi"""\n"two\nlines",x\n';
    const m = parseCsv(text);
    expect(m.rows[0]).toEqual(['Smith, J', 'said "hi"']);
    expect(m.rows[1]).toEqual(['two\nlines', 'x']);
    expect(serializeCsv(m)).toBe(text);
  });

  it('preserves CRLF only when the file had it', () => {
    const crlf = 'a,b\r\n1,2\r\n';
    expect(serializeCsv(parseCsv(crlf))).toBe(crlf);
    const lf = 'a,b\n1,2\n';
    expect(serializeCsv(parseCsv(lf))).toBe(lf);
  });

  it('keeps empty cells and a missing trailing newline', () => {
    const text = 'a,b,c\n1,,3';
    const m = parseCsv(text);
    expect(m.rows[0]).toEqual(['1', '', '3']);
    expect(serializeCsv(m)).toBe(text);
  });

  it('drops blank trailing lines (plot.py does the same)', () => {
    const m = parseCsv('a,b\n1,2\n\n\n');
    expect(m.rows).toEqual([['1', '2']]);
  });

  it('pads short rows and trims cells', () => {
    const m = parseCsv('a, b ,c\n1,2\n');
    expect(m.headers).toEqual(['a', 'b', 'c']);
    expect(m.rows[0]).toEqual(['1', '2', '']);
  });
});

describe('guessSpec', () => {
  const m = parseCsv('lane,group,volume,when\nA,x,12,2026-01-02\nB,x,30,2026-01-03\nB,y,25,2026-01-04\n');
  it('first text column -> x, first numeric -> y, second text -> group', () => {
    const spec = guessSpec(m);
    expect(spec.x).toBe('lane');
    expect(spec.y).toBe('volume');
    expect(spec.group).toBe('group');
  });
  it('fills the defaults', () => {
    const spec = guessSpec(m);
    expect(spec.plot).toBe('bar');
    expect(spec.error).toBe('sem');
    expect(spec.width).toBe(4.0);
  });
  it('no group when there is only one text column', () => {
    const spec = guessSpec(parseCsv('lane,volume\nA,1\nB,2\n'));
    expect(spec.group).toBeNull();
  });
});

describe('toInches', () => {
  it('passes plain numbers through', () => {
    expect(toInches(3.5, 4)).toBe(3.5);
  });
  it('converts unit strings (journals spec in mm/cm)', () => {
    expect(toInches('3.5in', 4)).toBeCloseTo(3.5);
    expect(toInches('2.54cm', 4)).toBeCloseTo(1);
    expect(toInches('25.4mm', 4)).toBeCloseTo(1);
    expect(toInches('89 mm', 4)).toBeCloseTo(89 / 25.4);
  });
  it('falls back on garbage', () => {
    expect(toInches('wide', 4)).toBe(4);
    expect(toInches(-2, 4)).toBe(4);
    expect(toInches(null, 3.2)).toBe(3.2);
  });
});

describe('mergeSpec', () => {
  it('keeps unknown keys (backend stays for the ggplot rung)', () => {
    const spec = mergeSpec({ x: 'lane', backend: 'ggplot2' });
    expect(spec.x).toBe('lane');
    expect(spec.backend).toBe('ggplot2');
    expect(spec.y).toBeNull(); // default filled in
  });
  it('survives garbage', () => {
    expect(mergeSpec(null).plot).toBe('bar');
    expect(mergeSpec([1, 2]).plot).toBe('bar');
  });
});
