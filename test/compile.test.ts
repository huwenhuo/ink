// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compileRoot } from '../plugins/ink-compile.ts';

/**
 * `--root` is typst's sandbox, and typst canonicalizes the file it compiles:
 * the root must contain the REAL path. A doc reached through a symlinked
 * folder (the repo's `inkwell` → `ink/inkwell`) sits inside its own repo root
 * lexically and outside it canonically, and typst fails the whole compile with
 * "source file must be contained in project root".
 */
const base = realpathSync(mkdtempSync(join(tmpdir(), 'ink-root-')));
const roots = { srv: join(base, 'srv'), real: join(base, 'real') };
for (const d of ['srv/doc', 'real/doc']) mkdirSync(join(base, d), { recursive: true });
// <srv>/link -> <real>: same folder, two paths, only one of them canonical
symlinkSync(roots.real, join(roots.srv, 'link'), 'dir');
const linkedDocDir = join(roots.srv, 'link', 'doc');

const savedRoots = process.env.INK_FILE_ROOTS;
process.env.INK_FILE_ROOTS = `${roots.srv}:${roots.real}`;

afterAll(() => {
  if (savedRoots === undefined) delete process.env.INK_FILE_ROOTS;
  else process.env.INK_FILE_ROOTS = savedRoots;
  rmSync(base, { recursive: true, force: true });
});

describe('compileRoot', () => {
  it('picks the nearest root containing the doc', () => {
    expect(compileRoot(join(roots.srv, 'doc'))).toBe(roots.srv);
  });

  it('follows a symlinked folder out of the root it matched lexically', () => {
    const root = compileRoot(linkedDocDir);
    // the real folder's own root, not <srv> (which holds the link, not the doc)
    expect(root).toBe(roots.real);
    // the invariant typst checks, stated directly
    expect(realpathSync(linkedDocDir).startsWith(root + '/')).toBe(true);
  });

  it('keeps working when nothing contains the doc', () => {
    expect(compileRoot(join(base, 'srv', 'link'))).toBe(roots.real);
    expect(compileRoot('/nowhere/at/all')).toBe('/');
  });

  it('is stable for the repo itself (the common case)', () => {
    const repo = realpathSync(process.cwd());
    expect(compileRoot(repo)).toBe(repo);
    expect(compileRoot(join(repo, 'docs'))).toBe(repo);
  });
});
