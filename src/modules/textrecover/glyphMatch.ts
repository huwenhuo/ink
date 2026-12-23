import { loadPath } from '../../core/edit/pathdata';

/**
 * Pure glyph recognition for text->path recovery: flatten path outlines to
 * polylines, group contours into glyphs (holes + multi-stroke characters),
 * rasterize to a bitmap by nonzero winding, and score IoU against font
 * glyph bitmaps. No DOM — unit-testable and reusable by the test suite.
 */

export interface Pt {
  x: number;
  y: number;
}

const FLAT_STEPS = 8;

/** Path `d` -> closed polylines (one per subpath), cubics/quads flattened. */
export function contoursFromPath(d: string): Pt[][] {
  const contours: Pt[][] = [];
  let cur: Pt[] = [];
  let x = 0;
  let y = 0;
  const close = () => {
    if (cur.length > 2) {
      const f = cur[0];
      const l = cur[cur.length - 1];
      if (f.x !== l.x || f.y !== l.y) cur.push({ ...f });
      contours.push(cur);
    }
    cur = [];
  };
  for (const { cmd, args } of loadPath(d)) {
    switch (cmd) {
      case 'M':
        close();
        x = args[0];
        y = args[1];
        cur = [{ x, y }];
        break;
      case 'L':
        x = args[0];
        y = args[1];
        cur.push({ x, y });
        break;
      case 'H':
        x = args[0];
        cur.push({ x, y });
        break;
      case 'V':
        y = args[0];
        cur.push({ x, y });
        break;
      case 'C': {
        const [x1, y1, x2, y2, x3, y3] = args;
        for (let i = 1; i <= FLAT_STEPS; i++) {
          const t = i / FLAT_STEPS;
          const mt = 1 - t;
          cur.push({
            x: mt ** 3 * x + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t ** 3 * x3,
            y: mt ** 3 * y + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t ** 3 * y3,
          });
        }
        x = x3;
        y = y3;
        break;
      }
      case 'Q': {
        const [cx, cy, x2, y2] = args;
        for (let i = 1; i <= FLAT_STEPS; i++) {
          const t = i / FLAT_STEPS;
          const mt = 1 - t;
          cur.push({
            x: mt * mt * x + 2 * mt * t * cx + t * t * x2,
            y: mt * mt * y + 2 * mt * t * cy + t * t * y2,
          });
        }
        x = x2;
        y = y2;
        break;
      }
      case 'A': // arcs: chord approximation (rare in plot text)
        x = args[5];
        y = args[6];
        cur.push({ x, y });
        break;
      case 'Z':
        close();
        break;
    }
  }
  close();
  return contours;
}

export interface Bbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function contoursBbox(cs: Pt[][]): Bbox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of cs) {
    for (const p of c) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  return { x0, y0, x1, y1 };
}

function unionBox(a: Bbox, b: Bbox): Bbox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/**
 * Group contours into glyphs. Pass 1: bbox containment, big contours first —
 * holes ('o' counter, 'B' bowls) land inside their outer contour. x-gap
 * merging is NOT usable: kerned digits sit closer than any safe gap
 * tolerance. Pass 2: merge groups whose x ranges overlap by >50 % of the
 * narrower width — stacked strokes ('=', 'i' dot, '!') that containment
 * alone leaves split. Adjacent glyphs never overlap in x (side bearings).
 */
export function groupGlyphs(contours: Pt[][]): Pt[][][] {
  const items = contours
    .map((c) => ({ cs: [c], b: contoursBbox([c]) }))
    .sort((a, b) => (b.b.x1 - b.b.x0) * (b.b.y1 - b.b.y0) - (a.b.x1 - a.b.x0) * (a.b.y1 - a.b.y0));
  const glyphs = items.map((it) => ({ cs: it.cs, b: it.b }));
  const kept: { cs: Pt[][]; b: Bbox }[] = [];
  for (const g of glyphs) {
    const host = kept.find(
      (k) => g.b.x0 >= k.b.x0 - 1 && g.b.y0 >= k.b.y0 - 1 && g.b.x1 <= k.b.x1 + 1 && g.b.y1 <= k.b.y1 + 1,
    );
    if (host) {
      host.cs.push(...g.cs);
      host.b = unionBox(host.b, g.b);
    } else {
      kept.push(g);
    }
  }
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < kept.length; i++) {
      for (let j = i + 1; j < kept.length; j++) {
        const ov = Math.min(kept[i].b.x1, kept[j].b.x1) - Math.max(kept[i].b.x0, kept[j].b.x0);
        const narrow = Math.min(kept[i].b.x1 - kept[i].b.x0, kept[j].b.x1 - kept[j].b.x0);
        if (narrow > 0 && ov > 0.5 * narrow) {
          kept[i].cs.push(...kept[j].cs);
          kept[i].b = unionBox(kept[i].b, kept[j].b);
          kept.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  kept.sort((a, b) => a.b.x0 - b.b.x0);
  return kept.map((g) => g.cs);
}

function winding(cs: Pt[][], px: number, py: number): number {
  let wn = 0;
  for (const c of cs) {
    for (let i = 0; i + 1 < c.length; i++) {
      const [p1, p2] = [c[i], c[i + 1]];
      if (p1.y <= py) {
        if (p2.y > py && (p2.x - p1.x) * (py - p1.y) - (px - p1.x) * (p2.y - p1.y) > 0) wn++;
      } else if (p2.y <= py && (p2.x - p1.x) * (py - p1.y) - (px - p1.x) * (p2.y - p1.y) < 0) {
        wn--;
      }
    }
  }
  return wn;
}

export const GRID = 20;

/**
 * Rasterize glyph contours to a GRID×GRID bitmask: bbox scaled by its max
 * dimension and centered in the window (same normalization for fonts and
 * paths, so matching is scale/position invariant).
 */
export function glyphBitmap(cs: Pt[][], grid = GRID): bigint | null {
  const b = contoursBbox(cs);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const s = Math.max(w, h) || 1;
  const ox = b.x0 - (s - w) / 2;
  const oy = b.y0 - (s - h) / 2;
  let bits = 0n;
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const px = ox + ((gx + 0.5) / grid) * s;
      const py = oy + ((gy + 0.5) / grid) * s;
      if (winding(cs, px, py) !== 0) bits |= 1n << BigInt(gy * grid + gx);
    }
  }
  return bits;
}

const POP16 = new Uint8Array(1 << 16).map((_, i) => {
  let n = 0;
  let x = i;
  while (x) {
    n += x & 1;
    x >>= 1;
  }
  return n;
});

function popcount(x: bigint): number {
  let n = 0;
  while (x) {
    n += POP16[Number(x & 0xffffn)];
    x >>= 16n;
  }
  return n;
}

export function bitmapIoU(a: bigint, b: bigint): number {
  const union = popcount(a | b);
  return union ? popcount(a & b) / union : 0;
}

export interface GlyphMatch {
  ch: string;
  font: string;
  score: number;
}

/** Best characters for one glyph bitmap across prebuilt font tables. */
export function matchGlyph(
  bits: bigint,
  fonts: { name: string; glyphs: Map<string, bigint> }[],
  top = 3,
): GlyphMatch[] {
  const out: GlyphMatch[] = [];
  for (const f of fonts) {
    for (const [ch, fb] of f.glyphs) out.push({ ch, font: f.name, score: bitmapIoU(bits, fb) });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, top);
}
