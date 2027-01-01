/**
 * P1 page editing: map rendered PDF text lines back to markdown blocks, so
 * the page preview can put a clickable rect on every paragraph (click → the
 * editor selects its source). pandoc 3.12 exposes no source positions to lua
 * (el.pos is nil), so the mapping is recovered by TEXT MATCHING: the blocks
 * come from listAnchors (same blank-line split the client uses), the rendered
 * lines from `ink_figloc.py --lines`, and a monotonic cursor walks the lines
 * in document order matching each block's head/tail after markdown-syntax
 * stripping. Unmatched blocks are dropped — a missing rect beats a wrong one.
 *
 * Pure and DOM-free (like mdAnchors) so vitest covers it directly.
 */

import { listAnchors, type AnchorBlock } from '../src/modules/doc/mdAnchors';

/** one rendered text line, PDF points (scripts/ink_figloc.py --lines) */
export interface PdfLine {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  t: string;
}

export interface ParaRect {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** where an md block (index into listAnchors) rendered; multiple rects for
 *  page-spanning paragraphs. start/end are offsets into the compiled buffer —
 *  the same coordinate space CodeMirror selects in. */
export interface ParaLoc {
  i: number;
  kind: AnchorBlock['kind'];
  start: number;
  end: number;
  rects: ParaRect[];
  /** figure blocks: the image target as written in the md (relative to the
   *  doc's dir) — lets a page click open the figure instead of the source line */
  src?: string;
}

/** minimal FigurePlacement shape (kept local: ink-compile imports us) */
export interface FigRect {
  label: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** md-syntax stripping shared by block and line sides, then whitespace
 *  collapse. Mirrors what pandoc/typst render away: emphasis markers,
 *  links/spans keep their text, images and citation groups vanish. */
export function normalize(s: string): string {
  let t = s;
  t = t.replace(/^#{1,6}\s+/gm, ''); // heading hashes
  t = t.replace(/^[\t ]*(?:\d+[.)]|[-*+])[ \t]+/gm, ''); // list markers (rendered as glyphs/numbers)
  t = t.replace(/!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?/g, ''); // images (alt text renders nowhere)
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'); // links -> text
  t = t.replace(/\[([^\]]*)\]\{[^}]*\}/g, '$1'); // spans [x]{.cls}
  t = t.replace(/\[@[^\]]+\]/g, ''); // citation groups (citeproc text won't match)
  t = t.replace(/[@#](fig|sec|tab|eq):[\w.-]+/g, ''); // refs render as "Figure 1"
  t = t.replace(/\[\^[\w-]+\]/g, ''); // footnote refs
  t = t.replace(/[`*_~]+/g, ''); // emphasis/backtick runs
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

/** comparison key: lowercase alphanumerics only — absorbs ligatures, smart
 *  quotes, dashes, hyphenation-adjacent punctuation, table pipes, bullets. */
export function key(s: string): string {
  return normalize(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const HEAD_MAX = 28; // chars (key units) of a block's opening used to find it
const TAIL_MIN = 10; // below this the block is too short to tail-match
const LOOKAHEAD = 400; // lines searched past the cursor (includes render extra text)
const GAP_FACTOR = 1.45; // line pitch (× the doc's median pitch) that ends a paragraph

/** Median vertical pitch between consecutive same-page lines — the body
 *  leading. A jump past GAP_FACTOR× it is a paragraph gap (measured on a
 *  real doc: body 10.9 pt, paragraph gap 18.3 pt = 1.7×). */
function medianPitch(lines: PdfLine[]): number {
  const ds: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].page !== lines[i - 1].page) continue;
    const d = lines[i].y - lines[i - 1].y;
    if (d > 4 && d < 30) ds.push(d);
  }
  if (!ds.length) return 12;
  ds.sort((a, b) => a - b);
  return ds[Math.floor(ds.length / 2)];
}

function headHit(lk: string, head: string): boolean {
  // strip leading digits BOTH sides: typst heading numbering ("1.1 Methods")
  // prefixes the render, and md ref lists prefix their literal "1 " — the
  // alnum key welds it to the first word, so only a symmetric strip matches
  const b = lk.replace(/^[0-9.]+/, '');
  const h = head.replace(/^[0-9.]+/, '');
  const n = Math.min(b.length, h.length, 25);
  if (n < 6) return false;
  return b.startsWith(h.slice(0, n)) || (b.length > 10 && h.startsWith(b.slice(0, n)));
}

function unionRect(lines: PdfLine[]): ParaRect | null {
  if (!lines.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const l of lines) {
    x0 = Math.min(x0, l.x);
    y0 = Math.min(y0, l.y);
    x1 = Math.max(x1, l.x + l.w);
    y1 = Math.max(y1, l.y + l.h);
  }
  return { page: lines[0].page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Match `md`'s blocks against the rendered `lines`. `figs` (the compile's
 * FigurePlacement list) locates figure blocks by `{#label}` — their captions
 * render as "Figure N: …", which no md text equals. Unlabeled figures pair
 * with the unlabeled rects by order: the manifest and the md list figures
 * in the same (document) order.
 */
export function locateParas(md: string, lines: PdfLine[], figs: FigRect[]): ParaLoc[] {
  const anchors = listAnchors(md);
  const figByLabel = new Map(figs.map((f) => [f.label, f]));
  const unlabeledFigs = figs.filter((f) => !f.label);
  let ul = 0;
  const lineKeys = lines.map((l) => key(l.t));
  const inFigure = (l: PdfLine) =>
    figs.some((f) => f.page === l.page && l.x + l.w / 2 > f.x - 4 && l.x + l.w / 2 < f.x + f.w + 4
      && l.y + l.h / 2 > f.y - 4 && l.y + l.h / 2 < f.y + f.h + 4);

  const out: ParaLoc[] = [];
  const pitch = medianPitch(lines);
  // heads of every matchable block, so line consumption can STOP at the
  // line that starts the NEXT block (list items have no paragraph gap —
  // without this, item 1's extent swallows the whole reference list)
  const heads = anchors.map((a) =>
    a.kind === 'para' || a.kind === 'heading' ? key(md.slice(a.start, a.end)).slice(0, HEAD_MAX) : '',
  );
  const startsNextBlock = (li: number, ai: number) => {
    for (let q = ai + 1; q < Math.min(ai + 4, heads.length); q++) {
      if (heads[q].length >= 6 && headHit(lineKeys[li], heads[q])) return true;
    }
    return false;
  };
  let cursor = 0;
  for (let ai = 0; ai < anchors.length; ai++) {
    const a = anchors[ai];
    const raw = md.slice(a.start, a.end).trim();
    if (a.kind === 'figure') {
      const label = /\{#([^}\s]+)/.exec(raw)?.[1]; // pandoc ids keep the prefix: {#fig:x}
      const f = label ? figByLabel.get(label) : unlabeledFigs[ul++];
      const src = /!\[[^\]]*\]\(\s*([^)\s]+)/.exec(raw)?.[1]; // ![alt](path "title") -> path
      if (f)
        out.push({
          i: a.index,
          kind: a.kind,
          start: a.start,
          end: a.end,
          src,
          rects: [{ page: f.page, x: f.x, y: f.y, w: f.w, h: f.h }],
        });
      continue;
    }
    if (a.kind === 'other') continue;
    const k = key(raw);
    if (k.length < 6) continue; // too short to match without false positives
    const head = k.slice(0, HEAD_MAX);
    const tail = k.slice(-TAIL_MIN);
    // find the block's first line
    let i = -1;
    for (let j = cursor; j < Math.min(cursor + LOOKAHEAD, lines.length); j++) {
      if (headHit(lineKeys[j], head)) {
        i = j;
        break;
      }
    }
    if (i < 0) continue; // dropped; cursor stays for the next block
    // extent: consume lines until a paragraph gap (blank line = block
    // boundary in the render); a paragraph CONTINUING onto the next page is
    // followed only when its tail text appears near that page's top (a new
    // paragraph there would start with different text)
    let end = i;
    for (let pages = 2; pages > 0; pages--) {
      let j = end + 1;
      for (; j < lines.length && lines[j].page === lines[end].page; j++) {
        if (startsNextBlock(j, ai)) break;
        const d = lines[j].y - lines[j - 1].y;
        // too wide = paragraph gap; TIGHTER than body leading = a heading
        // sitting on its body (typst packs heading→body below normal leading)
        if (d > GAP_FACTOR * pitch || d < 0.85 * pitch) break;
        end = j;
      }
      if (j >= lines.length || lines[j].page !== lines[end].page + 1) break;
      if (k.length <= TAIL_MIN) break;
      let hit = -1;
      for (let q = j; q < Math.min(j + 4, lines.length) && lines[q].page === lines[j].page; q++) {
        if (lineKeys[q].includes(tail)) {
          hit = q;
          break;
        }
      }
      if (hit < 0) break;
      end = hit;
    }
    cursor = end + 1;
    // rects: one per page segment (page-spanning paragraph), figure-band
    // lines excluded (they belong to the figure's overlay, not the block)
    const rects: ParaRect[] = [];
    let seg: PdfLine[] = [];
    const flush = () => {
      const r = unionRect(seg);
      if (r) rects.push(r);
      seg = [];
    };
    for (const l of lines.slice(i, end + 1)) {
      if (inFigure(l)) continue;
      if (seg.length && l.page !== seg[0].page) flush();
      seg.push(l);
    }
    flush();
    if (rects.length) out.push({ i: a.index, kind: a.kind, start: a.start, end: a.end, rects });
  }
  return out;
}
