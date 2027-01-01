/**
 * Pan/zoom state, applied on animation frames: the CSS transform on the doc
 * wrapper (never the doc svg) *and* the canvas's scroll position. Which of the
 * two moves is coords.ts's call — the transform has room while the figure fits
 * the panel, the scroll takes over once it does not, which is what hands a big
 * figure its scrollbars. Emits 'change' for the overlay and redraws.
 */

import { Emitter } from '../../util/events';
import type { Stage } from './Stage';
import {
  clampView,
  contentBox,
  fitViewport,
  maxScroll,
  zoomAtCursor,
  zoomStep,
  type Point,
  type ViewState,
} from './coords';

const ORIGIN: ViewState = { tx: 0, ty: 0, scale: 1, scrollX: 0, scrollY: 0 };

export class Viewport extends Emitter {
  /** The view as the rest of the app sees it; `tx/ty` are the figure's offset
   *  inside the content box, `scrollX/Y` where the panel is scrolled to. */
  state: ViewState = { ...ORIGIN };

  private stage: Stage | null = null;
  private port = { w: 0, h: 0 }; // visible canvas px
  private doc = { w: 0, h: 0 }; // figure px, unscaled
  private frame = 0;

  attachStage(stage: Stage): void {
    this.stage = stage;
    new ResizeObserver(() => this.measure()).observe(stage.hostElement);
    // the scrollbars are a second way in: the thumb must move the state, not
    // just the pixels (our own writes arrive here too and are ignored by the
    // comparison below, since by then state and DOM agree)
    stage.hostElement.addEventListener('scroll', () => this.adoptScroll());
    this.measure();
  }

  /** Re-read the visible size (panel resized, splitter dragged, chrome hidden). */
  measure(): void {
    if (!this.stage) return;
    const { width, height } = this.stage.visibleSize;
    this.port = { w: width, h: height };
    this.set(this.state);
  }

  /** The figure's unscaled size in CSS px. */
  setDocSize(width: number, height: number): void {
    this.doc = { w: width, h: height };
    this.set(this.state);
  }

  set(next: ViewState): void {
    this.state = clampView(next, this.port, this.doc);
    this.scheduleApply();
  }

  zoomAt(stagePoint: Point, factor: number): void {
    this.set(zoomAtCursor(this.state, this.port, this.doc, stagePoint, factor));
  }

  zoomCenter(stageW: number, stageH: number, factor: number): void {
    // callers hand in the visible size; its centre sits that far of scroll into
    // the content box, and zoomAt wants content-box (stage) coordinates
    this.zoomAt({ x: this.state.scrollX + stageW / 2, y: this.state.scrollY + stageH / 2 }, factor);
  }

  /** Stepped zoom (− / +, `zoom in|out`): snaps onto exactly 100 % when the
   *  step crosses it, so the round number is always one click away. */
  zoomStepCenter(stageW: number, stageH: number, factor: number): void {
    const target = zoomStep(this.state.scale, factor);
    this.zoomCenter(stageW, stageH, target / this.state.scale);
  }

  /** Drag-to-pan: the figure follows the pointer, so the scroll runs backwards. */
  pan(dx: number, dy: number): void {
    this.set({ ...this.state, scrollX: this.state.scrollX - dx, scrollY: this.state.scrollY - dy });
  }

  fit(stageW: number, stageH: number, docW: number, docH: number): void {
    this.doc = { w: docW, h: docH };
    const f = fitViewport(stageW, stageH, docW, docH);
    this.set({ tx: f.tx, ty: f.ty, scale: f.scale, scrollX: 0, scrollY: 0 });
  }

  /** Is any part of the figure off the visible canvas — i.e. is there anything
   *  to scroll to, and does the panel have scrollbars? */
  get overflows(): boolean {
    const { scale } = this.state;
    return (
      maxScroll(contentBox(this.port.w, this.doc.w * scale), this.port.w) > 0 ||
      maxScroll(contentBox(this.port.h, this.doc.h * scale), this.port.h) > 0
    );
  }

  /** Leaving svg mode: the doc/refs views are absolute children of the same
   *  scroll port, and would be drawn shifted by a leftover scroll. */
  resetScroll(): void {
    this.set({ ...this.state, scrollX: 0, scrollY: 0 });
  }

  private adoptScroll(): void {
    const host = this.stage?.hostElement;
    if (!host) return;
    const { scrollX, scrollY } = this.state;
    if (Math.abs(host.scrollLeft - scrollX) < 0.5 && Math.abs(host.scrollTop - scrollY) < 0.5) return;
    this.set({ ...this.state, scrollX: host.scrollLeft, scrollY: host.scrollTop });
  }

  private scheduleApply(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.apply();
    });
  }

  private apply(): void {
    const { tx, ty, scale, scrollX, scrollY } = this.state;
    const stage = this.stage;
    if (stage) {
      // size the content box first: a scroll written against the old box would
      // be clamped away by the browser
      stage.setContentBox(contentBox(this.port.w, this.doc.w * scale), contentBox(this.port.h, this.doc.h * scale));
      const host = stage.hostElement;
      host.scrollLeft = scrollX;
      host.scrollTop = scrollY;
      stage.wrap.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    }
    this.emit('change', this.state);
  }
}
