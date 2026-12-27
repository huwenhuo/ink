import type { DocumentModel } from '../../core/doc/DocumentModel';
import type { History } from '../../core/history/History';
import { snapshotTransaction } from '../../core/history/snapshots';
import type { Selection } from '../../core/edit/Selection';
import {
  listHandles,
  loadPath,
  serializePath,
  setHandle,
  type NodeHandle,
  type PathCmd,
} from '../../core/edit/pathdata';
import { isStrokeOnly, nearestStrokePath } from '../../core/edit/hitTol';
import { isGraphics } from '../../core/view/bboxes';
import type { Overlay, NodeChrome } from '../../core/view/Overlay';
import type { Stage } from '../../core/view/Stage';
import type { Viewport } from '../../core/view/Viewport';

/**
 * Path node editing (the Inkscape "N" tool): select a <path>, a group, or a
 * multi-selection and drag the anchor/control markers. `d` is parsed to
 * absolute commands on entry and rewritten live during drags — one undo
 * entry per drag. Sanctioned exception to the transform-only rule: node
 * editing is geometry by definition.
 *
 * PDF-imported figures (R -> PDF -> Inkscape) shatter every polyline into
 * separate 2-point segments, so double-clicking a stroke-only path chains
 * together all same-stroke segments whose ENDPOINTS touch and links their
 * shared joints: one handle per data point, dragging it moves every
 * segment meeting there — the curve bends as one. Chaining stops at
 * junctions where 3+ segments meet (spider arms sharing a center), so
 * neighbouring curves stay separate.
 */

const MAX_HANDLES = 3000;
const MAX_CHAIN = 200;

interface PathState {
  el: SVGPathElement;
  cmds: PathCmd[];
}

/** One draggable marker: path state + handle spec + per-path index (live redraw). */
interface HandleRef {
  st: PathState;
  h: NodeHandle;
  i: number;
  /** Shared-joint key (chain mode); handles with equal joints drag together. */
  joint: string | null;
}

export interface NodeModuleDeps {
  doc: DocumentModel;
  stage: Stage;
  viewport: Viewport;
  selection: Selection;
  overlay: Overlay;
  history: History;
  onDocChanged: () => void;
  status: (text: string) => void;
}

export class NodeModule {
  private states: PathState[] = [];
  private owns = new Set<Element>();
  private base: HandleRef[] = [];
  private dragGroup: HandleRef[] = [];
  private dragIdx = -1;
  private commit: ((commit?: boolean) => void) | null = null;

  constructor(private deps: NodeModuleDeps) {}

  get active(): boolean {
    return this.states.length > 0;
  }

  get dragging(): boolean {
    return this.dragIdx >= 0;
  }

  toggle(): void {
    if (this.active) {
      this.exit();
      return;
    }
    this.enter(this.collectPaths(this.deps.selection.elements), false);
  }

  /** Double-click a <path> jumps straight into node editing (Inkscape habit). */
  enterOnDblClick(e: MouseEvent): boolean {
    const svg = this.deps.doc.svg;
    if (!svg) return false;
    // Prefer the nearest line within tolerance — 1-px curves are almost
    // never hit exactly and the filled panel background answers instead.
    let hit: SVGPathElement | null = nearestStrokePath(svg, e.clientX, e.clientY, 6);
    if (!hit) {
      let el: Element | null = e.target as Element | null;
      while (el && el !== svg && el.tagName !== 'path') {
        if (isGraphics(el)) return false; // a non-path graphic was the actual hit
        el = el.parentElement;
      }
      if (!el || el === svg || !el.hasAttribute('d')) return false;
      hit = el as SVGPathElement;
    }
    e.preventDefault();
    if (this.active && this.owns.has(hit)) return true;
    const chain = this.buildChain(hit);
    this.exit();
    this.deps.selection.set([hit, ...chain.filter((p) => p !== hit)], hit);
    this.enter(chain, chain.length > 1);
    return true;
  }

  /** Exit when the edited paths are no longer the selection. */
  syncSelection(): void {
    if (!this.active) return;
    const p = this.deps.selection.primary;
    if (!p || !this.owns.has(p)) this.exit();
  }

  /** Call on viewport/selection/doc changes while active. */
  sync(): void {
    if (!this.active) return;
    if (this.states.some((st) => !st.el.isConnected)) {
      this.exit();
      return;
    }
    this.redraw();
  }

  exit(): void {
    if (!this.active) return;
    this.states = [];
    this.owns.clear();
    this.base = [];
    this.dragGroup = [];
    this.dragIdx = -1;
    this.commit?.(false);
    this.commit = null;
    this.deps.overlay.hideResizeHandles = false;
    this.deps.overlay.clearNodes();
    this.deps.overlay.drawSelection(this.deps.selection, this.deps.stage);
  }

  redraw(): void {
    if (!this.active) return;
    const stageRect = this.deps.stage.root.getBoundingClientRect();
    const live = new Map<PathState, NodeHandle[]>();
    for (const st of this.states) live.set(st, listHandles(st.cmds));
    const items: NodeChrome[] = [];
    for (const ref of this.base) {
      const ctm = ref.st.el.getScreenCTM();
      const hs = live.get(ref.st)!;
      const h = hs[ref.i];
      const toStage = (x: number, y: number) => {
        if (!ctm) return { x: -9999, y: -9999 }; // keep data-node indices aligned
        const p = new DOMPoint(x, y).matrixTransform(ctm);
        return { x: p.x - stageRect.left, y: p.y - stageRect.top };
      };
      const at = toStage(h.x, h.y);
      const chrome: NodeChrome = { kind: h.kind, x: at.x, y: at.y };
      if (h.kind === 'ctrl' && h.anchorA !== undefined) {
        const anchor = hs.find((o) => o.cmd === h.cmd && o.a === h.anchorA && o.kind === 'anchor');
        if (anchor) chrome.link = toStage(anchor.x, anchor.y);
      }
      items.push(chrome);
    }
    this.deps.overlay.drawNodes(items);
  }

  /** App routes pointerdown here first; claims clicks on node markers. */
  tryStart(e: PointerEvent): boolean {
    if (!this.active) return false;
    const marker = (e.target as Element | null)?.closest?.('.ov-node');
    const idx = marker ? Number.parseInt(marker.getAttribute('data-node') ?? '-1', 10) : -1;
    if (!Number.isFinite(idx) || idx < 0 || idx >= this.base.length) return false;
    const ref = this.base[idx];
    this.dragIdx = idx;
    this.dragGroup = ref.joint ? this.base.filter((r) => r.joint === ref.joint) : [ref];
    this.commit = snapshotTransaction(this.deps.history, this.deps.doc.svg!, 'edit path');
    return true;
  }

  onPointerMove(e: PointerEvent): void {
    if (!this.active || this.dragIdx < 0) return;
    for (const ref of this.dragGroup) {
      const ctm = ref.st.el.getScreenCTM();
      if (!ctm) continue;
      const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      setHandle(ref.st.cmds, ref.h, local.x, local.y);
      ref.st.el.setAttribute('d', serializePath(ref.st.cmds));
    }
    this.redraw();
  }

  onPointerUp(): void {
    if (this.dragIdx < 0) return;
    this.dragIdx = -1;
    this.dragGroup = [];
    this.commit?.(true);
    this.commit = null;
    this.deps.onDocChanged();
  }

  // ---- internals ----------------------------------------------------------

  /** Parse the given paths and show their handles. linkJoints = chain mode. */
  private enter(paths: SVGPathElement[], linkJoints: boolean): void {
    const states: PathState[] = [];
    const refs: HandleRef[] = [];
    for (const el of paths) {
      const cmds = loadPath(el.getAttribute('d') ?? '');
      const hs = listHandles(cmds);
      if (hs.length === 0) continue;
      const st: PathState = { el, cmds };
      states.push(st);
      const ctm = linkJoints ? el.getCTM() : null;
      for (let i = 0; i < hs.length; i++) {
        let joint: string | null = null;
        if (ctm && hs[i].kind === 'anchor') {
          const r = new DOMPoint(hs[i].x, hs[i].y).matrixTransform(ctm);
          joint = `${Math.round(r.x * 2)},${Math.round(r.y * 2)}`; // 0.5-unit buckets
        }
        refs.push({ st, h: hs[i], i, joint });
        if (refs.length > MAX_HANDLES) {
          this.deps.status(`Too many nodes (${refs.length}+) — select fewer objects to edit nodes`);
          return;
        }
      }
    }
    if (states.length === 0) {
      const el = this.deps.selection.primary;
      this.deps.status(
        el && el.tagName === 'g'
          ? 'The selected group contains no editable <path>'
          : 'Node editing needs a <path> selected — double-click a shape to start',
      );
      return;
    }
    this.states = states;
    this.owns = new Set(states.map((s) => s.el));
    this.base = refs;
    this.deps.overlay.hideResizeHandles = true;
    this.deps.overlay.drawSelection(this.deps.selection, this.deps.stage);
    this.redraw();
    if (linkJoints) {
      const joints = new Set(refs.map((r) => r.joint).filter((j): j is string => j !== null));
      this.deps.status(
        `Curve: ${states.length} segments, ${joints.size} points — drag a point (N or Esc exits)`,
      );
    } else {
      this.deps.status(
        `Editing ${refs.length} nodes on ${states.length} path${states.length > 1 ? 's' : ''} — drag them (N or Esc exits)`,
      );
    }
  }

  private collectPaths(els: readonly Element[]): SVGPathElement[] {
    const out: SVGPathElement[] = [];
    const seen = new Set<Element>();
    const add = (p: Element) => {
      if (p.tagName === 'path' && p.hasAttribute('d') && !seen.has(p)) {
        seen.add(p);
        out.push(p as SVGPathElement);
      }
    };
    for (const el of els) {
      add(el);
      if (el.tagName === 'g' || el.tagName === 'svg') {
        for (const p of el.querySelectorAll('path')) add(p);
      }
    }
    return out;
  }

  /**
   * Same-stroke sibling segments whose endpoints touch the hit segment's,
   * transitively — reassembles a polyline the PDF import shattered.
   */
  private buildChain(hit: SVGPathElement): SVGPathElement[] {
    const key = this.strokeKey(hit);
    if (!key || !hit.parentElement) return [hit];
    const segs: SVGPathElement[] = [hit];
    for (const p of hit.parentElement.querySelectorAll('path')) {
      if (p !== hit && p.hasAttribute('d') && this.strokeKey(p) === key) segs.push(p);
    }
    if (segs.length < 2) return [hit];
    const endsOf = new Map<SVGPathElement, string[]>();
    const atEnd = new Map<string, SVGPathElement[]>();
    for (const p of segs) {
      const e = this.endKeys(p);
      if (!e) continue;
      endsOf.set(p, e);
      for (const k of e) (atEnd.get(k) ?? atEnd.set(k, []).get(k)!).push(p);
    }
    const chain = new Set<SVGPathElement>([hit]);
    const queue = [hit];
    while (queue.length > 0 && chain.size < MAX_CHAIN) {
      const cur = queue.shift()!;
      for (const k of endsOf.get(cur) ?? []) {
        const nbs = atEnd.get(k) ?? [];
        // A shattered polyline joint has exactly 2 segments meeting there.
        // 3+ means separate curves cross/touch (spider arms at the center)
        // — chain along each curve, not through the junction.
        if (nbs.length > 2) continue;
        for (const nb of nbs) {
          if (!chain.has(nb)) {
            chain.add(nb);
            queue.push(nb);
          }
        }
      }
    }
    return [...chain];
  }

  /** First & last anchor positions in svg-root space, quantized. */
  private endKeys(p: SVGPathElement): string[] | null {
    const ctm = p.getCTM();
    if (!ctm) return null;
    const hs = listHandles(loadPath(p.getAttribute('d') ?? '')).filter((h) => h.kind === 'anchor');
    if (hs.length < 2) return null;
    const k = (h: NodeHandle) => {
      const r = new DOMPoint(h.x, h.y).matrixTransform(ctm);
      return `${Math.round(r.x * 2)},${Math.round(r.y * 2)}`;
    };
    return [k(hs[0]), k(hs[hs.length - 1])];
  }

  /** Stroke identity: color + dash pattern (grid vs dashed cap line etc.). */
  private strokeKey(p: Element): string | null {
    if (!isStrokeOnly(p)) return null; // only stroke-only paths chain
    const style = p.getAttribute('style') ?? '';
    const stroke = /(?:^|;)\s*stroke:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? p.getAttribute('stroke');
    const dash = /(?:^|;)\s*stroke-dasharray:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? 'none';
    return `${stroke ?? ''}|${dash}`;
  }
}
