import { apiUrl } from '../../core/doc/FileLink';
import { buildGestureBar } from './gestureBar';

/**
 * P1 page editing: the compiled pages as images with a transparent overlay
 * of paragraph rects. Hover highlights the paragraph under the cursor; a
 * click reports the md block (by anchor index) so DocModule can select its
 * source in the editor. Stateless view of the last compile — the page is
 * always a rendering rebuilt from the files, never the content owner.
 *
 * Rects arrive in PDF points; pages render at the pane's width, so each rect
 * is positioned as a percentage of its page's pt size (resolution- and
 * zoom-independent).
 */

export interface PageImgData {
  path: string;
  w: number;
  h: number;
}

export interface ParaData {
  i: number;
  kind: string;
  start: number;
  end: number;
  rects: { page: number; x: number; y: number; w: number; h: number }[];
  /** figure blocks: image path relative to the doc's dir (click opens it) */
  src?: string;
}

/** The structural gestures P2a offers on a selected block. */
export type PageAction = 'add' | 'del' | 'up' | 'down';

export class PagePreview {
  readonly element: HTMLDivElement;
  private has = false;
  private selected: ParaData | null = null;
  private bar: HTMLDivElement;
  private editing: HTMLTextAreaElement | null = null;
  private drag: {
    p: ParaData;
    el: HTMLElement;
    x: number;
    y: number;
    moved: boolean;
    target: { p: ParaData; side: 'before' | 'after' } | null;
  } | null = null;
  private dropLine: HTMLDivElement;
  private suppressClick = false;

  private onDragMove = (e: MouseEvent): void => {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    d.moved = true;
    d.target = this.dropTargetAt(e.clientY, d.p.i);
    this.paintDropLine();
  };

  private onDragUp = (): void => {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    window.removeEventListener('mousemove', this.onDragMove);
    window.removeEventListener('mouseup', this.onDragUp);
    d.el.classList.remove('pv-dragging');
    this.dropLine.remove();
    if (d.moved) {
      this.suppressClick = true;
      if (d.target) this.onRelocate?.(d.p, d.target.p, d.target.side);
    }
  };

  /** Which block edge does this pointer sit on? Page from the DOM boxes,
   *  then the nearest block rect in PDF points; the dragged figure is its
   *  own non-target. */
  private dropTargetAt(
    cy: number,
    skipI: number,
  ): { p: ParaData; side: 'before' | 'after' } | null {
    const pages = [...this.element.querySelectorAll<HTMLElement>('.pv-page')];
    let pageIdx = -1;
    for (let i = 0; i < pages.length; i++) {
      const r = pages[i].getBoundingClientRect();
      if (cy >= r.top && cy <= r.bottom) {
        pageIdx = i;
        break;
      }
    }
    if (pageIdx < 0) return null;
    const im = this.pageSizes[pageIdx];
    const pr = pages[pageIdx].getBoundingClientRect();
    if (!im || pr.height <= 0) return null;
    const yPt = ((cy - pr.top) / pr.height) * im.h;
    let best: { p: ParaData; side: 'before' | 'after'; d: number } | null = null;
    for (const p of this.paras) {
      if (p.i === skipI) continue;
      for (const r of p.rects) {
        if (r.page !== pageIdx + 1) continue;
        const edge = yPt < r.y + r.h / 2 ? 'before' : 'after';
        const yEdge = edge === 'before' ? r.y : r.y + r.h;
        const d = Math.abs(yPt - yEdge);
        if (!best || d < best.d) best = { p, side: edge, d };
      }
    }
    return best ? { p: best.p, side: best.side } : null;
  }

  private paintDropLine(): void {
    const t = this.drag?.target;
    if (!t) {
      this.dropLine.remove();
      return;
    }
    const first = t.p.rects[0];
    const im = this.pageSizes[first.page - 1];
    const page = this.element.querySelectorAll<HTMLElement>('.pv-page')[first.page - 1];
    if (!im || !page) return;
    const y = (t.side === 'before' ? first.y : first.y + first.h) / im.h;
    this.dropLine.style.top = `${(y * 100).toFixed(3)}%`;
    this.dropLine.style.left = `${((first.x / im.w) * 100).toFixed(3)}%`;
    this.dropLine.style.width = `${((first.w / im.w) * 100).toFixed(3)}%`;
    page.append(this.dropLine);
  }

  constructor(
    private onPick: (p: ParaData) => void,
    private onAction: (a: PageAction, p: ParaData) => void,
    /** the buffer's text for this block, or null when the host's guards
     *  refuse (dirty/stale) — the host says why via its status line */
    private textFor: ((p: ParaData) => string | null) | null = null,
    /** commit the edited block text (the host splices + saves) */
    private onCommit: ((p: ParaData, text: string) => void) | null = null,
    /** P3: the figure was dropped at target's before/after edge — the host
     *  relocates its md block (the float solver still places the render) */
    private onRelocate: ((fig: ParaData, target: ParaData, side: 'before' | 'after') => void) | null =
      null,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'doc-pages';
    this.element.hidden = true;
    this.element.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.pv-bar')) return; // the bar handles itself
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      const rect = (e.target as HTMLElement).closest<HTMLElement>('.pv-rect');
      if (!rect) {
        this.clearSel();
        return;
      }
      const el = Number(rect.dataset.i);
      const para = this.paras.find((p) => p.i === el);
      if (para) {
        this.onPick(para);
        this.select(para);
      }
    });
    // P2b: double-click a text block → a textarea over the rect holding
    // that block's markdown. Commit (blur / Ctrl+Enter) hands the text to
    // the host, which byte-splices it; Escape abandons. The page stays a
    // rendering: nothing here touches the buffer directly.
    this.element.addEventListener('dblclick', (e) => {
      const rect = (e.target as HTMLElement).closest<HTMLElement>('.pv-rect');
      if (!rect) return;
      const para = this.paras.find((p) => p.i === Number(rect.dataset.i));
      if (!para || para.kind === 'figure' || !this.textFor || !this.onCommit) return;
      this.openEditor(para);
    });
    // P3: drag a figure rect → a drop line shows at the nearest block edge;
    // releasing asks the host to relocate the figure's md block there. A
    // drag suppresses the click (so moving doesn't also open the file).
    this.element.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const rect = (e.target as HTMLElement).closest<HTMLElement>('.pv-rect');
      if (!rect) return;
      const para = this.paras.find((p) => p.i === Number(rect.dataset.i));
      if (!para || para.kind !== 'figure' || !this.onRelocate) return;
      e.preventDefault(); // no text selection while dragging
      this.drag = { p: para, el: rect, x: e.clientX, y: e.clientY, moved: false, target: null };
      rect.classList.add('pv-dragging');
      window.addEventListener('mousemove', this.onDragMove);
      window.addEventListener('mouseup', this.onDragUp);
    });
    this.bar = buildGestureBar((a) => {
      if (this.selected) this.onAction(a, this.selected);
    });
    this.dropLine = document.createElement('div');
    this.dropLine.className = 'pv-drop';
  }

  private paras: ParaData[] = [];
  private rectByPara = new Map<number, HTMLElement>();
  /** pt size per page (index = page-1), for textarea sizing */
  private pageSizes: { w: number; h: number }[] = [];

  /** Ring the block's rects and float the gesture bar by its first one. */
  private select(p: ParaData): void {
    this.clearSel();
    this.selected = p;
    const rects = [...this.element.querySelectorAll<HTMLElement>(`.pv-rect[data-i="${p.i}"]`)];
    for (const d of rects) d.classList.add('pv-sel');
    const first = rects[0];
    if (!first?.parentElement) {
      this.bar.hidden = true;
      return;
    }
    first.parentElement.append(this.bar);
    this.bar.style.left = `calc(${first.style.left} + ${first.style.width})`;
    const top = parseFloat(first.style.top) || 0;
    if (top < 5) {
      this.bar.style.top = `calc(${first.style.top} + ${first.style.height} + 2px)`;
      this.bar.style.transform = 'translateX(-100%)';
    } else {
      this.bar.style.top = first.style.top;
      this.bar.style.transform = 'translateX(-100%) translateY(-110%)';
    }
    this.bar.hidden = false;
  }

  clearSel(): void {
    this.selected = null;
    this.bar.hidden = true;
    for (const d of this.element.querySelectorAll('.pv-sel')) d.classList.remove('pv-sel');
  }

  private closeEditor(): void {
    this.editing?.remove();
    this.editing = null;
  }

  /** Abandon an in-flight drag without relocating (re-render, tab switch). */
  private cancelDrag(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    window.removeEventListener('mousemove', this.onDragMove);
    window.removeEventListener('mouseup', this.onDragUp);
    d.el.classList.remove('pv-dragging');
    this.dropLine.remove();
  }

  private openEditor(p: ParaData): void {
    this.closeEditor();
    const text = this.textFor?.(p);
    if (text === null || text === undefined) return; // guard refused; host explained
    const first = this.element.querySelector<HTMLElement>(`.pv-rect[data-i="${p.i}"]`);
    const page = first?.parentElement;
    const im = this.pageSizes[p.rects[0]?.page - 1];
    if (!first || !page || !im) return;
    this.clearSel();
    // span the widest rect on the block's first page, never narrower than
    // most of the text column; tall enough to type in even for one-liners
    let w = 0;
    let h = 0;
    for (const r of p.rects) {
      if (r.page !== p.rects[0].page) continue;
      w = Math.max(w, r.w);
      h = Math.max(h, r.h);
    }
    const ta = document.createElement('textarea');
    ta.className = 'pv-edit';
    ta.value = text;
    ta.style.left = first.style.left;
    ta.style.top = first.style.top;
    ta.style.width = `max(${((w / im.w) * 100).toFixed(2)}%, 62%)`;
    ta.style.height = `max(4.5em, ${((h / im.h) * 100).toFixed(2)}%)`;
    const commit = (): void => {
      if (this.editing !== ta) return;
      this.closeEditor();
      if (ta.value !== text) this.onCommit?.(p, ta.value);
    };
    ta.addEventListener('blur', commit);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation(); // vim lives on the editor, not here
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeEditor();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        commit();
      }
    });
    page.append(ta);
    this.editing = ta;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  /** Rebuild from a compile response; token busts stale PNG caches. */
  setData(pageImgs: PageImgData[] | undefined, paras: ParaData[] | undefined, token: number): void {
    this.clearSel();
    this.closeEditor();
    this.cancelDrag();
    this.element.replaceChildren();
    this.has = false;
    this.rectByPara.clear();
    if (!pageImgs?.length) return;
    this.paras = paras ?? [];
    this.pageSizes = pageImgs.map((im) => ({ w: im.w, h: im.h }));
    const byPage = new Map<number, HTMLDivElement>();
    pageImgs.forEach((im, idx) => {
      const page = document.createElement('div');
      page.className = 'pv-page';
      const img = document.createElement('img');
      img.src = `${apiUrl('file')}?path=${encodeURIComponent(im.path)}&v=${token}`;
      img.alt = `page ${idx + 1}`;
      // rects are pt on a page of im.w × im.h pt → percentages of this box
      page.style.setProperty('--pv-w', String(im.w));
      page.style.setProperty('--pv-h', String(im.h));
      page.append(img);
      byPage.set(idx + 1, page);
      this.element.append(page);
    });
    for (const p of this.paras) {
      for (const r of p.rects) {
        const page = byPage.get(r.page);
        const im = pageImgs[r.page - 1];
        if (!page || !im) continue;
        const d = document.createElement('div');
        d.className = `pv-rect pv-${p.kind}`;
        d.dataset.i = String(p.i);
        d.style.left = `${(r.x / im.w) * 100}%`;
        d.style.top = `${(r.y / im.h) * 100}%`;
        d.style.width = `${(r.w / im.w) * 100}%`;
        d.style.height = `${(r.h / im.h) * 100}%`;
        d.title =
          p.kind === 'figure' && p.src
            ? `figure — drag to move · click to open ${p.src.split('/').pop()}`
            : `${p.kind} — dbl-click to edit on the page`;
        page.append(d);
        if (!this.rectByPara.has(p.i)) this.rectByPara.set(p.i, d);
      }
    }
    this.has = true;
  }

  /** Which block covers this md offset (or the nearest one above it)? -1 = none. */
  paraIndexAt(off: number): number {
    let best = -1;
    for (const p of this.paras) {
      if (p.start > off) break;
      best = p.i;
      if (off <= p.end) break;
    }
    return best;
  }

  /** Editor → page sync: center this block's rect in the scroll pane. */
  scrollToPara(i: number): void {
    this.rectByPara.get(i)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  get ready(): boolean {
    return this.has;
  }

  clear(): void {
    this.clearSel();
    this.closeEditor();
    this.cancelDrag();
    this.element.replaceChildren();
    this.has = false;
    this.rectByPara.clear();
  }
}
