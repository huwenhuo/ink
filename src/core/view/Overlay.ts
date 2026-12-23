import type { Selection } from '../edit/Selection';
import type { Rect } from './coords';
import type { Stage } from './Stage';

/**
 * Screen-space selection chrome: outlines + marquee, drawn in the overlay
 * svg (CSS px). Redrawn on viewport/selection/doc change — cost is O(
 * selection size), and handles need no counter-scale math.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export class Overlay {
  private outlines: SVGGElement;
  private marqueeEl: SVGRectElement;

  constructor(overlaySvg: SVGSVGElement) {
    this.outlines = document.createElementNS(SVG_NS, 'g');
    this.outlines.setAttribute('id', 'ov-outlines');
    const marquee = document.createElementNS(SVG_NS, 'rect');
    marquee.setAttribute('id', 'ov-marquee');
    marquee.setAttribute('fill', 'rgba(76,141,255,0.12)');
    marquee.setAttribute('stroke', '#4c8dff');
    marquee.setAttribute('stroke-width', '1');
    marquee.style.display = 'none';
    this.marqueeEl = marquee;
    overlaySvg.append(this.outlines, marquee);
  }

  drawSelection(selection: Selection, stage: Stage): void {
    this.outlines.replaceChildren();
    if (selection.size === 0) return;
    const stageRect = stage.root.getBoundingClientRect();
    for (const el of selection.elements) {
      const quad = this.elementQuadOnStage(el as SVGGraphicsElement, stageRect);
      if (!quad) continue;
      const poly = document.createElementNS(SVG_NS, 'polygon');
      poly.setAttribute('points', quad.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', '#4c8dff');
      poly.setAttribute('stroke-width', '1.5');
      poly.setAttribute('vector-effect', 'non-scaling-stroke');
      this.outlines.append(poly);
    }
  }

  drawMarquee(rect: Rect): void {
    const m = this.marqueeEl;
    m.style.display = '';
    m.setAttribute('x', String(Math.min(rect.x, rect.x + rect.width)));
    m.setAttribute('y', String(Math.min(rect.y, rect.y + rect.height)));
    m.setAttribute('width', String(Math.abs(rect.width)));
    m.setAttribute('height', String(Math.abs(rect.height)));
  }

  clearMarquee(): void {
    this.marqueeEl.style.display = 'none';
  }

  /** getBBox corners through getScreenCTM -> stage px AABB quad. */
  private elementQuadOnStage(
    el: SVGGraphicsElement,
    stageRect: DOMRect,
  ): { x: number; y: number }[] | null {
    try {
      const b = el.getBBox();
      if (!Number.isFinite(b.width) || (b.width === 0 && b.height === 0)) return null;
      const ctm = el.getScreenCTM();
      if (!ctm) return null;
      const corners = [
        new DOMPoint(b.x, b.y),
        new DOMPoint(b.x + b.width, b.y),
        new DOMPoint(b.x + b.width, b.y + b.height),
        new DOMPoint(b.x, b.y + b.height),
      ].map((p) => {
        const s = p.matrixTransform(ctm);
        return { x: s.x - stageRect.left, y: s.y - stageRect.top };
      });
      const xs = corners.map((p) => p.x);
      const ys = corners.map((p) => p.y);
      const x0 = Math.min(...xs);
      const y0 = Math.min(...ys);
      const x1 = Math.max(...xs);
      const y1 = Math.max(...ys);
      return [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ];
    } catch {
      return null;
    }
  }
}
