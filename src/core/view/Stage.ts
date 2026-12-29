/**
 * DOM assembly: #stage > #doc-wrap (transformed by Viewport, holds the
 * pristine doc svg) + #overlay (screen-space svg for selection chrome).
 * Nothing outside this class may append to #doc-wrap.
 *
 * Geometry: #stage-host is the scroll port (the visible canvas) and #stage is
 * the *content box*, sized by Viewport to the figure's on-screen extent, so a
 * figure larger than the panel gets native scrollbars. Everything here measures
 * from #stage's own rect, which moves with the scroll — so stage px stay
 * "pixels relative to the content box's top-left" and no consumer has to know
 * the scroll position.
 */

import type { Point } from './coords';

export class Stage {
  readonly root: HTMLDivElement;
  readonly wrap: HTMLDivElement;
  readonly overlay: SVGSVGElement;

  private host: HTMLElement;

  constructor(host: HTMLElement) {
    this.host = host;

    this.root = document.createElement('div');
    this.root.id = 'stage';

    this.wrap = document.createElement('div');
    this.wrap.id = 'doc-wrap';

    this.overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.overlay.id = 'overlay';

    this.root.append(this.wrap, this.overlay);
    host.append(this.root);

    this.syncOverlaySize();
    new ResizeObserver(() => this.syncOverlaySize()).observe(this.root);
  }

  setDocument(svg: SVGSVGElement | null): void {
    this.wrap.replaceChildren();
    if (svg) this.wrap.append(svg);
  }

  syncOverlaySize(): void {
    const { width, height } = this.root.getBoundingClientRect();
    this.overlay.setAttribute('width', String(width));
    this.overlay.setAttribute('height', String(height));
    this.overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }

  /**
   * The visible canvas, NOT #stage: fit and every zoom-center call are about
   * what the user can see, and #stage is now the content box (which fit itself
   * sets — reading it back would be circular).
   */
  get visibleSize(): { width: number; height: number } {
    return { width: this.host.clientWidth, height: this.host.clientHeight };
  }

  /** Size the content box (Viewport: the figure's on-screen extent + padding). */
  setContentBox(width: number, height: number): void {
    this.root.style.width = `${width}px`;
    this.root.style.height = `${height}px`;
  }

  /** Client (viewport) coords -> stage coords. */
  stagePointFrom(clientX: number, clientY: number): Point {
    const r = this.root.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  get hostElement(): HTMLElement {
    return this.host;
  }
}
