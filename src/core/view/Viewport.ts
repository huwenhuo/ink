/**
 * Pan/zoom state. Applies a CSS transform to the doc wrapper div (never the
 * doc svg) on animation frames, and emits 'change' for the overlay/redraws.
 */

import { Emitter } from '../../util/events';
import {
  clampScale,
  fitViewport,
  panBy,
  zoomAtPoint,
  type Point,
  type ViewportState,
} from './coords';

export class Viewport extends Emitter {
  state: ViewportState = { tx: 0, ty: 0, scale: 1 };

  private wrap: HTMLElement | null = null;
  private frame = 0;

  attachWrap(wrap: HTMLElement): void {
    this.wrap = wrap;
  }

  set(next: ViewportState): void {
    this.state = { ...next, scale: clampScale(next.scale) };
    this.scheduleApply();
  }

  zoomAt(stagePoint: Point, factor: number): void {
    this.set(zoomAtPoint(this.state, stagePoint, factor));
  }

  zoomCenter(stageW: number, stageH: number, factor: number): void {
    this.zoomAt({ x: stageW / 2, y: stageH / 2 }, factor);
  }

  pan(dx: number, dy: number): void {
    this.set(panBy(this.state, dx, dy));
  }

  fit(stageW: number, stageH: number, docW: number, docH: number): void {
    this.set(fitViewport(stageW, stageH, docW, docH));
  }

  private scheduleApply(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.wrap) {
        const { tx, ty, scale } = this.state;
        this.wrap.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      }
      this.emit('change', this.state);
    });
  }
}
