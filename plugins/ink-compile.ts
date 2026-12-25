/**
 * Document compile pipeline for the doc editor (plugins/ink-files.ts routes
 * here):  markdown -> pandoc (+citeproc, +figure lua filter) -> typst -> pdf,
 * plus page counting. The client sends its *current buffer* as the request
 * body, so preview works on unsaved text; the temp .md/.typ go next to the
 * real document (hidden dot files) so relative figure paths (../figure/...)
 * resolve unchanged.
 *
 * Toolchain paths are env-overridable with the probed cluster defaults:
 *   INK_PANDOC  (default ~/.conda/envs/py310/bin/pandoc)
 *   INK_TYPST   (default ~/repos/elisa/tools/typst-0.15.1/typst)
 *   INK_PY      (default ~/.conda/envs/py310/bin/python, needs pymupdf)
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { expandIncludes } from './ink-include';
import { parseStyle } from './ink-style';

const run = promisify(execFile);

const TIMEOUT_MS = 30_000;

/** Where a labeled figure actually landed (caption matched in the PDF). */
export interface FigurePlacement {
  label: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CompileResult {
  ok: boolean;
  pages?: number;
  errors?: string;
  /** absolute path of the produced artifact (pdf/docx) when ok */
  out?: string;
  /** pdf compiles only: page + rect per labeled figure */
  figures?: FigurePlacement[];
}

function tool(envVar: string, fallback: string): string {
  const raw = process.env[envVar] || fallback;
  return raw.startsWith('~') ? join(homedir(), raw.slice(2)) : raw;
}

const pandocBin = () => tool('INK_PANDOC', '~/.conda/envs/py310/bin/pandoc');
export const typstBin = () => tool('INK_TYPST', '~/repos/elisa/tools/typst-0.15.1/typst');
export const pythonBin = () => tool('INK_PY', '~/.conda/envs/py310/bin/python');

/** `style: nature` in the leading YAML frontmatter block, else ''. */
export function frontmatterStyle(md: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return '';
  const s = /^\s*style:\s*([A-Za-z0-9_-]+)\s*$/m.exec(m[1]);
  return s ? s[1] : '';
}

/** Any `name: value` from the leading frontmatter block, else ''. */
export function frontmatterValue(md: string, name: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return '';
  const p = new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, 'm').exec(m[1]);
  return p ? p[1].replace(/^["']|["']$/g, '') : '';
}

/** `pages-max: N` in frontmatter, else 0 (no budget). */
export function frontmatterPagesMax(md: string): number {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return 0;
  const p = /^\s*pages-max:\s*(\d+)\s*$/m.exec(m[1]);
  return p ? Number(p[1]) : 0;
}

function templatesDir(): string {
  return join(process.cwd(), 'templates');
}

async function pageCount(pdf: string): Promise<number | undefined> {
  try {
    const { stdout } = await run(
      pythonBin(),
      ['-I', '-c', 'import pymupdf,sys; print(pymupdf.open(sys.argv[1]).page_count)', pdf],
      { timeout: TIMEOUT_MS },
    );
    return Number(stdout.trim()) || undefined;
  } catch {
    return undefined; // page count is best-effort; the PDF is still valid
  }
}

/** One compile at a time per document: compiles for the same path chain. */
const inflight = new Map<string, Promise<CompileResult>>();

export type DocTarget = 'pdf' | 'docx' | 'pptx';

/**
 * docx/pptx args: NO ink-figures.lua — its #grid RawBlocks are typst-only
 * and the Office writers would drop the figures entirely; without the
 * filter images pass through as native (full-width) pictures.
 */
function officeArgs(tmpMd: string, tdir: string, docDir: string, to: 'docx' | 'pptx', out: string): string[] {
  return [tmpMd, '--citeproc', '--data-dir', tdir, '--resource-path', docDir, '-t', to, '-o', out];
}

export function compileDoc(path: string, mdText: string, to: DocTarget, final = false): Promise<CompileResult> {
  const key = `${resolve(path)}#${to}`;
  const prev = inflight.get(key) ?? Promise.resolve({ ok: true } as CompileResult);
  const next = prev.then(() => doCompile(path, mdText, to, final), () => doCompile(path, mdText, to, final));
  inflight.set(key, next);
  void next.finally(() => {
    if (inflight.get(key) === next) inflight.delete(key);
  });
  return next;
}

async function doCompile(path: string, mdText: string, to: DocTarget, final: boolean): Promise<CompileResult> {
  const docPath = resolve(path);
  const docDir = dirname(docPath);
  const stem = basename(docPath, extname(docPath));
  const tmpMd = join(docDir, `.ink-${stem}.md`);
  const tmpTyp = join(docDir, `.ink-${stem}.typ`);
  const buildDir = join(docDir, '.ink-build');
  const tdir = templatesDir();
  try {
    // expand !INCLUDE[...] against the doc's folder; same roots as the file
    // API (repo cwd + INK_FILE_ROOTS) — duplicated small check to avoid a
    // circular import with ink-files
    const roots = [process.cwd(), ...(process.env.INK_FILE_ROOTS ?? '').split(':').filter(Boolean)];
    mdText = await expandIncludes(mdText, docDir, async (p) => {
      if (!roots.some((r) => p === r || p.startsWith(r + sep))) throw new Error('outside allowed roots');
      return readFile(p, 'utf8');
    });
    await writeFile(tmpMd, mdText, 'utf8');

    // document stylesheet (`stylesheet: x.style` in frontmatter, resolved
    // next to the doc): typst rules go into the head below, figure defaults
    // into the lua filter's env (inline braces still win over both)
    let styleHead = '';
    const figEnv: Record<string, string> = {};
    const sheet = frontmatterValue(mdText, 'stylesheet');
    if (sheet) {
      const sheetPath = resolve(docDir, sheet);
      if (!roots.some((r) => sheetPath === r || sheetPath.startsWith(r + sep))) {
        return { ok: false, errors: `stylesheet "${sheet}": outside allowed roots` };
      }
      let st;
      try {
        st = parseStyle(await readFile(sheetPath, 'utf8'));
      } catch {
        return { ok: false, errors: `stylesheet "${sheet}": not found next to the document` };
      }
      if (!st.ok) return { ok: false, errors: st.errors.join('\n') };
      styleHead = st.typst;
      if (st.figureDefaults.width) figEnv.INK_FIG_WIDTH = st.figureDefaults.width;
      if (st.figureDefaults.placement) figEnv.INK_FIG_PLACEMENT = st.figureDefaults.placement;
      // L1 layout mode: figure#label rules, `label=at=width;…` (lua-friendly)
      const layout = Object.entries(st.objectLayouts)
        .map(([label, l]) => `${label}=${l.at ?? ''}=${l.width ?? ''}`)
        .join(';');
      if (layout) figEnv.INK_FIG_LAYOUT = layout;
    }

    // 1. markdown -> typst/docx/pptx (citeproc resolves [@keys] against the
    //    frontmatter bibliography; cwd=docDir so relative bib/figure paths
    //    resolve)
    if (to === 'docx' || to === 'pptx') {
      const outOffice = join(docDir, 'pdf_files', `${stem}.${to}`);
      await mkdir(dirname(outOffice), { recursive: true });
      try {
        await run(pandocBin(), officeArgs(tmpMd, tdir, docDir, to, outOffice), { cwd: docDir, timeout: TIMEOUT_MS });
      } catch (e) {
        return { ok: false, errors: execErr(e) };
      }
      // Word wraps text around a figure only for anchored (floating) drawings
      // and has no figure numbering for pandoc's captions. Best-effort:
      // float placement= figures and number every "Figure N." caption.
      if (to === 'docx') {
        try {
          await run('python3', [join(process.cwd(), 'scripts', 'docx_wrap.py'), outOffice, docPath], {
            cwd: docDir,
            timeout: 30000,
          });
        } catch {
          /* export stays valid; figures just stay full-width inline */
        }
      }
      return { ok: true, out: outOffice };
    }
    const pandocArgs = [
      tmpMd,
      '--citeproc',
      '--lua-filter',
      join(tdir, 'ink-figures.lua'),
      '--data-dir',
      tdir,
      '--resource-path',
      docDir,
      '-t',
      'typst',
      '-o',
      tmpTyp,
    ];
    // the lua filter writes the figure manifest here; ink_figloc.py matches
    // it back against the PDF so the UI can say which page each figure is on
    await mkdir(buildDir, { recursive: true });
    const manifest = join(buildDir, `${stem}.figmanifest`);
    figEnv.INK_FIG_MANIFEST = manifest;
    try {
      await run(pandocBin(), pandocArgs, { cwd: docDir, timeout: TIMEOUT_MS, env: { ...process.env, ...figEnv } });
    } catch (e) {
      return { ok: false, errors: execErr(e) };
    }

    // 2. prepend the style prelude + fit-solver overrides (set rules apply
    //    to everything after them; the prelude's #show rules still win)
    let typ = await readFile(tmpTyp, 'utf8');
    let head = '';
    // placement=left/right figures call #ink-wrap (vendored wrap-it) —
    // inline its definitions ahead of the body (same pattern as the prelude)
    if (/#ink-wrap\(/.test(typ)) {
      const wrapDefs = join(tdir, 'ink-wrap.typ');
      if (existsSync(wrapDefs)) head += (await readFile(wrapDefs, 'utf8')) + '\n';
    }
    const style = frontmatterStyle(mdText);
    if (style) {
      const prelude = join(tdir, 'styles', `${style}.typ`);
      if (existsSync(prelude)) head += (await readFile(prelude, 'utf8')) + '\n';
      // @fig:x references render as "Figure 1" (typst supplement)
      head += '#set figure(supplement: [Figure])\n';
    }
    // typst refuses @sec refs on unnumbered headings; opt in to numbering
    // only when the document actually references a section
    if (/#sec:[\w.-]+/.test(mdText)) head += '#set heading(numbering: "1.1 ")\n';
    const margins = frontmatterValue(mdText, 'margins');
    if (margins) head += `#set page(margin: ${margins})\n`;
    const fontPt = frontmatterValue(mdText, 'font-size');
    if (fontPt) head += `#set text(size: ${fontPt})\n`;
    // stylesheet rules last: they win over the preset and the frontmatter
    // margin/font-size shorthands (later set/show rules take precedence)
    head += styleHead;
    if (head) typ = head + '\n' + typ;
    await writeFile(tmpTyp, typ, 'utf8');

    // 3. typst -> pdf; --root must cover figure paths that climb above docDir
    const outPdf = join(buildDir, `${stem}.pdf`);
    try {
      await run(
        typstBin(),
        ['compile', tmpTyp, outPdf, '--root', compileRoot(docDir), '--font-path', join(process.cwd(), 'public', 'fonts')],
        { timeout: TIMEOUT_MS },
      );
    } catch (e) {
      return { ok: false, errors: execErr(e) };
    }

    if (final) {
      const outDir = join(docDir, 'pdf_files');
      await mkdir(outDir, { recursive: true });
      const { copyFile } = await import('node:fs/promises');
      await copyFile(outPdf, join(outDir, `${stem}.pdf`));
    }

    // best-effort: where did the labeled figures actually land?
    let figures: FigurePlacement[] | undefined;
    try {
      const { stdout } = await run(
        pythonBin(),
        ['-I', join(process.cwd(), 'scripts', 'ink_figloc.py'), outPdf, manifest],
        { timeout: 20_000 },
      );
      figures = JSON.parse(stdout) as FigurePlacement[];
    } catch {
      /* placement reporting is extra; never fails a compile */
    }

    return { ok: true, pages: await pageCount(outPdf), out: outPdf, figures };
  } finally {
    await rm(tmpMd, { force: true }).catch(() => {});
    await rm(tmpTyp, { force: true }).catch(() => {});
  }
}

/** Nearest allowed root containing docDir, so ../figure/ stays inside --root. */
export function compileRoot(docDir: string): string {
  const roots = [process.cwd(), ...(process.env.INK_FILE_ROOTS ?? '').split(':').filter(Boolean)].map((r) => resolve(r));
  let best = '/';
  for (const r of roots) if (docDir === r || docDir.startsWith(r + '/')) {
    if (r.length > best.length) best = r;
  }
  return best;
}

function execErr(e: unknown): string {
  const err = e as { stderr?: string; message?: string };
  return (err.stderr || err.message || String(e)).trim().slice(0, 4000);
}
