import { listHandles, loadPath } from './pathdata';

/** fill:none + a real stroke: a line-like path (curve, gridline, border). */
export function isStrokeOnly(p: Element): boolean {
  const style = p.getAttribute('style') ?? '';
  const fill = /(?:^|;)\s*fill:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? p.getAttribute('fill');
  if (fill !== 'none') return false;
  const stroke = /(?:^|;)\s*stroke:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? p.getAttribute('stroke');
  return !!stroke && stroke !== 'none';
}

/**
 * Nearest stroke-only path whose anchor polyline passes within maxPx of a
 * client point. 1-px plot lines are nearly impossible to click exactly, and
 * the browser only ever reports the filled panel background underneath —
 * Inkscape-style tolerance picks the line you actually aimed at.
 */
export function nearestStrokePath(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  maxPx: number,
): SVGPathElement | null {
  const paths = svg.querySelectorAll('path');
  if (paths.length > 2000) return null; // keep clicks O(small) on huge docs
  let best: SVGPathElement | null = null;
  let bestD = maxPx;
  for (const p of paths) {
    if (!p.hasAttribute('d') || !isStrokeOnly(p)) continue;
    const ctm = p.getScreenCTM();
    if (!ctm) continue;
    let b: DOMRect;
    try {
      b = p.getBBox();
    } catch {
      continue;
    }
    const a = new DOMPoint(b.x, b.y).matrixTransform(ctm);
    const c = new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(ctm);
    if (
      clientX < Math.min(a.x, c.x) - maxPx ||
      clientX > Math.max(a.x, c.x) + maxPx ||
      clientY < Math.min(a.y, c.y) - maxPx ||
      clientY > Math.max(a.y, c.y) + maxPx
    ) {
      continue; // bbox reject before parsing d
    }
    const pts = listHandles(loadPath(p.getAttribute('d') ?? ''))
      .filter((h) => h.kind === 'anchor')
      .map((h) => new DOMPoint(h.x, h.y).matrixTransform(ctm));
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = distToSeg(clientX, clientY, pts[i], pts[i + 1]);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (pts.length === 1) {
      const d = Math.hypot(pts[0].x - clientX, pts[0].y - clientY);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best;
}

function distToSeg(px: number, py: number, a: DOMPoint, b: DOMPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}
