/**
 * Dev/preview-server file API powering "open by path" + live reload:
 *   GET  /ink-api/roots           -> allowed root directories
 *   GET  /ink-api/fonts           -> custom font families (from public/fonts/)
 *   GET  /ink-api/fonts.css       -> @font-face rules for those fonts
 *   GET  /ink-api/ls?path=DIR     -> {path, dirs, files[{name,size,mtimeMs}]} (.svg/.md)
 *   GET  /ink-api/stat?path=...   -> {mtimeMs, size}
 *   GET  /ink-api/file?path=...   -> file bytes (content-type by extension)
 *   POST /ink-api/file?path=...   -> write .svg/.md back
 *   POST /ink-api/compile?path=<md>&to=pdf|docx[&final=1]
 *                                 -> body = current markdown text; runs
 *                                    pandoc->typst->pdf (see ink-compile.ts),
 *                                    returns {ok, pages?, errors?, out?}
 *   POST /ink-api/fit?path=<md>&pages=N
 *                                 -> body = markdown; knob loop (ink-fit.ts)
 *                                    -> {ok, pagesBefore/After, md?, proposal}
 *   POST /ink-api/bundle?path=<md> -> tar.gz of doc+figures+bib+Makefile
 *   POST /ink-api/figure?path=<svg>[&dpi=300][&fmt=tiff|png]
 *                                 -> raster beside the svg (ink-figure.ts)
 *
 * Restricted to roots: the repo cwd plus colon-separated INK_FILE_ROOTS
 * (e.g. INK_FILE_ROOTS=/nfs/roberts/project/pi_das75/wh523). The server runs
 * as the user and is reached via port-forward, so this is the same trust
 * level as the shell — the root allowlist is defense, not a sandbox.
 */

import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, dirname, join, resolve, sep } from 'node:path';
import type { Connect, Plugin, PreviewServer, ViteDevServer } from 'vite';
import { allowedRoots, inkwellDir } from './ink-paths';
import { compileDoc } from './ink-compile';

const MAX_BYTES = 64 * 1024 * 1024;

function isAllowed(rawPath: string): boolean {
  const p = resolve(rawPath);
  return allowedRoots().some((r) => p === r || p.startsWith(r + sep));
}

/**
 * One line per compile into `<inkwell>/ink-server.log`, so "why is the
 * preview red?" is answerable by opening that file INK itself (or over
 * scp) — no terminal, no journal, works on a headless family box.
 * Bounded to ~200 KB; logging must never break a compile.
 */
async function logCompile(
  doc: string,
  to: string,
  result: { ok: boolean; errors?: string; out?: string },
): Promise<void> {
  try {
    const detail = result.ok ? result.out ?? '' : result.errors ?? '(no error text)';
    const line = `${new Date().toISOString()}  ${result.ok ? 'ok   ' : 'FAIL '}  ${to}  ${doc}  ${detail.replace(/\s+/g, ' ').slice(0, 400)}\n`;
    const file = join(inkwellDir(), 'ink-server.log');
    const prev = await readFile(file, 'utf8').catch(() => '');
    await writeFile(file, (prev.length > 200_000 ? prev.slice(-150_000) : prev) + line);
  } catch {
    // the log is a convenience, not a dependency
  }
}

/** one browser-listed directory entry (symlinks resolved by stat) */
type LsEntry = { name: string; dir: boolean; size: number; mtimeMs: number };

type MinimalResponse = {
  statusCode: number;
  setHeader(key: string, value: string): void;
  end(body?: string | Uint8Array): void;
};

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.bib': 'application/x-bibtex; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain; charset=utf-8',
};

const FONT_FORMATS: Record<string, string> = {
  ttf: 'truetype',
  otf: 'opentype',
  woff: 'woff',
  woff2: 'woff2',
  ttc: 'truetype-collection',
};

const WEIGHTS: Record<string, string> = {
  thin: '100',
  hairline: '100',
  extralight: '200',
  ultralight: '200',
  light: '300',
  regular: '400',
  normal: '400',
  medium: '500',
  semibold: '600',
  demibold: '600',
  bold: '700',
  extrabold: '800',
  ultrabold: '800',
  black: '900',
  heavy: '900',
};

/**
 * Filename-derived family -> the font's INTERNAL family name. Typst's font
 * book (doc compile, SVG text inside it) matches internal names only, so
 * `Yale2024-Regular.otf` must also be reachable as "Yale 2024" or embedded
 * figures silently fall back to the default serif in the PDF preview.
 */
const FAMILY_ALIASES: Record<string, string> = {
  Yale2024: 'Yale 2024',
};

/** `YaleFranklin-LightItalic.ttf` -> family "Yale Franklin", 300, italic. */
function fontMeta(file: string) {
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
  const base = file.replace(/\.[^.]+$/, '');
  const words = base
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const nameWords: string[] = [];
  let weight = '';
  let style = 'normal';
  for (const w of words) {
    const low = w.toLowerCase();
    if (low === 'italic' || low === 'oblique') style = 'italic';
    else if (WEIGHTS[low]) weight = WEIGHTS[low];
    else nameWords.push(w);
  }
  return {
    family: nameWords.join(' ') || base,
    weight,
    style,
    format: FONT_FORMATS[ext] ?? 'truetype',
    file,
  };
}

async function scanFonts(): Promise<ReturnType<typeof fontMeta>[]> {
  try {
    const entries = await readdir(join(process.cwd(), 'public', 'fonts'));
    return entries
      .filter((f) => /\.(ttf|otf|woff2?|ttc)$/i.test(f))
      .map((f) => fontMeta(f))
      .sort((a, b) => a.family.localeCompare(b.family));
  } catch {
    return [];
  }
}

async function handler(req: Connect.IncomingMessage, res: MinimalResponse, base: string): Promise<void> {
  const url = new URL(req.url ?? '', 'http://ink.local');
  if (url.pathname === '/ink-api/roots') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(allowedRoots()));
    return;
  }
  if (url.pathname === '/ink-api/inkwell') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(inkwellDir()));
    return;
  }
  // The open-file session, mirrored into the inkwell by the browser: the
  // same JSON localStorage holds, so opening Ink on another computer picks
  // up the same tabs. GET answers `null` until the first write.
  if (url.pathname === '/ink-api/session') {
    const file = join(inkwellDir(), 'session.json');
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString('utf8');
      try {
        JSON.parse(body);
      } catch {
        res.statusCode = 400;
        res.end('not JSON');
        return;
      }
      await writeFile(file, body);
      res.end('ok');
      return;
    }
    res.setHeader('content-type', 'application/json');
    try {
      res.end(await readFile(file, 'utf8'));
    } catch {
      res.end('null');
    }
    return;
  }
  // The files ./start.sh was launched with (it writes this file; the browser
  // asks for it on a bare ?open, so the clickable URL stays short enough to
  // survive terminal line-wrapping).
  if (url.pathname === '/ink-api/launch') {
    res.setHeader('content-type', 'application/json');
    try {
      res.end(await readFile(join(process.cwd(), '.ink-build', 'launch.json'), 'utf8'));
    } catch {
      res.end('[]');
    }
    return;
  }
  if (url.pathname === '/ink-api/fonts' || url.pathname === '/ink-api/fonts.css') {
    const faces = await scanFonts();
    if (url.pathname === '/ink-api/fonts') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify([...new Set(faces.map((f) => FAMILY_ALIASES[f.family] ?? f.family))]));
      return;
    }
    const prefix = base === '/' ? '' : base.replace(/\/+$/, '');
    const face = (family: string, m: (typeof faces)[number]) =>
      `@font-face { font-family: '${family}'; src: url('${prefix}/fonts/${encodeURIComponent(m.file)}') format('${m.format}');${m.weight ? ` font-weight: ${m.weight};` : ''} font-style: ${m.style}; }`;
    const css = faces
      .flatMap((m) => {
        const alias = FAMILY_ALIASES[m.family];
        return alias ? [face(m.family, m), face(alias, m)] : [face(m.family, m)];
      })
      .join('\n');
    res.setHeader('content-type', 'text/css');
    res.end(css);
    return;
  }
  if (url.pathname === '/ink-api/refs/doi' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const doi = String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { doi?: string }).doi ?? '');
    const { importDoi } = await import('./ink-refs');
    const result = await importDoi(doi);
    res.statusCode = result.ok ? 200 : 422;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
    return;
  }
  if (url.pathname === '/ink-api/refs/clip' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    let body: { doi?: string; pmid?: string } = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      /* fall through to the validation error below */
    }
    const { clipToLibrary } = await import('./ink-refs');
    const result = await clipToLibrary(String(body.doi ?? ''), String(body.pmid ?? ''));
    res.statusCode = result.ok ? 200 : 422;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
    return;
  }
  if (url.pathname === '/ink-api/refs/active-bib' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    let path = '';
    try {
      path = String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { path?: string }).path ?? '');
    } catch {
      /* invalid body -> empty -> rejected below */
    }
    const { setActiveBib } = await import('./ink-refs');
    const result = await setActiveBib(path);
    res.statusCode = result.ok ? 200 : 422;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
    return;
  }
  if (url.pathname === '/ink-api/refs/pubmed' && req.method === 'GET') {
    const { pubmedSearch } = await import('./ink-refs');
    const result = await pubmedSearch(url.searchParams.get('query') ?? '');
    res.statusCode = result.ok ? 200 : 422;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
    return;
  }
  if (url.pathname === '/ink-api/ask' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      action?: string;
      text?: string;
    };
    const { askModel } = await import('./ink-ask');
    const result = await askModel(body.action ?? '', body.text ?? '');
    res.statusCode = result.ok ? 200 : 422;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
    return;
  }

  const path = url.searchParams.get('path') ?? '';
  if (!path || !isAllowed(path)) {
    res.statusCode = 403;
    res.end('forbidden: path outside allowed roots (set INK_FILE_ROOTS)');
    return;
  }
  try {
    if (url.pathname === '/ink-api/ls') {
      const s = await stat(path);
      if (!s.isDirectory()) {
        res.statusCode = 400;
        res.end('not a directory');
        return;
      }
      const entries = await readdir(path, { withFileTypes: true });
      // classify with stat(), not the Dirent type: `isDirectory()` is false for
      // a symlink, which hid `inkwell` (a link into the main checkout, so a
      // worktree has no real copy of it) from the browser. Broken links
      // stat-fail and drop out.
      const infos = await Promise.all(
        entries
          .filter((e) => !e.name.startsWith('.'))
          .map(async (e) => {
            const st = await stat(join(path, e.name)).catch(() => null);
            return st ? { name: e.name, dir: st.isDirectory(), size: st.size, mtimeMs: st.mtimeMs } : null;
          }),
      );
      const live = infos.filter((i): i is LsEntry => i !== null);
      const dirs = live.filter((i) => i.dir).map((i) => i.name).sort((a, b) => a.localeCompare(b));
      const files = live
        .filter((i) => !i.dir && /\.(svg|md|bib|style|png|jpe?g|webp|csv|regions\.json|plot\.json)$/i.test(i.name))
        .map(({ name, size, mtimeMs }) => ({ name, size, mtimeMs }))
        .sort((a, b) => a.name.localeCompare(b.name));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ path: resolve(path), dirs, files }));
    } else if (url.pathname === '/ink-api/stat') {
      const s = await stat(path);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ mtimeMs: s.mtimeMs, size: s.size }));
    } else if (url.pathname === '/ink-api/file' && req.method === 'GET') {
      const s = await stat(path);
      if (s.size > MAX_BYTES) {
        res.statusCode = 413;
        res.end('file too large');
        return;
      }
      res.setHeader('content-type', MIME[extname(path).toLowerCase()] ?? 'application/octet-stream');
      res.end(await readFile(path));
    } else if (url.pathname === '/ink-api/compile' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const md = Buffer.concat(chunks).toString('utf8');
      const toParam = url.searchParams.get('to');
      const to = toParam === 'docx' || toParam === 'pptx' ? toParam : 'pdf';
      const final = url.searchParams.get('final') === '1';
      if (!/\.md$/i.test(path)) {
        res.statusCode = 400;
        res.end('compile needs a .md path');
        return;
      }
      const result = await compileDoc(path, md, to, final);
      await logCompile(path, to, result);
      res.statusCode = result.ok ? 200 : 422;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
    } else if (url.pathname === '/ink-api/fit' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const md = Buffer.concat(chunks).toString('utf8');
      const target = parseInt(url.searchParams.get('pages') ?? '2', 10);
      if (!/\.md$/i.test(path) || !(target >= 1)) {
        res.statusCode = 400;
        res.end('fit needs a .md path and pages=N');
        return;
      }
      const { fitDoc } = await import('./ink-fit');
      const result = await fitDoc(path, md, target);
      res.statusCode = result.ok ? 200 : 422;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
    } else if (url.pathname === '/ink-api/bundle' && req.method === 'POST') {
      if (!/\.md$/i.test(path)) {
        res.statusCode = 400;
        res.end('bundle needs a .md path');
        return;
      }
      const { bundleDoc } = await import('./ink-bundle');
      const result = await bundleDoc(path);
      res.statusCode = result.ok ? 200 : 422;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
    } else if (url.pathname === '/ink-api/figure' && req.method === 'POST') {
      if (!/\.svg$/i.test(path)) {
        res.statusCode = 400;
        res.end('figure export needs a .svg path');
        return;
      }
      const dpi = Math.min(1200, Math.max(72, parseInt(url.searchParams.get('dpi') ?? '300', 10) || 300));
      const fmt = url.searchParams.get('fmt') === 'png' ? 'png' : 'tiff';
      const { exportFigure } = await import('./ink-figure');
      const result = await exportFigure(path, dpi, fmt);
      res.statusCode = result.ok ? 200 : 422;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
    } else if (url.pathname === '/ink-api/file' && req.method === 'POST') {
      if (!/\.(svg|md|bib|style|csl|csv|tsv|tab)$/i.test(path)) {
        res.statusCode = 400;
        res.end('only .svg/.md/.bib/.style/.csl/.csv/.tsv/.tab writes are allowed');
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      if (body.length > MAX_BYTES) {
        res.statusCode = 413;
        res.end('payload too large');
        return;
      }
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
      res.end('ok');
    } else if (url.pathname === '/ink-api/mkdir' && req.method === 'POST') {
      // recursive, so `2027/study` works; an existing folder is not an error
      await mkdir(path, { recursive: true });
      res.end('ok');
    } else if (url.pathname === '/ink-api/rm' && req.method === 'POST') {
      // a root folder is the app's reach itself — never deletable through it
      if (allowedRoots().some((r) => resolve(path) === r)) {
        res.statusCode = 400;
        res.end('refusing to delete a root folder');
        return;
      }
      await rm(path, { recursive: true });
      res.end('ok');
    } else if (url.pathname === '/ink-api/mv' && req.method === 'POST') {
      // `to` is the full destination path (folder + name — rename is a move
      // to the same folder with a new name). Never overwrites, never moves
      // a root, and both ends must be inside the roots.
      const to = resolve(url.searchParams.get('to') ?? '');
      if (!to || !isAllowed(to)) {
        res.statusCode = 403;
        res.end('forbidden: destination outside allowed roots');
        return;
      }
      if (allowedRoots().some((r) => resolve(path) === r)) {
        res.statusCode = 400;
        res.end('refusing to move a root folder');
        return;
      }
      if (await stat(to).then(() => true, () => false)) {
        res.statusCode = 409;
        res.end(`destination exists: ${to}`);
        return;
      }
      await mkdir(dirname(to), { recursive: true });
      await rename(path, to);
      res.end('ok');
    } else if (url.pathname === '/ink-api/gel' && req.method === 'POST') {
      // body {} reruns <stem>.regions.json; {regions} saves+measures;
      // {detect:{lanes,labels,exclude,crop}} runs detection (see ink-gel.ts)
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      let body: object = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        /* empty/garbage body -> rerun existing regions */
      }
      const { gelQuant } = await import('./ink-gel');
      const result = await gelQuant(path, body as Parameters<typeof gelQuant>[1]);
      res.statusCode = result.ok ? 200 : 422;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
    } else if (url.pathname === '/ink-api/plot' && req.method === 'POST') {
      // body {spec} saves <stem>.plot.json and renders it; {} renders the
      // existing spec (or plot.py's guess) — see ink-plot.ts
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      let body: object = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        /* empty/garbage body -> render the existing spec */
      }
      const { plotRender } = await import('./ink-plot');
      const result = await plotRender(path, body as Parameters<typeof plotRender>[1]);
      res.statusCode = result.ok ? 200 : 422;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  } catch (err) {
    // JSON, always: the API clients parse the body even on failure (a
    // compile 500 must say WHY, not crash the client's r.json())
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: false, errors: String(err) }));
  }
}

function middleware(base: string): Connect.NextHandleFunction {
  const prefix = base === '/' ? '' : base.replace(/\/+$/, '');
  return (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith(`${prefix}/ink-api/`)) {
      next();
      return;
    }
    req.url = url.slice(prefix.length); // handler matches plain /ink-api/*
    handler(req, res, prefix).catch(next);
  };
}

export function inkFiles(): Plugin {
  return {
    name: 'ink-files',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(middleware(server.config.base));
    },
    configurePreviewServer(server: PreviewServer) {
      // access log: proves what the browser actually fetched and when
      server.middlewares.use((req, _res, next) => {
        console.log(`[ink] ${new Date().toISOString().slice(11, 19)} ${req.method} ${req.url} ua="${(req.headers['user-agent'] ?? '').slice(0, 60)}"`);
        next();
      });
      // HTML + assets are served by us, NOT vite, and are mount-agnostic:
      // dist may have been built with any base (a plain `npm run build`
      // bakes "/"), but the OOD proxy mounts us under /node/<host>/<port>/.
      // So we rewrite the HTML's asset refs to the prefix THIS request came
      // in on, and answer /assets/* ourselves regardless of vite's base.
      const distDir = join(server.config.root, server.config.build.outDir);
      const MIME: Record<string, string> = {
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.map': 'application/json',
        '.svg': 'image/svg+xml',
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.ttf': 'font/ttf',
        '.otf': 'font/otf',
      };
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        const base = server.config.base;
        const prefix = base === '/' ? '' : base.replace(/\/+$/, '');
        if (url === prefix || url === `${prefix}/` || url === `${prefix}/index.html`) {
          try {
            let html = readFileSync(join(distDir, 'index.html'), 'utf8');
            // any baked-in prefix ("/assets", "/node/other/5173/assets") -> ours
            html = html.replace(/(src|href)="[^"]*?assets\/([^"]+)"/g, `$1="${prefix}/assets/$2"`);
            res.setHeader('Cache-Control', 'no-store, must-revalidate');
            res.setHeader('Content-Type', 'text/html');
            res.end(html);
            return;
          } catch {
            /* dist missing — let vite answer */
          }
        }
        if (url.startsWith(`${prefix}/assets/`)) {
          const name = url.slice(prefix.length + '/assets/'.length);
          if (/^[\w.-]+$/.test(name)) {
            try {
              const data = readFileSync(join(distDir, 'assets', name));
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
              res.setHeader('Content-Type', MIME[extname(name)] ?? 'application/octet-stream');
              res.end(data);
              return;
            } catch {
              /* fall through to 404 */
            }
          }
        }
        next();
      });
      server.middlewares.use(middleware(server.config.base));
    },
  };
}
