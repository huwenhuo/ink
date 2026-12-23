import type { DocumentModel } from '../../core/doc/DocumentModel';
import type { History } from '../../core/history/History';
import { snapshotTransaction } from '../../core/history/snapshots';
import type { Selection } from '../../core/edit/Selection';
import type { Stage } from '../../core/view/Stage';
import type { Viewport } from '../../core/view/Viewport';
import { stageToUser, type Point } from '../../core/view/coords';

/**
 * Shape tools: pick rect/ellipse/line, drag on the canvas to draw. The
 * element is created at the press point and resized live during the drag;
 * a click without drag gets a sensible default size. One undo entry per
 * shape. Defaults are presentation attributes (fill none, black stroke) so
 * the style panel can override them later.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export type ShapeKind = 'rect' | 'ellipse' | 'line';

export interface ShapesModuleDeps {
  doc: DocumentModel;
  stage: Stage;
  viewport: Viewport;
  selection: Selection;
  history: History;
  onDocChanged: () => void;
  status: (text: string) => void;
}

export class ShapesModule {
  private kind: ShapeKind | null = null;
  private el: Element | null = null;
  private start: Point | null = null;
  private commit: ((commit?: boolean) => void) | null = null;

  constructor(private deps: ShapesModuleDeps) {}

  get active(): boolean {
    return this.kind !== null;
  }

  /** Mid-drag (element created, pointer down). */
  get drawing(): boolean {
    return this.el !== null;
  }

  startTool(kind: ShapeKind): void {
    this.cancel();
    this.kind = kind;
    this.deps.stage.root.style.cursor = 'crosshair';
    this.deps.status(`Drag to draw a ${kind} (Esc cancels)`);
  }

  cancel(): void {
    this.discard();
    this.kind = null;
    this.deps.stage.root.style.cursor = '';
  }

  /** App routes pointerdown here while a shape tool is armed. */
  tryStart(e: PointerEvent): boolean {
    if (!this.kind || !this.deps.doc.svg || e.button !== 0) return false;
    const svg = this.deps.doc.svg;
    this.start = this.userPoint(e);
    this.commit = snapshotTransaction(this.deps.history, svg, `add ${this.kind}`);
    this.el = document.createElementNS(SVG_NS, this.kind);
    if (this.kind === 'line') {
      this.setAttrs({ x1: this.start.x, y1: this.start.y, x2: this.start.x, y2: this.start.y });
    } else {
      this.setAttrs({ x: this.start.x, y: this.start.y, width: 0, height: 0 });
      if (this.kind === 'rect') this.setAttrs({ rx: 0 });
    }
    this.el.setAttribute('fill', 'none');
    this.el.setAttribute('stroke', '#000000');
    this.el.setAttribute('stroke-width', '1.5');
    svg.append(this.el);
    this.deps.selection.set([this.el]);
    this.deps.onDocChanged();
    return true;
  }

  onPointerMove(e: PointerEvent): void {
    if (!this.el || !this.start || !this.kind) return;
    const p = this.userPoint(e);
    let { x: x0, y: y0 } = this.start;
    let dx = p.x - x0;
    let dy = p.y - y0;
    if (e.shiftKey) {
      if (this.kind === 'line') {
        // snap to 45° steps
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const r = Math.hypot(dx, dy);
        dx = r * Math.cos(a);
        dy = r * Math.sin(a);
      } else {
        const s = Math.max(Math.abs(dx), Math.abs(dy));
        dx = Math.sign(dx || 1) * s;
        dy = Math.sign(dy || 1) * s;
      }
    }
    if (this.kind === 'line') {
      this.setAttrs({ x1: x0, y1: y0, x2: x0 + dx, y2: y0 + dy });
      return;
    }
    if (this.kind === 'rect') {
      this.setAttrs({ x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), width: Math.abs(dx), height: Math.abs(dy) });
    } else {
      this.setAttrs({
        cx: x0 + dx / 2,
        cy: y0 + dy / 2,
        rx: Math.abs(dx) / 2,
        ry: Math.abs(dy) / 2,
      });
    }
  }

  onPointerUp(e: PointerEvent): void {
    if (!this.el || !this.start || !this.kind) return;
    const p = this.userPoint(e);
    const tiny = Math.hypot(p.x - this.start.x, p.y - this.start.y) < 2;
    if (tiny) {
      // click without drag: default-sized shape at the click point
      if (this.kind === 'line') this.setAttrs({ x2: this.start.x + 60, y2: this.start.y });
      else if (this.kind === 'rect') this.setAttrs({ x: this.start.x, y: this.start.y, width: 60, height: 40 });
      else this.setAttrs({ cx: this.start.x, cy: this.start.y, rx: 30, ry: 20 });
    }
    this.commit?.(true);
    this.commit = null;
    this.el = null;
    this.start = null;
    this.kind = null;
    this.deps.stage.root.style.cursor = '';
    this.deps.onDocChanged();
  }

  private discard(): void {
    if (this.el) this.el.remove();
    this.el = null;
    this.start = null;
    this.commit?.(false);
    this.commit = null;
  }

  private userPoint(e: PointerEvent): Point {
    return stageToUser(
      this.deps.stage.stagePointFrom(e.clientX, e.clientY),
      this.deps.viewport.state,
      this.deps.doc.viewBox!,
      this.deps.doc.sizePx!,
    );
  }

  private setAttrs(attrs: Record<string, number>): void {
    if (!this.el) return;
    for (const [k, v] of Object.entries(attrs)) this.el.setAttribute(k, String(+v.toFixed(2)));
  }
}
