import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The extraction promise of `2026-12-28_content-vocabulary.md`: the editing
 * surface is a package, not a tenant of Ink — "the surface imports no Ink
 * internals… hold that line and extraction is a copy, not a refactor."
 *
 * A comment can't hold that line; this test can. Every import in the folder
 * must be relative and land inside the folder — which also rules out npm
 * dependencies, so `cp -r src/surface <new-repo>/src` really is the whole
 * extraction. Type-only imports count too: a type from `ink-style` is the
 * exact coupling the rule forbids.
 */
const ROOT = path.resolve(fileURLToPath(new URL('../src/surface', import.meta.url)));
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;

/** comments are prose, not code — a doc comment quoting `import … from '…'`
 *  must not trip the check (dynamic imports still do) */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/[^\n]*/gm, '');
}

describe('src/surface is a self-contained package', () => {
  const files = readdirSync(ROOT).filter((f) => f.endsWith('.ts'));

  it('has sources to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const f of files) {
    it(`${f} imports nothing outside the package`, () => {
      const src = stripComments(readFileSync(path.join(ROOT, f), 'utf8'));
      const outside = [...src.matchAll(IMPORT_RE)]
        .map((m) => m[1] as string)
        .filter((spec) => {
          if (!spec.startsWith('./')) return true; // bare or parent-relative: leaves the folder
          const resolved = path.resolve(ROOT, spec);
          return !(resolved === ROOT || resolved.startsWith(ROOT + path.sep));
        });
      expect(outside).toEqual([]);
    });
  }
});
