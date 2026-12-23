// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { expandIncludes } from '../plugins/ink-include.ts';

const files: Record<string, string> = {
  '/proj/doc/intro.md': 'Intro text.\n',
  '/proj/doc/sub/Methods.md': 'Methods body.\n!INCLUDE[deep.md]\n',
  '/proj/doc/sub/deep.md': 'Deep body.\n',
  '/proj/doc/loop.md': '!INCLUDE[loop.md]\n',
};
const read = async (p: string): Promise<string> => {
  if (files[p]) return files[p];
  throw new Error(`ENOENT: ${p}`);
};

describe('expandIncludes', () => {
  it('splices a relative include resolved against the doc dir', async () => {
    const out = await expandIncludes('Head\n!INCLUDE[intro.md]\nTail', '/proj/doc', read);
    expect(out).toBe('Head\nIntro text.\nTail');
  });

  it('recurses with the included file as the new base dir', async () => {
    const out = await expandIncludes('!INCLUDE[sub/Methods.md]', '/proj/doc', read);
    expect(out).toContain('Methods body.');
    expect(out).toContain('Deep body.');
  });

  it('accepts absolute paths', async () => {
    const out = await expandIncludes('!INCLUDE[/proj/doc/intro.md]', '/elsewhere', read);
    expect(out).toBe('Intro text.\n');
  });

  it('leaves a visible error for missing files instead of failing the build', async () => {
    const out = await expandIncludes('A\n!INCLUDE[nope.md]\nB', '/proj/doc', read);
    expect(out).toContain('INCLUDE failed');
    expect(out).toContain('nope.md');
  });

  it('stops on include cycles via depth cap (literal line survives at the bottom)', async () => {
    const out = await expandIncludes('!INCLUDE[loop.md]', '/proj/doc', read);
    expect(out).toContain('!INCLUDE[loop.md]');
    expect(out.length).toBeLessThan(200);
  });

  it('passes through docs without includes untouched', async () => {
    const src = '# Title\n\nprose !INCLUDE inside a line stays\n';
    expect(await expandIncludes(src, '/proj/doc', read)).toBe(src);
  });
});
