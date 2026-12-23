import type { DocumentModel } from '../doc/DocumentModel';
import { BboxIndex } from '../view/bboxes';
import type { Overlay } from '../view/Overlay';
import type { Stage } from '../view/Stage';
import type { Viewport } from '../view/Viewport';
import { stageToDoc, type Rect } from '../view/coords';
import type { History } from '../history/History';
import { snapshotTransaction } from '../history/snapshots';
import type { Selection } from './Selection';
import { IDENTITY, intoParentSpace, matrixToToken, scaleAbout, type Matrix } from './transforms';

/**
 * Bbox-handle resize. The scale is computed in root doc-px space (where the
 * handles live) and conjugated into each element's parent space, so it is
 * exact even when elements sit in differently-transformed ggplot layers.
 * Shift = uniform. No rotation/flip in v1 (scale clamped to >= 1%).
 */

export class ResizeTool {
  active = false;

  private handle = '';
  private startBBox: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private anchor = { x: 0, y: 0 };
  private origTransforms = new Map<Element, string | null>();
  private commit: ((commit?: boolean) => void) | null = null;
  private moved = false;

  constructor(
    private deps: {
      doc: DocumentModel;
      stage: Stage;
      viewport: Viewport;
      selection: Selection;
      overlay: Overlay;
      history: History;
      onDocChanged: () => void;
    },
  ) {}

  tryStart(e: PointerEvent): boolean {
    const target = e.target as Element | null;
    const handleEl = target?.closest?.('.ov-handle');
    if (!handleEl || e.button !== 0 || this.deps.selection.size === 0 || !this.deps.doc.svg) {
      return false;
    }
    const bbox = this.selectionBBoxDocPx();
    if (!bbox) return false;

    this.handle = handleEl.getAttribute('data-handle') ?? '';
    this.startBBox = bbox;
    this.anchor = oppositeAnchor(this.handle, bbox);
    this.origTransforms = new Map();
    for (const el of this.deps.selection.elements) {
      this.origTransforms.set(el, el.getAttribute('transform'));
    }
    this.commit = snapshotTransaction(this.deps.history, this.deps.doc.svg, 'resize');
    this.active = true;
    this.moved = false;
    this.deps.stage.root.setPointerCapture(e.pointerId);
    return true;
  }

  onPointerMove(e: PointerEvent): void {
    if (!this.active) return;
    const p = stageToDoc(
      this.deps.stage.stagePointFrom(e.clientX, e.clientY),
      this.deps.viewport.state,
    );
    const b = this.startBBox;
    let sx = 1;
    let sy = 1;
    if (this.handle.includes('e')) sx = (p.x - this.anchor.x) / b.width;
    if (this.handle.includes('w')) sx = (this.anchor.x - p.x) / b.width;
    if (this.handle.includes('s')) sy = (p.y - this.anchor.y) / b.height;
    if (this.handle.includes('n')) sy = (this.anchor.y - p.y) / b.height;
    if (e.shiftKey && this.handle.length === 2) {
      const u = Math.max(sx, sy);
      sx = u;
      sy = u;
    }
    sx = Math.max(0.01, sx);
    sy = Math.max(0.01, sy);
    this.moved = true;
    this.applyPreview(sx, sy);
  }

  onPointerUp(e: PointerEvent): void {
    if (!this.active) return;
    this.active = false;
    this.commit?.(this.moved);
    this.commit = null;
    if (this.moved) this.deps.onDocChanged();
    const stage = this.deps.stage.root;
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  }

  private applyPreview(sx: number, sy: number): void {
    const rootM = scaleAbout(sx, sy, this.anchor.x, this.anchor.y);
    for (const [el, orig] of this.origTransforms) {
      const parent = el.parentElement as SVGGraphicsElement | null;
      const ctm = parent?.getCTM?.() ?? null;
      const P: Matrix = ctm
        ? { a: ctm.a, b: ctm.b, c: ctm.c, d: ctm.d, e: ctm.e, f: ctm.f }
        : IDENTITY;
      const local = intoParentSpace(rootM, P) ?? rootM;
      const token = matrixToToken(local);
      if (orig) el.setAttribute('transform', `${token} ${orig}`);
      else el.setAttribute('transform', token);
    }
    this.deps.onDocChanged();
  }

  private selectionBBoxDocPx(): Rect | null {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of this.deps.selection.elements) {
      const r = BboxIndex.of(el);
      if (!r) continue;
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    }
    if (!(minX < maxX && minY < maxY)) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }
}

function oppositeAnchor(handle: string, b: Rect): { x: number; y: number } {
  const x = handle.includes('e') ? b.x : handle.includes('w') ? b.x + b.width : b.x + b.width / 2;
  const y = handle.includes('s') ? b.y : handle.includes('n') ? b.y + b.height : b.y + b.height / 2;
  return { x, y };
}
