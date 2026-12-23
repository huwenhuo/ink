/**
 * DOM assembly: #stage > #doc-wrap (transformed by Viewport, holds the
 * pristine doc svg) + #overlay (screen-space svg for selection chrome).
 * Nothing outside this class may append to #doc-wrap.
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

  get stageSize(): { width: number; height: number } {
    const r = this.root.getBoundingClientRect();
    return { width: r.width, height: r.height };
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
