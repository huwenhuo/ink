import type { Rect } from './coords';

/**
 * Flat index of element AABBs in ROOT USER UNITS for marquee hit-testing.
 * 20k AABB tests run in well under a frame; rebuild is lazy (after edits).
 */

const GRAPHICS_TAGS = new Set([
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'image',
  'use',
]);

interface Entry {
  el: Element;
  aabb: Rect;
}

export function isGraphics(el: Element): boolean {
  return GRAPHICS_TAGS.has(el.tagName);
}

export class BboxIndex {
  private entries: Entry[] | null = null;
  private forSvg: SVGSVGElement | null = null;

  constructor(private svgProvider: () => SVGSVGElement | null) {}

  invalidate(): void {
    this.entries = null;
  }

  /** Elements whose root-user-space AABB intersects the marquee rect. */
  query(rect: Rect): Element[] {
    if (!this.svgProvider()) return [];
    this.ensure();
    const hits: Element[] = [];
    for (const { el, aabb } of this.entries!) {
      if (
        aabb.x < rect.x + rect.width &&
        aabb.x + aabb.width > rect.x &&
        aabb.y < rect.y + rect.height &&
        aabb.y + aabb.height > rect.y
      ) {
        hits.push(el);
      }
    }
    return hits;
  }

  /** Root-user-space AABB of one element (null if unmeasurable). */
  static of(el: Element): Rect | null {
    try {
      const b = (el as SVGGraphicsElement).getBBox();
      if (!Number.isFinite(b.width) || (b.width === 0 && b.height === 0)) return null;
      const ctm = (el as SVGGraphicsElement).getCTM();
      if (!ctm) return null;
      const pts = [
        new DOMPoint(b.x, b.y).matrixTransform(ctm),
        new DOMPoint(b.x + b.width, b.y).matrixTransform(ctm),
        new DOMPoint(b.x, b.y + b.height).matrixTransform(ctm),
        new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(ctm),
      ];
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    } catch {
      return null; // display:none and friends throw in some engines
    }
  }

  private ensure(): void {
    const svg = this.svgProvider();
    if (this.entries && this.forSvg === svg) return;
    if (!svg) {
      this.entries = [];
      return;
    }
    const entries: Entry[] = [];
    const walk = (parent: Element) => {
      for (const child of Array.from(parent.children)) {
        if (isGraphics(child)) {
          const aabb = BboxIndex.of(child);
          if (aabb) entries.push({ el: child, aabb });
        }
        if (child.tagName === 'g' || child.tagName === 'svg') walk(child);
      }
    };
    walk(svg);
    this.entries = entries;
    this.forSvg = svg;
  }
}
