import { Emitter } from '../../util/events';
import type { DocumentModel } from '../doc/DocumentModel';
import type { BboxIndex } from '../view/bboxes';
import { isGraphics } from '../view/bboxes';
import { isStrokeOnly, nearestStrokePath } from './hitTol';
import type { Overlay } from '../view/Overlay';
import type { Stage } from '../view/Stage';
import type { Viewport } from '../view/Viewport';
import { stageToDoc, stageToUser, type Point } from '../view/coords';
import type { History } from '../history/History';
import { snapshotTransaction } from '../history/snapshots';
import type { Selection } from './Selection';

/**
 * Default tool: click select (alt walks to parent group), shift toggles,
 * drag on empty = marquee, drag on selection = move, arrows nudge.
 * Tab / Shift+Tab cycle through the stack of objects under the last click
 * (the browser only ever hands clicks to the topmost one).
 * Space, middle-drag and Alt/Cmd-drag pan the figure — App owns that gesture
 * and asks this tool what is under the cursor (`hitTest`) and whether it may
 * take a pending drag over (`cancelGesture`).
 */

const DRAG_THRESHOLD_PX = 3;
/** Click tolerance for thin plot lines (screen px, Inkscape-style). */
const HIT_TOL_PX = 6;

export class SelectTool extends Emitter {
  spaceDown = false;

  private mode: 'idle' | 'pending-move' | 'moving' | 'marquee' = 'idle';
  private startStage: Point = { x: 0, y: 0 };
  private startUser: Point = { x: 0, y: 0 };
  private origTransforms = new Map<Element, string | null>();
  private marqueeAdditive = false;
  private commitMove: ((commit?: boolean) => void) | null = null;
  private moved = false;
  /** Selectable elements under the last click, topmost first. */
  private lastStack: Element[] = [];

  constructor(
    private deps: {
      doc: DocumentModel;
      stage: Stage;
      viewport: Viewport;
      selection: Selection;
      overlay: Overlay;
      bboxIndex: BboxIndex;
      history: History;
      onDocChanged: () => void;
      status: (text: string) => void;
    },
  ) {
    super();
    this.wire();
  }

  onPointerDown(e: PointerEvent): boolean {
    if (e.button !== 0 || this.spaceDown || !this.deps.doc.svg) return false;
    if ((e.target as Element | null)?.closest?.('.ov-handle')) return false; // ResizeTool's
    const { stage, selection } = this.deps;
    this.startStage = stage.stagePointFrom(e.clientX, e.clientY);
    this.startUser = this.toUser(this.startStage);
    this.moved = false;

    let hit = this.resolveTarget(e);
    // Thin 1-px lines: prefer a stroke-only path within tolerance over
    // whatever filled thing (panel background) the browser actually hit.
    const svg = this.deps.doc.svg;
    if (svg) {
      const near = nearestStrokePath(svg, e.clientX, e.clientY, HIT_TOL_PX);
      if (near && (!hit || !isStrokeOnly(hit))) hit = near;
    }
    if (hit) {
      if (!selection.contains(hit)) {
        selection.set([hit]);
      } else if (e.shiftKey) {
        selection.toggle(hit);
      }
      if (selection.contains(hit)) {
        this.mode = 'pending-move';
        this.origTransforms = new Map();
        for (const el of selection.elements) {
          this.origTransforms.set(el, el.getAttribute('transform'));
        }
        this.commitMove = snapshotTransaction(
          this.deps.history,
          this.deps.doc.svg,
          'move',
        );
      }
    } else {
      this.mode = 'marquee';
      this.marqueeAdditive = e.shiftKey;
      if (!e.shiftKey) selection.clear();
    }
    this.lastStack = this.hitStack(e.clientX, e.clientY);
    if (hit && !this.lastStack.includes(hit)) this.lastStack.unshift(hit);
    if (hit && this.lastStack.length > 1) {
      this.deps.status(`${this.lastStack.length} objects stacked here — Tab cycles to the ones below`);
    }
    stage.root.setPointerCapture(e.pointerId);
    return true;
  }

  /** Tab / Shift+Tab: walk the stack under the last click point. */
  cycleBelow(dir: 1 | -1): void {
    const { selection, doc } = this.deps;
    if (!doc.svg) return;
    const stack = this.lastStack;
    if (stack.length === 0) {
      this.deps.status('Click an object first — then Tab cycles through stacked objects');
      return;
    }
    const i = selection.primary ? stack.indexOf(selection.primary) : -1;
    const next = i < 0 ? (dir > 0 ? 0 : stack.length - 1) : (i + dir + stack.length) % stack.length;
    selection.set([stack[next]]);
    this.deps.status(
      `Stacked pick ${next + 1}/${stack.length}: ${stack[next].tagName} (Tab down, Shift+Tab up)`,
    );
  }

  onPointerMove(e: PointerEvent): void {
    if (this.mode === 'idle') return;
    const { stage, viewport } = this.deps;
    const cur = stage.stagePointFrom(e.clientX, e.clientY);
    const dist = Math.hypot(cur.x - this.startStage.x, cur.y - this.startStage.y);
    if (!this.moved && dist < DRAG_THRESHOLD_PX) return;
    this.moved = true;

    if (this.mode === 'pending-move') this.mode = 'moving';

    if (this.mode === 'moving') {
      const u = this.toUser(cur);
      const dx = u.x - this.startUser.x;
      const dy = u.y - this.startUser.y;
      for (const [el, orig] of this.origTransforms) {
        const token = `translate(${+dx.toFixed(3)} ${+dy.toFixed(3)})`;
        if (orig) el.setAttribute('transform', `${token} ${orig}`);
        else el.setAttribute('transform', token);
      }
      this.deps.onDocChanged();
    } else if (this.mode === 'marquee') {
      this.deps.overlay.drawMarquee({
        x: this.startStage.x,
        y: this.startStage.y,
        width: cur.x - this.startStage.x,
        height: cur.y - this.startStage.y,
      });
    }
    void viewport;
  }

  onPointerUp(e: PointerEvent): void {
    const { stage, selection, overlay, bboxIndex, doc } = this.deps;
    if (stage.root.hasPointerCapture(e.pointerId)) {
      stage.root.releasePointerCapture(e.pointerId);
    }
    if (this.mode === 'moving') {
      this.commitMove?.(this.moved);
      if (this.moved) this.deps.onDocChanged();
    } else if (this.mode === 'marquee') {
      overlay.clearMarquee();
      if (this.moved && doc.svg) {
        // BboxIndex lives in root doc-px space, so query in doc px.
        const vp = this.deps.viewport.state;
        const cur = stage.stagePointFrom(e.clientX, e.clientY);
        const a = stageToDoc(this.startStage, vp);
        const b = stageToDoc(cur, vp);
        const rect = {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.abs(b.x - a.x),
          height: Math.abs(b.y - a.y),
        };
        const hits = bboxIndex.query(rect);
        selection.set(this.marqueeAdditive ? [...selection.elements, ...hits] : hits);
      }
    }
    this.mode = 'idle';
    this.commitMove = null;
  }

  /**
   * From the press until the drag threshold is crossed: the tool has picked
   * and selected, but has not touched the document or drawn a marquee yet.
   */
  get gesturePending(): boolean {
    return this.mode !== 'idle' && !this.moved;
  }

  /**
   * Hand a pending gesture to another one (the Alt/Cmd pan). Nothing to undo:
   * inside the threshold all that happened is the selection, which the pan is
   * just as happy to have made — that pick is what the press was for.
   */
  cancelGesture(): void {
    if (!this.gesturePending) return;
    this.mode = 'idle';
    this.commitMove = null; // as on a plain click: never committed
  }

  /** Arrow-key nudge in user units; one history entry per invocation. */
  nudge(dx: number, dy: number): void {
    const { selection, doc } = this.deps;
    if (selection.size === 0 || !doc.svg) return;
    const commit = snapshotTransaction(this.deps.history, doc.svg, 'nudge');
    for (const el of selection.elements) {
      const token = `translate(${dx} ${dy})`;
      const orig = el.getAttribute('transform');
      if (orig) el.setAttribute('transform', `${token} ${orig}`);
      else el.setAttribute('transform', token);
    }
    commit();
    this.deps.onDocChanged();
  }

  private toUser(p: Point): Point {
    const { doc, viewport } = this.deps;
    return stageToUser(p, viewport.state, doc.viewBox!, doc.sizePx!);
  }

  /** All selectable elements under a client point, topmost first. */
  private hitStack(clientX: number, clientY: number): Element[] {
    const svg = this.deps.doc.svg;
    if (!svg) return [];
    const out: Element[] = [];
    for (const raw of document.elementsFromPoint(clientX, clientY)) {
      let el: Element | null = raw;
      while (el && el !== svg) {
        if (isGraphics(el) || el.tagName === 'g') break;
        el = el.parentElement;
      }
      if (!el || el === svg || out.includes(el)) continue;
      if (out.some((upper) => el!.contains(upper))) continue; // ancestor of a hit
      out.push(el);
    }
    return out;
  }

  /**
   * What a click here would hit, before the alt walk: App asks so that an
   * Alt/Cmd press on empty canvas grabs the figure while one on an element
   * still selects it.
   */
  hitTest(e: PointerEvent): Element | null {
    return this.resolveTarget(e);
  }

  /** event.target -> selectable node; alt+click walks up one group. */
  private resolveTarget(e: PointerEvent): Element | null {
    let el = e.target as Element | null;
    const svg = this.deps.doc.svg!;
    while (el && el !== svg) {
      if (isGraphics(el) || el.tagName === 'g') break;
      el = el.parentElement;
    }
    if (!el || el === svg) return null;
    if (e.altKey && el.tagName !== 'g' && el.parentElement?.tagName === 'g') {
      return el.parentElement;
    }
    return el;
  }

  private wire(): void {
    // CodeMirror's editable and the Edit view's paragraphs are contenteditable
    // divs, not textareas — without this, Space-to-pan ate every Space typed
    // into either editor (isContentEditable covers both).
    const inField = (e: KeyboardEvent) =>
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('.cm-editor') !== null));
    // the pan keys, mirrored onto the canvas cursor so the gesture is findable
    // without being told: getModifierState is read *after* a keyup, so holding
    // Alt and Cmd and letting one go still keeps the grab
    const held = (e: KeyboardEvent) =>
      this.spaceDown || e.getModifierState('Alt') || e.getModifierState('Meta');
    const grab = (on: boolean) => this.deps.stage.root.classList.toggle('grab-ready', on);
    window.addEventListener('keydown', (e) => {
      if (e.key === ' ') {
        if (inField(e) || this.spaceDown) return;
        this.spaceDown = true;
        grab(true);
        e.preventDefault(); // or the page scrolls under the pointer
      } else if (e.key === 'Alt' || e.key === 'Meta') {
        grab(true);
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === ' ') this.spaceDown = false;
      else if (e.key !== 'Alt' && e.key !== 'Meta') return;
      grab(held(e));
    });
    // alt/cmd-tabbing away leaves the keyup in the other app
    window.addEventListener('blur', () => {
      this.spaceDown = false;
      grab(false);
    });
  }
}
