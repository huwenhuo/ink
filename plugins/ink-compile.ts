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
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { expandIncludes } from './ink-include';
import { locateParas, type ParaLoc, type PdfLine } from './ink-paras';
import { allowedRoots } from './ink-paths';
import { parseStyle } from './ink-style';
import type { StyleResult } from './ink-style';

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
  /** pdf compiles only (P1 page editing): md block → rendered page rects,
   *  offsets into the buffer as SENT by the client (pre-include-expansion) */
  paras?: ParaLoc[];
  /** pdf compiles only: rasterized page PNGs (.ink-build, zoom 2) with the
   *  page size in pt (the client maps rect-pt onto the image as %) */
  pageImgs?: { path: string; w: number; h: number }[];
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

// rasterize every page to PNG at `zoom` (pymupdf writes PNG natively);
// argv[2] carries a {p} page-number slot; prints [{"w","h"}] page sizes in pt
const PAGES_PY = `
import json
import sys
import pymupdf
doc = pymupdf.open(sys.argv[1])
zoom = float(sys.argv[3])
dims = []
for i, pg in enumerate(doc):
    pix = pg.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
    pix.save(sys.argv[2].replace("{p}", str(i + 1)))
    dims.append({"w": pg.rect.width, "h": pg.rect.height})
print(json.dumps(dims))
`;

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
  // .catch on the finally-chained promise: it rejects with the same error as
  // `next`, and an unhandled rejection there would kill the whole server
  // (the middleware's own catch does see `next` and answers 500).
  next.finally(() => {
    if (inflight.get(key) === next) inflight.delete(key);
  }).catch(() => {});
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
  // the buffer AS SENT by the client: P1 paragraph offsets must live in this
  // space (the editor's), not the include-expanded one
  const srcMd = mdText;
  try {
    // expand !INCLUDE[...] against the doc's folder; same roots as the file API
    const roots = allowedRoots();
    mdText = await expandIncludes(mdText, docDir, async (p) => {
      if (!roots.some((r) => p === r || p.startsWith(r + sep))) throw new Error('outside allowed roots');
      return readFile(p, 'utf8');
    });
    await writeFile(tmpMd, mdText, 'utf8');

    // document stylesheet (`stylesheet: x.style` in frontmatter, resolved
    // next to the doc): typst rules go into the head below, figure defaults
    // into the lua filter's env (inline braces still win over both)
    let styleHead = '';
    let styleSrc = '';
    let objectLayouts: StyleResult['objectLayouts'] = {};
    const figEnv: Record<string, string> = {};
    const sheet = frontmatterValue(mdText, 'stylesheet');
    if (sheet) {
      const sheetPath = resolve(docDir, sheet);
      if (!roots.some((r) => sheetPath === r || sheetPath.startsWith(r + sep))) {
        return { ok: false, errors: `stylesheet "${sheet}": outside allowed roots` };
      }
      let st;
      try {
        styleSrc = await readFile(sheetPath, 'utf8');
        st = parseStyle(styleSrc);
      } catch {
        return { ok: false, errors: `stylesheet "${sheet}": not found next to the document` };
      }
      if (!st.ok) return { ok: false, errors: st.errors.join('\n') };
      styleHead = st.typst;
      objectLayouts = st.objectLayouts;
      if (st.figureDefaults.width) figEnv.INK_FIG_WIDTH = st.figureDefaults.width;
      if (st.figureDefaults.placement) figEnv.INK_FIG_PLACEMENT = st.figureDefaults.placement;
      // L1 layout mode: figure#label rules, `label=at=width[=wrap];…` (lua-friendly)
      const layout = Object.entries(st.objectLayouts)
        .map(([label, l]) => `${label}=${l.at ?? ''}=${l.width ?? ''}${l.wrap ? '=w' : ''}`)
        .join(';');
      if (layout) figEnv.INK_FIG_LAYOUT = layout;
    }
    // `title-case: off` (slides): keep the author's capitalization in slide
    // titles. Both halves of the export check this: the typst head re-issues
    // the preset's title show rule without titlecase(), and pptx_style.py
    // skips its title-casing pass.
    const titleCaseOff = /^(off|no|false)$/i.test(frontmatterValue(mdText, 'title-case'));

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
      // slides house style (24 pt Yale-blue Yale 2024 titles + title case):
      // the typst preset only styles the PDF path, so restyle the pptx too
      if (to === 'pptx') {
        try {
          const styleArgs = [join(process.cwd(), 'scripts', 'pptx_style.py'), outOffice];
          if (titleCaseOff) styleArgs.push('no-titlecase');
          await run(pythonBin(), styleArgs, {
            cwd: docDir,
            timeout: 30000,
          });
        } catch {
          /* export stays valid; titles just keep the pandoc template look */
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
    const outPdf = join(buildDir, `${stem}.pdf`);

    // one full pandoc→typst pass with the given filter env; null = ok.
    // The L2b wrap solver runs this repeatedly with different split states.
    const pass = async (env: Record<string, string>): Promise<CompileResult | null> => {
      try {
        await run(pandocBin(), pandocArgs, { cwd: docDir, timeout: TIMEOUT_MS, env: { ...process.env, ...env } });
      } catch (e) {
        return { ok: false, errors: execErr(e) };
      }
      // prepend the style prelude + fit-solver overrides (set rules apply
      // to everything after them; the prelude's #show rules still win)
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
        // `title-case: off`: the preset title-cases slide titles inside its
        // show rule, and show-rule bodies capture definition-time scope — so
        // switching it off means re-issuing that rule without titlecase(),
        // right after the preset (the stylesheet's rules still win over both)
        if (style === 'slides' && titleCaseOff) {
          head += '#show heading.where(level: 1): it => { pagebreak(weak: true); align(top + left, it.body); v(0.8em) }\n';
        }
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
      // typst -> pdf; --root must cover figure paths that climb above docDir
      try {
        await run(
          typstBin(),
          ['compile', tmpTyp, outPdf, '--root', compileRoot(docDir), '--font-path', join(process.cwd(), 'public', 'fonts')],
          { timeout: TIMEOUT_MS },
        );
      } catch (e) {
        return { ok: false, errors: execErr(e) };
      }
      return null;
    };

    type Placement = FigurePlacement & { overlap?: boolean; gap?: number };
    // where did the labeled figures land? `wrap=label` asks for that
    // figure's solver signals (overlap / gap) instead of the plain list
    const locate = async (wrapLabel?: string): Promise<Placement | Placement[]> => {
      const { stdout } = await run(
        pythonBin(),
        ['-I', join(process.cwd(), 'scripts', 'ink_figloc.py'), outPdf, manifest, ...(wrapLabel ? [`wrap=${wrapLabel}`] : [])],
        { timeout: 20_000 },
      );
      return JSON.parse(stdout) as Placement | Placement[];
    };
    const listFigures = async (): Promise<FigurePlacement[] | undefined> => {
      try {
        return (await locate()) as FigurePlacement[];
      } catch {
        return undefined; // placement reporting is extra; never fails a compile
      }
    };

    // ---- L2b: `wrap: true` on a bottom corner → text beside the figure.
    // The band pass measures each figure's height; a binary search over the
    // anchor paragraph's split word finds the largest split whose narrow
    // tail still reaches the page bottom (overlap = unsafe, monotone in the
    // split). Split points are DERIVED facts: cached in .ink-build, never
    // written into the markdown.
    // a wrap tail is "good" when it ends within ~2 lines of the figure's
    // bottom; the solver maximizes part1 under that bound. Accept a shorter
    // tail up to GAP_MAX anyway when nothing better exists — a few empty
    // lines beside the figure still beat the reserved band's full blank.
    const GAP_OK = 26;
    const GAP_MAX = 60;
    const wrapLabels = Object.entries(objectLayouts)
      .filter(([, l]) => l.wrap && /^bottom-(left|right)$/.test(l.at ?? ''))
      .map(([label]) => label);
    const wrapVal = (state: Record<string, number>) =>
      Object.entries(state)
        .map(([l, s]) => `${l}=${s}=0`)
        .join(';');
    const cachePath = join(buildDir, `${stem}.wrapcache.json`);
    const cacheKey = createHash('sha256').update(`${mdText} ${styleSrc}`).digest('hex').slice(0, 16);
    let wrapState: Record<string, number> = {};
    try {
      const c = JSON.parse(await readFile(cachePath, 'utf8')) as { key: string; wraps: Record<string, number> };
      if (c.key === cacheKey) wrapState = c.wraps ?? {};
    } catch {
      /* no cache: cold solve */
    }

    const firstEnv = { ...figEnv };
    if (wrapLabels.length && Object.keys(wrapState).length) firstEnv.INK_FIG_WRAP = wrapVal(wrapState);
    let err = await pass(firstEnv);
    if (err) return err;
    let figures = await listFigures();

    if (wrapLabels.length) {
      let done = Object.keys(wrapState).length > 0;
      if (done) {
        // warm path: verify the cached splits (no compiles); any overlap
        // or a fat gap falls through to a cold re-solve
        try {
          for (const label of wrapLabels) {
            const v = (await locate(label)) as Placement;
            if (v.overlap || (v.gap ?? 1e9) > GAP_MAX) throw new Error('stale');
          }
        } catch {
          done = false;
        }
      }
      if (!done) {
        wrapState = {};
        // measurement pass: wrap state for every label (split 0) so the
        // filter reports `ink-wrap-band <label>` for figures whose anchor
        // can never be split (absorbed by a side-wrap cell, anchored to a
        // heading…) — those skip the probe loop entirely
        const probeAll: Record<string, number> = {};
        for (const l of wrapLabels) probeAll[l] = 0;
        err = await pass({ ...figEnv, INK_FIG_WRAP: wrapVal(probeAll) });
        if (err) return err;
        figures = await listFigures();
        const typSrc = await readFile(tmpTyp, 'utf8');
        for (const label of wrapLabels) {
          if (typSrc.includes(`ink-wrap-band ${label}`)) continue;
          const band = figures?.find((f) => f.label === label);
          const words = anchorWords(mdText, label);
          if (!band || words < 8) continue; // nothing meaningful to wrap beside
          const probe = async (s: number): Promise<Placement> => {
            const e = await pass({ ...figEnv, INK_FIG_WRAP: wrapVal({ ...wrapState, [label]: s }) });
            if (e) throw new Error(e.errors);
            return (await locate(label)) as Placement;
          };
          try {
            // The figure overlays the bottom band of the page where part1
            // ends. While part1 (or the content before the paragraph) still
            // reaches into that band, its lines sit under the figure →
            // overlap. Phase 1: binary-search the first split whose landing
            // is clean.
            let lo = 0;
            let hi = words + 1;
            for (let it = 0; it < 7 && hi - lo > 1; it++) {
              const mid = (lo + hi) >> 1;
              if ((await probe(mid)).overlap) lo = mid;
              else hi = mid;
            }
            const s1 = hi;
            // Grow the split: each word moved into part1 drops part1's end
            // ~0.55pt lower but shrinks the narrow tail ~1.6pt, so the tail
            // bottom RISES and gap(s) grows monotonically. Maximize s while
            // the tail still reaches the page bottom (gap <= GAP_OK) and the
            // figure stays clean on s1's page — that packs part1 full-width
            // down to the band top instead of leaving a blank strip beside
            // the figure's upper edge.
            const page1 = (await probe(s1)).page;
            lo = s1;
            hi = words + 1;
            for (let it = 0; it < 7 && hi - lo > 1; it++) {
              const mid = (lo + hi) >> 1;
              const v = await probe(mid);
              if (v.overlap || v.page !== page1 || (v.gap ?? 1e9) > GAP_OK) hi = mid;
              else lo = mid;
            }
            for (const s of [lo, s1]) {
              const v = await probe(s);
              if (!v.overlap && (v.gap ?? 1e9) <= (s === s1 ? GAP_MAX : GAP_OK)) {
                wrapState[label] = s;
                break;
              }
            }
          } catch {
            /* solver failed (bad split, probe error): keep the safe band */
          }
        }
        if (Object.keys(wrapState).length) {
          err = await pass({ ...figEnv, INK_FIG_WRAP: wrapVal(wrapState) });
          if (err) return err;
          figures = await listFigures();
          await writeFile(cachePath, JSON.stringify({ key: cacheKey, wraps: wrapState })).catch(() => {});
        }
      }
    }

    if (final) {
      const outDir = join(docDir, 'pdf_files');
      await mkdir(outDir, { recursive: true });
      const { copyFile } = await import('node:fs/promises');
      await copyFile(outPdf, join(outDir, `${stem}.pdf`));
    }

    // P1 page editing: paragraph rects (probe + text match) and page PNGs
    // for the interactive preview. Best-effort — the PDF preview works fine
    // without them, so any failure here just omits the fields.
    let paras: ParaLoc[] | undefined;
    let pageImgs: { path: string; w: number; h: number }[] | undefined;
    try {
      const { stdout } = await run(
        pythonBin(),
        ['-I', join(process.cwd(), 'scripts', 'ink_figloc.py'), outPdf, '--lines'],
        { timeout: 20_000 },
      );
      paras = locateParas(srcMd, JSON.parse(stdout) as PdfLine[], figures ?? []);
      const { stdout: pOut } = await run(
        pythonBin(),
        ['-I', '-c', PAGES_PY, outPdf, join(buildDir, `${stem}-p{p}.png`), '2'],
        { timeout: TIMEOUT_MS },
      );
      const dims = JSON.parse(pOut) as { w: number; h: number }[];
      pageImgs = dims.map((d, i) => ({ path: join(buildDir, `${stem}-p${i + 1}.png`), w: d.w, h: d.h }));
    } catch {
      /* interactive preview is extra */
    }

    return { ok: true, pages: await pageCount(outPdf), out: outPdf, figures, paras, pageImgs };
  } finally {
    await rm(tmpMd, { force: true }).catch(() => {});
    await rm(tmpTyp, { force: true }).catch(() => {});
  }
}

/** Words in the paragraph a figure is anchored to (the blank-line block
 *  directly above its line) — the wrap solver's binary-search bound. */
function anchorWords(md: string, label: string): number {
  const lines = md.split('\n');
  const fi = lines.findIndex((l) => l.includes('![') && l.includes(`#${label}`));
  if (fi < 0) return 0;
  let j = fi - 1;
  while (j >= 0 && !lines[j].trim()) j--;
  if (j < 0 || /^\s*!\[/.test(lines[j])) return 0; // anchored to a figure/heading: no paragraph
  let start = j;
  while (start > 0 && lines[start - 1].trim()) start--;
  return lines.slice(start, j + 1).join(' ').split(/\S+/).filter(Boolean).length;
}

/**
 * Nearest allowed root containing docDir, so ../figure/ stays inside --root.
 * Both sides are realpath'd: typst canonicalizes the file it compiles, so a
 * root that only contains it *lexically* fails — a doc under a symlinked
 * folder (`ink-pageedit/inkwell` → `ink/inkwell`) is "outside" its own repo
 * root and typst answers "source file must be contained in project root".
 */
export function compileRoot(docDir: string): string {
  const dir = realPath(docDir);
  const roots = allowedRoots().map(realPath);
  let best = '/';
  for (const r of roots) if (dir === r || dir.startsWith(r + '/')) {
    if (r.length > best.length) best = r;
  }
  return best;
}

/** Canonical path, or the resolved input when realpath fails (missing dir). */
function realPath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function execErr(e: unknown): string {
  const err = e as { stderr?: string; message?: string };
  return (err.stderr || err.message || String(e)).trim().slice(0, 4000);
}
