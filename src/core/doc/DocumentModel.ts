/**
 * Owns the loaded document <svg>. The element is inserted into the Stage
 * verbatim; the viewport transforms the *wrapper*, never this element, so
 * serializing it is always a clean export. Editor metadata lives in WeakMaps
 * (see meta.ts), never as attributes on document nodes.
 */

import { parseLengthPx, parseViewBox, resolveDocSize, type DocSize, type ViewBox } from './units';
import { sanitize } from './sanitizer';

const SVG_NS = 'http://www.w3.org/2000/svg';

export type LoadResult = { ok: true } | { ok: false; error: string };

export class DocumentModel {
  svg: SVGSVGElement | null = null;
  sizePx: DocSize | null = null;
  viewBox: ViewBox | null = null;
  fileName = '';

  get isEmpty(): boolean {
    return this.svg === null;
  }

  /** Back to the no-document state (file closed). */
  clear(): void {
    this.svg = null;
    this.sizePx = null;
    this.viewBox = null;
    this.fileName = '';
  }

  /** Parse, sanitize, and normalize an SVG source string. */
  load(text: string, fileName: string): LoadResult {
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    const parseError = parsed.querySelector('parsererror');
    if (parseError) {
      return { ok: false, error: 'Not a valid XML/SVG file.' };
    }
    const root: Element = parsed.documentElement;
    if (root.namespaceURI !== SVG_NS || root.tagName !== 'svg') {
      return { ok: false, error: 'File root is not an <svg> element.' };
    }
    const svg = root as unknown as SVGSVGElement;
    sanitize(svg);

    const viewBox = parseViewBox(svg.getAttribute('viewBox'));
    const sizePx = resolveDocSize(svg.getAttribute('width'), svg.getAttribute('height'), viewBox);
    if (!sizePx) {
      return { ok: false, error: 'SVG has neither resolvable width/height nor a viewBox.' };
    }

    // Normalize only when the root lacks resolvable width/height: concrete
    // absolute values are required for layout here and for <img>/PDF export later.
    const wPx = parseLengthPx(svg.getAttribute('width'));
    const hPx = parseLengthPx(svg.getAttribute('height'));
    if (wPx === null || hPx === null || wPx <= 0 || hPx <= 0) {
      svg.setAttribute('width', String(sizePx.widthPx));
      svg.setAttribute('height', String(sizePx.heightPx));
    }
    svg.setAttribute('xmlns', SVG_NS);

    this.svg = svg;
    this.sizePx = sizePx;
    this.viewBox = viewBox ?? { x: 0, y: 0, width: sizePx.widthPx, height: sizePx.heightPx };
    this.fileName = fileName;
    return { ok: true };
  }

  /** Standalone XML string (M5 adds the full cleanSvg pass; this is the core). */
  serialize(): string {
    if (!this.svg) return '';
    const clone = this.svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', SVG_NS);
    if (clone.getAttribute('xmlns:xlink') === null && /xlink:/.test(clone.outerHTML)) {
      clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
  }
}
