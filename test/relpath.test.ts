// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { relpath } from '../src/core/doc/FileLink';

describe('relpath', () => {
  it('walks up from a nested doc folder to the library', () => {
    expect(relpath('/home/u/repos/inkwell/il4/body', '/home/u/repos/inkwell/refs/library.bib')).toBe(
      '../../refs/library.bib',
    );
  });
  it('stays in place for siblings of the folder itself', () => {
    expect(relpath('/a', '/a/lib.bib')).toBe('lib.bib');
    // one level up: the file sits in the folder's own parent
    expect(relpath('/a/b', '/a/lib.bib')).toBe('../lib.bib');
  });
  it('climbs to the common ancestor across branches', () => {
    expect(relpath('/a/b/c', '/a/d/e.md')).toBe('../../d/e.md');
  });
  it('handles identical prefixes (no common part)', () => {
    expect(relpath('/x/y', '/p/q.r')).toBe('../../p/q.r');
  });
});
