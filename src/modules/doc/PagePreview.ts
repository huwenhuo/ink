import { apiUrl } from '../../core/doc/FileLink';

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

export class PagePreview {
  readonly element: HTMLDivElement;
  private has = false;

  constructor(private onPick: (p: ParaData) => void) {
    this.element = document.createElement('div');
    this.element.className = 'doc-pages';
    this.element.hidden = true;
    this.element.addEventListener('click', (e) => {
      const rect = (e.target as HTMLElement).closest<HTMLElement>('.pv-rect');
      if (!rect) return;
      const el = Number(rect.dataset.i);
      const para = this.paras.find((p) => p.i === el);
      if (para) this.onPick(para);
    });
  }

  private paras: ParaData[] = [];
  private rectByPara = new Map<number, HTMLElement>();

  /** Rebuild from a compile response; token busts stale PNG caches. */
  setData(pageImgs: PageImgData[] | undefined, paras: ParaData[] | undefined, token: number): void {
    this.element.replaceChildren();
    this.has = false;
    this.rectByPara.clear();
    if (!pageImgs?.length) return;
    this.paras = paras ?? [];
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
            ? `figure — click to open ${p.src.split('/').pop()}`
            : p.kind;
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
    this.element.replaceChildren();
    this.has = false;
    this.rectByPara.clear();
  }
}
