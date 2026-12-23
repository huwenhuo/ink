import { parse as parseFont, type Font as OtFont } from 'opentype.js';
import { apiUrl } from '../../core/doc/FileLink';
import type { DocumentModel } from '../../core/doc/DocumentModel';
import type { History } from '../../core/history/History';
import { snapshotTransaction } from '../../core/history/snapshots';
import { contoursBbox, contoursFromPath, glyphBitmap, groupGlyphs, matchGlyph } from './glyphMatch';

/**
 * Text recovery: PDF->Inkscape imports bake every label into outline paths.
 * This module recognizes those glyphs by bitmap IoU against bundled fonts,
 * then replaces each text-block path with a real <text> element ("Yale 2024",
 * the original transform preserved). Recognition is best-effort by design:
 * misreads are fixed with the ordinary double-click text editor afterwards.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
// Recognition candidates: Nimbus Sans is what Inkscape substitutes for the
// Helvetica base-14 fonts R's pdf() device writes, so PDF-imported plots
// match it glyph-for-glyph. Output family stays Yale 2024 (user choice).
const MATCH_FONTS = [
  'NimbusSans-Regular.otf',
  'NimbusSans-Bold.otf',
  'DejaVuSans.ttf',
  'DejaVuSans-Bold.ttf',
  'Yale2024-Regular.otf',
  'Yale2024-Bold.otf',
];
/** Internal OTF family name ("Yale 2024", not the filename "Yale2024") so
 *  typst resolves it too when the SVG is embedded in a doc PDF preview. */
const OUTPUT_FAMILY = 'Yale 2024';

const CHARS = ((): string[] => {
  const out: string[] = [' '];
  for (let c = 33; c <= 126; c++) out.push(String.fromCharCode(c));
  out.push(...[...'αβγμσΣΩΔλ–—…≈±×≥≤°′′·'.split('')]);
  return out;
})();

interface FontTable {
  name: string;
  glyphs: Map<string, bigint>;
  heights: Map<string, number>; // design height at 100px em
}

export interface TextRecoverDeps {
  doc: DocumentModel;
  history: History;
  onDocChanged: () => void;
  status: (text: string) => void;
}

export class TextRecoverModule {
  private fonts: FontTable[] | null = null;
  private loading: Promise<FontTable[]> | null = null;

  constructor(private deps: TextRecoverDeps) {}

  /** Convert every recognizable text-block path in the document. */
  async convertAll(): Promise<void> {
    const svg = this.deps.doc.svg;
    if (!svg) return;
    this.deps.status('Loading reference fonts…');
    const fonts = await this.ensureFonts();
    const candidates: SVGPathElement[] = [];
    for (const p of svg.querySelectorAll<SVGPathElement>('path')) {
      if (p.closest('defs')) continue;
      if (this.looksLikeText(p)) candidates.push(p);
    }
    if (candidates.length === 0) {
      this.deps.status('No text-shaped outline paths found');
      return;
    }
    const commit = snapshotTransaction(this.deps.history, svg, 'convert text paths');
    let done = 0;
    let uncertain = 0;
    for (const p of candidates) {
      const r = this.convertPath(p, fonts);
      if (r) {
        done++;
        if (r.lowConfidence) uncertain++;
      }
    }
    commit();
    if (done > 0) this.deps.onDocChanged();
    this.deps.status(
      `Converted ${done} text blocks to editable <text> in ${OUTPUT_FAMILY}` +
        (uncertain > 0 ? ` — ${uncertain} had uncertain glyphs; double-click to fix` : ' — double-click any text to edit'),
    );
  }

  // ---- internals ----------------------------------------------------------

  private ensureFonts(): Promise<FontTable[]> {
    if (this.fonts) return Promise.resolve(this.fonts);
    if (!this.loading) this.loading = this.loadFonts();
    return this.loading;
  }

  private async loadFonts(): Promise<FontTable[]> {
    const tables: FontTable[] = [];
    for (const file of MATCH_FONTS) {
      try {
        const res = await fetch(apiUrl(`fonts/${file}`));
        if (!res.ok) continue;
        const font: OtFont = parseFont(await res.arrayBuffer());
        const glyphs = new Map<string, bigint>();
        const heights = new Map<string, number>();
        for (const ch of CHARS) {
          const g = font.charToGlyph(ch);
          if (!g || g.index === 0) continue; // .notdef
          const cs = contoursFromCommands(g.getPath(0, 0, 100).commands);
          if (cs.length === 0) continue;
          const bits = glyphBitmap(cs);
          if (!bits) continue;
          glyphs.set(ch, bits);
          const b = contoursBbox(cs);
          heights.set(ch, b.y1 - b.y0);
        }
        tables.push({ name: file, glyphs, heights });
      } catch {
        // missing/corrupt font file: skip it, recognition uses the rest
      }
    }
    if (tables.length === 0) throw new Error('no reference fonts loaded');
    this.fonts = tables;
    return tables;
  }

  /** Filled, glyph-sized path with enough curve detail to be a text block. */
  private looksLikeText(p: SVGPathElement): boolean {
    const d = p.getAttribute('d');
    if (!d) return false;
    const style = p.getAttribute('style') ?? '';
    const fill = /(?:^|;)\s*fill:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? p.getAttribute('fill') ?? '';
    if (!fill || fill === 'none' || /^#f{6}|^#fff$|^white$/i.test(fill)) return false;
    let b: DOMRect;
    try {
      b = p.getBBox();
    } catch {
      return false;
    }
    if (b.height < 3 || b.height > 30) return false; // text-sized in local units
    const cs = contoursFromPath(d);
    const pts = cs.reduce((n, c) => n + c.length, 0);
    return cs.length > 0 && pts >= 16;
  }

  private convertPath(p: SVGPathElement, fonts: FontTable[]): { lowConfidence: boolean } | null {
    const d = p.getAttribute('d');
    if (!d) return null;
    const cs = contoursFromPath(d);
    const groups = groupGlyphs(cs);
    if (groups.length === 0) return null;
    const tables = fonts.map((f) => ({ name: f.name, glyphs: f.glyphs }));
    let text = '';
    let lowConfidence = false;
    let refHeight = 0;
    for (const g of groups) {
      const bits = glyphBitmap(g);
      if (!bits) continue;
      const best = matchGlyph(bits, tables, 1)[0];
      if (!best || best.score < 0.45) {
        text += '?';
        lowConfidence = true;
        continue;
      }
      if (best.score < 0.62) lowConfidence = true;
      text += best.ch;
      const table = fonts.find((f) => f.name === best.font) ?? fonts[0];
      refHeight = Math.max(refHeight, table.heights.get(best.ch) ?? 0);
    }
    if (text.length === 0) return null;
    const b = contoursBbox(cs);
    const localH = b.y1 - b.y0;
    // refHeight: the tallest matched glyph's design height at 100px em; the
    // same glyph sets localH, so the ratio gives the original em size.
    const fontSize = refHeight > 0 ? (100 * localH) / refHeight : localH / 0.72;
    const style = p.getAttribute('style') ?? '';
    const fill = /(?:^|;)\s*fill:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? p.getAttribute('fill') ?? '#000000';

    const textEl = document.createElementNS(SVG_NS, 'text');
    textEl.setAttribute('x', String(+b.x0.toFixed(2)));
    textEl.setAttribute('y', '0');
    textEl.setAttribute('font-size', String(+fontSize.toFixed(2)));
    textEl.setAttribute('font-family', OUTPUT_FAMILY);
    textEl.setAttribute('fill', fill);
    textEl.textContent = text;
    const g = document.createElementNS(SVG_NS, 'g');
    const tf = p.getAttribute('transform');
    if (tf) g.setAttribute('transform', tf);
    g.append(textEl);
    p.replaceWith(g);
    return { lowConfidence };
  }
}

/** opentype.js path commands (y already down) -> closed polylines. */
function contoursFromCommands(cmds: { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }[]): { x: number; y: number }[][] {
  const contours: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  const close = () => {
    if (cur.length > 2) {
      const f = cur[0];
      const l = cur[cur.length - 1];
      if (f.x !== l.x || f.y !== l.y) cur.push({ x: f.x, y: f.y });
      contours.push(cur);
    }
    cur = [];
  };
  for (const c of cmds) {
    switch (c.type) {
      case 'M':
        close();
        x = c.x!;
        y = c.y!;
        cur = [{ x, y }];
        break;
      case 'L':
        x = c.x!;
        y = c.y!;
        cur.push({ x, y });
        break;
      case 'Q': {
        for (let i = 1; i <= 8; i++) {
          const t = i / 8;
          const mt = 1 - t;
          cur.push({
            x: mt * mt * x + 2 * mt * t * c.x1! + t * t * c.x!,
            y: mt * mt * y + 2 * mt * t * c.y1! + t * t * c.y!,
          });
        }
        x = c.x!;
        y = c.y!;
        break;
      }
      case 'C': {
        for (let i = 1; i <= 8; i++) {
          const t = i / 8;
          const mt = 1 - t;
          cur.push({
            x: mt ** 3 * x + 3 * mt * mt * t * c.x1! + 3 * mt * t * t * c.x2! + t ** 3 * c.x!,
            y: mt ** 3 * y + 3 * mt * mt * t * c.y1! + 3 * mt * t * t * c.y2! + t ** 3 * c.y!,
          });
        }
        x = c.x!;
        y = c.y!;
        break;
      }
      case 'Z':
        close();
        break;
    }
  }
  close();
  return contours;
}
