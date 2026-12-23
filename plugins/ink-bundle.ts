/**
 * `ink-api/bundle`: make a doc self-contained for sharing. Stages the saved
 * md + every figure/bib/csl/style it references under a temp tree that
 * mirrors the inkwell/ layout, adds a Makefile that reproduces the pipeline on
 * any box with pandoc+typst, and tars it next to the doc.
 */

import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { frontmatterStyle, frontmatterValue } from './ink-compile';

const run = promisify(execFile);

export interface BundleResult {
  ok: boolean;
  out?: string;
  files?: string[];
  missing?: string[];
  errors?: string;
}

const MAKEFILE = `# Ink doc bundle — rebuild with: make pdf   (needs pandoc 3 + typst)
PANDOC ?= pandoc
TYPST  ?= typst
MD     := $(firstword $(wildcard doc/*.md))
STEM   := $(basename $(notdir $(MD)))
STYLE  := $(shell sed -n 's/^style:[[:space:]]*//p' $(MD) | head -1)

pdf:
\tmkdir -p pdf_files
\t$(PANDOC) --citeproc --lua-filter=ink/ink-figures.lua --data-dir=ink --resource-path=doc $(MD) -t typst -o doc/.tmp.typ
\t{ if [ -f ink/ink-wrap.typ ]; then cat ink/ink-wrap.typ; fi; if [ -f ink/styles/$(STYLE).typ ]; then cat ink/styles/$(STYLE).typ; fi; cat doc/.tmp.typ; } > doc/.doc.typ
\t$(TYPST) compile doc/.doc.typ pdf_files/$(STEM).pdf --root . --font-path ink/fonts

clean:
\trm -f doc/.tmp.typ doc/.doc.typ
\trm -rf pdf_files
`;

export async function bundleDoc(path: string): Promise<BundleResult> {
  const docDir = dirname(path);
  const stem = basename(path).replace(/\.md$/i, '');
  const stage = join(docDir, '.ink-bundle', stem);
  try {
    const md = await readFile(path, 'utf8');
    await rm(stage, { recursive: true, force: true });
    await mkdir(join(stage, 'doc'), { recursive: true });
    await writeFile(join(stage, 'doc', `${stem}.md`), md);
    const files = [`doc/${stem}.md`];
    const missing: string[] = [];

    // refs: markdown images + frontmatter bib/csl; keep inkwell/-relative layout
    const refs = new Set<string>();
    for (const m of md.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) refs.add(m[1]);
    for (const key of ['bibliography', 'csl']) {
      const v = frontmatterValue(md, key);
      if (v) refs.add(v);
    }
    const root = dirname(docDir); // inkwell/
    for (const ref of refs) {
      const abs = resolve(docDir, ref);
      if (existsSync(abs) && abs.startsWith(root + sep)) {
        const rel = abs.slice(root.length + 1);
        const dest = join(stage, rel);
        await mkdir(dirname(dest), { recursive: true });
        await copyFile(abs, dest);
        files.push(rel);
      } else {
        // not under inkwell/ (or missing there): a CSL shipped with ink
        const t = join(process.cwd(), 'templates', 'csl', basename(ref));
        if (!existsSync(t)) {
          missing.push(ref);
          continue;
        }
        await mkdir(join(stage, 'ink', 'csl'), { recursive: true });
        await copyFile(t, join(stage, 'ink', 'csl', basename(t)));
        files.push(`ink/csl/${basename(t)}`);
      }
    }

    // style prelude + lua filter so the Makefile is self-sufficient
    await mkdir(join(stage, 'ink', 'styles'), { recursive: true });
    const lua = join(process.cwd(), 'templates', 'ink-figures.lua');
    if (existsSync(lua)) {
      await copyFile(lua, join(stage, 'ink', 'ink-figures.lua'));
      files.push('ink/ink-figures.lua');
    }
    const wrap = join(process.cwd(), 'templates', 'ink-wrap.typ');
    if (existsSync(wrap)) {
      await copyFile(wrap, join(stage, 'ink', 'ink-wrap.typ'));
      files.push('ink/ink-wrap.typ');
    }
    const style = frontmatterStyle(md);
    const prelude = join(process.cwd(), 'templates', 'styles', `${style}.typ`);
    if (style && existsSync(prelude)) {
      await copyFile(prelude, join(stage, 'ink', 'styles', `${style}.typ`));
      files.push(`ink/styles/${style}.typ`);
    }
    // Yale 2024 so the style prelude's font resolves on the recipient's box
    try {
      const { readdir } = await import('node:fs/promises');
      const fontDir = join(process.cwd(), 'public', 'fonts');
      const yale = (await readdir(fontDir)).filter((f) => /^Yale2024-.*\.otf$/i.test(f));
      if (yale.length > 0) {
        await mkdir(join(stage, 'ink', 'fonts'), { recursive: true });
        for (const f of yale) {
          await copyFile(join(fontDir, f), join(stage, 'ink', 'fonts', f));
          files.push(`ink/fonts/${f}`);
        }
      }
    } catch {
      /* fonts are optional; typst falls back with a warning */
    }
    await writeFile(join(stage, 'Makefile'), MAKEFILE);
    files.push('Makefile');

    const out = join(docDir, `${stem}-bundle.tar.gz`);
    await rm(out, { force: true });
    await run('tar', ['-czf', out, '-C', stage, '.']);
    return { ok: true, out, files, missing };
  } catch (e) {
    const err = e as { message?: string; stderr?: string };
    return { ok: false, errors: `${err.message ?? String(e)}\n${err.stderr ?? ''}`.slice(0, 2000) };
  } finally {
    await rm(join(docDir, '.ink-bundle'), { recursive: true, force: true }).catch(() => {});
  }
}
