/**
 * High-DPI figure export (journals): svg -> typst wrap (page sized to the
 * svg's own box) -> pdf -> pymupdf raster at N dpi -> TIFF/PNG written next
 * to the source as <stem>_300dpi.tif. Vector SVGs stay vector inside the
 * PDF; this is only for the "upload a 300-dpi TIFF" step of submission.
 */

import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { compileRoot, pythonBin, typstBin } from './ink-compile';

const run = promisify(execFile);
const TIMEOUT_MS = 30_000;

export interface FigureResult {
  ok: boolean;
  out?: string;
  dpi?: number;
  errors?: string;
}

const PT: Record<string, number> = { '': 1, pt: 1, px: 0.75, in: 72, cm: 28.3465, mm: 2.83465 };

/** svg width/height attrs (preferred) or viewBox -> [w pt, h pt]; null if
 *  the file has no usable size. Pure — unit-tested. */
export function svgSizePt(svg: string): [number, number] | null {
  const head = svg.slice(0, 4000); // attrs live on the <svg> tag
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0] ?? '';
  const w = /\bwidth="([\d.]+)\s*(px|pt|in|cm|mm)?"/i.exec(tag);
  const h = /\bheight="([\d.]+)\s*(px|pt|in|cm|mm)?"/i.exec(tag);
  if (w?.[1] && h?.[1]) {
    const wp = Number(w[1]) * (PT[(w[2] ?? '').toLowerCase()] ?? 1);
    const hp = Number(h[1]) * (PT[(h[2] ?? '').toLowerCase()] ?? 1);
    if (wp > 0 && hp > 0) return [wp, hp];
  }
  const vb = /\bviewBox="[\d.eE+-]+[ ,]+[\d.eE+-]+[ ,]+([\d.eE+-]+)[ ,]+([\d.eE+-]+)"/i.exec(tag);
  if (vb) {
    const vw = Number(vb[1]) * PT.px; // viewBox units are px by spec
    const vh = Number(vb[2]) * PT.px;
    if (vw > 0 && vh > 0) return [vw, vh];
  }
  return null;
}

// pymupdf rasterizes (its TIFF writer is absent in this build); PIL does
// the container: TIFF gets LZW (lossless, journal-friendly), PNG plain.
const RASTER_PY = `
import io, sys
import pymupdf
from PIL import Image
doc = pymupdf.open(sys.argv[1])
pix = doc[0].get_pixmap(dpi=int(sys.argv[3]), alpha=False)
img = Image.open(io.BytesIO(pix.tobytes("ppm")))
dpi = int(sys.argv[3])
if sys.argv[2].lower().endswith((".tif", ".tiff")):
    img.save(sys.argv[2], compression="tiff_lzw", dpi=(dpi, dpi))
else:
    img.save(sys.argv[2], dpi=(dpi, dpi))
print(img.size)
`;

/** Rasterize `svgPath` at `dpi` (300 default) to tiff|png beside it. */
export async function exportFigure(svgPath: string, dpi = 300, fmt: 'tiff' | 'png' = 'tiff'): Promise<FigureResult> {
  const dir = dirname(svgPath);
  const stem = basename(svgPath, extname(svgPath));
  const ext = fmt === 'png' ? 'png' : 'tif';
  const out = join(dir, `${stem}_${dpi}dpi.${ext}`);
  const tmpTyp = join(dir, `.ink-fig-${stem}.typ`);
  const tmpPdf = join(dir, `.ink-fig-${stem}.pdf`);
  try {
    const svg = await readFile(svgPath, 'utf8');
    const size = svgSizePt(svg);
    const page = size
      ? `width: ${size[0].toFixed(2)}pt, height: ${size[1].toFixed(2)}pt`
      : 'width: 612pt, height: 792pt';
    // typst resolves image() against the project root, not absolute paths;
    // the temp .typ lives next to the svg, so the bare filename is correct
    const esc = basename(svgPath).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    await writeFile(
      tmpTyp,
      `#set page(${page}, margin: 0pt)\n#image("${esc}", width: 100%)\n`,
      'utf8',
    );
    try {
      await run(
        typstBin(),
        ['compile', tmpTyp, tmpPdf, '--root', compileRoot(dir), '--font-path', join(process.cwd(), 'public', 'fonts')],
        { timeout: TIMEOUT_MS },
      );
    } catch (e) {
      return { ok: false, errors: execErr(e) };
    }
    try {
      await run(pythonBin(), ['-I', '-c', RASTER_PY, tmpPdf, out, String(dpi)], { timeout: TIMEOUT_MS });
    } catch (e) {
      return { ok: false, errors: execErr(e) };
    }
    return { ok: true, out, dpi };
  } catch (e) {
    return { ok: false, errors: execErr(e) };
  } finally {
    await rm(tmpTyp, { force: true }).catch(() => {});
    await rm(tmpPdf, { force: true }).catch(() => {});
  }
}

function execErr(e: unknown): string {
  const err = e as { stderr?: string; message?: string };
  return (err.stderr || err.message || String(e)).trim().slice(0, 4000);
}
