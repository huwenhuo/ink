import type { Selection } from '../edit/Selection';
import type { Rect } from './coords';
import type { Stage } from './Stage';

/**
 * Screen-space selection chrome: outlines + marquee, drawn in the overlay
 * svg (CSS px). Redrawn on viewport/selection/doc change — cost is O(
 * selection size), and handles need no counter-scale math.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const HANDLE_SIZE = 8;
const HANDLE_CURSORS: Record<string, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};

/** One node-editor marker, in stage px (screen space). */
export interface NodeChrome {
  kind: 'anchor' | 'ctrl';
  x: number;
  y: number;
  /** ctrl handles draw a guide line from here to their anchor */
  link?: { x: number; y: number };
}

export class Overlay {
  private outlines: SVGGElement;
  private handles: SVGGElement;
  private nodesG: SVGGElement;
  private marqueeEl: SVGRectElement;
  /** Node mode suppresses the 8 resize handles (nodes own the element). */
  hideResizeHandles = false;
  /** Union bbox of the current selection, in stage px (set by drawSelection). */
  selectionRect: Rect | null = null;

  constructor(overlaySvg: SVGSVGElement) {
    this.outlines = document.createElementNS(SVG_NS, 'g');
    this.outlines.setAttribute('id', 'ov-outlines');
    this.handles = document.createElementNS(SVG_NS, 'g');
    this.handles.setAttribute('id', 'ov-handles');
    this.nodesG = document.createElementNS(SVG_NS, 'g');
    this.nodesG.setAttribute('id', 'ov-nodes');
    const marquee = document.createElementNS(SVG_NS, 'rect');
    marquee.setAttribute('id', 'ov-marquee');
    marquee.setAttribute('fill', 'rgba(76,141,255,0.12)');
    marquee.setAttribute('stroke', '#4c8dff');
    marquee.setAttribute('stroke-width', '1');
    marquee.style.display = 'none';
    this.marqueeEl = marquee;
    overlaySvg.append(this.outlines, this.handles, this.nodesG, marquee);
  }

  drawSelection(selection: Selection, stage: Stage): void {
    this.outlines.replaceChildren();
    this.handles.replaceChildren();
    this.selectionRect = null;
    if (selection.size === 0) return;
    const stageRect = stage.root.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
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
      for (const p of quad) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
    if (minX < maxX) {
      this.selectionRect = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
      if (!this.hideResizeHandles) this.drawHandles(this.selectionRect);
    }
  }

  /** Node-editor markers; index in the array == data-node attribute. */
  drawNodes(items: NodeChrome[]): void {
    this.nodesG.replaceChildren();
    for (let i = 0; i < items.length; i++) {
      const n = items[i];
      if (n.link) {
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(n.x));
        line.setAttribute('y1', String(n.y));
        line.setAttribute('x2', String(n.link.x));
        line.setAttribute('y2', String(n.link.y));
        line.setAttribute('stroke', '#e8a33d');
        line.setAttribute('stroke-width', '1');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        this.nodesG.append(line);
      }
      const size = n.kind === 'anchor' ? 7 : 6;
      const shape = document.createElementNS(SVG_NS, n.kind === 'anchor' ? 'rect' : 'circle');
      shape.setAttribute('class', 'ov-node');
      shape.dataset.node = String(i);
      if (n.kind === 'anchor') {
        shape.setAttribute('x', String(n.x - size / 2));
        shape.setAttribute('y', String(n.y - size / 2));
        shape.setAttribute('width', String(size));
        shape.setAttribute('height', String(size));
      } else {
        shape.setAttribute('cx', String(n.x));
        shape.setAttribute('cy', String(n.y));
        shape.setAttribute('r', String(size / 2));
      }
      shape.setAttribute('fill', n.kind === 'anchor' ? '#fff' : '#e8a33d');
      shape.setAttribute('stroke', n.kind === 'anchor' ? '#4c8dff' : '#7a4d00');
      shape.setAttribute('stroke-width', '1.5');
      shape.style.pointerEvents = 'all';
      shape.style.cursor = 'move';
      this.nodesG.append(shape);
    }
  }

  clearNodes(): void {
    this.nodesG.replaceChildren();
  }

  /** 8 bbox handles; the only pointer-events-enabled chrome (opt back in). */
  private drawHandles(rect: Rect): void {
    const h = HANDLE_SIZE;
    const xs = { x0: rect.x, xm: rect.x + rect.width / 2, x1: rect.x + rect.width };
    const ys = { y0: rect.y, ym: rect.y + rect.height / 2, y1: rect.y + rect.height };
    const spots: [string, number, number][] = [
      ['nw', xs.x0, ys.y0], ['n', xs.xm, ys.y0], ['ne', xs.x1, ys.y0],
      ['e', xs.x1, ys.ym], ['se', xs.x1, ys.y1], ['s', xs.xm, ys.y1],
      ['sw', xs.x0, ys.y1], ['w', xs.x0, ys.ym],
    ];
    for (const [name, cx, cy] of spots) {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('class', 'ov-handle');
      r.dataset.handle = name;
      r.setAttribute('x', String(cx - h / 2));
      r.setAttribute('y', String(cy - h / 2));
      r.setAttribute('width', String(h));
      r.setAttribute('height', String(h));
      r.setAttribute('fill', '#fff');
      r.setAttribute('stroke', '#4c8dff');
      r.setAttribute('stroke-width', '1.5');
      r.style.pointerEvents = 'all';
      r.style.cursor = HANDLE_CURSORS[name];
      this.handles.append(r);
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
