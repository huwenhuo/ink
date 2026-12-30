/**
 * `HtmlEdit` — surface #1 on the `Surface` contract: an editable HTML page
 * rendered from our own view of the markdown (host-supplied blocks, a small
 * inline subset, figures as images) and the document's `.style`.
 *
 * Typing here splices markdown straight back into the host's buffer, so the
 * .md file stays the single source of truth and typst stays the print
 * engine. Deliberately NOT authoritatively paginated: this column shows
 * content order and reflows instantly; the compiled page images remain the
 * real layout (the page footers stamped here are the compile's best guess,
 * marked stale once the buffer has moved past it).
 *
 * HTML has real floats, so a side-placed figure wraps text here the way Word
 * does it — which the typst page only approximates with its grid.
 */

import { buildCss, CHROME_CSS, cssWidth, ROOT_CLASS } from './css';
import { IMG_RE, renderInline, serializeInline } from './inline';
import type { RenderOpts, Surface, SurfaceBlock, SurfaceDeps, HtmlStyle } from './types';

interface Block {
  el: HTMLElement;
  kind: 'para' | 'heading' | 'figure' | 'other';
  level: number;
  start: number;
  end: number;
  /** the block's md text as last known (updated on commit) */
  text: string;
}

export class HtmlEdit implements Surface {
  readonly element: HTMLDivElement;
  rendered = false;
  private blocks: Block[] = [];
  private timer: number | undefined;
  private opts: RenderOpts = {};
  private styleNow: HtmlStyle = {};
  /** the package's own look, injected once and kept across renders */
  private chrome: HTMLStyleElement;

  constructor(private deps: SurfaceDeps) {
    this.element = document.createElement('div');
    this.element.className = ROOT_CLASS;
    this.element.hidden = true;
    this.chrome = document.createElement('style');
    this.chrome.textContent = CHROME_CSS;
    this.element.append(this.chrome);
    // Caret in a block = "editing on the page": tell the host which block
    // (so it can scroll the md there) and lock until the edit commits.
    // focusout order matters: unlock BEFORE committing, so the host's
    // splice into its (locked-until-now) buffer is accepted.
    this.element.addEventListener('focusin', (e) => {
      const el = (e.target as HTMLElement).closest?.('.he-edit') as HTMLElement | null;
      if (!el) return;
      this.deps.onEditLock?.(true);
      this.deps.onBlockFocus?.(Number(el.dataset.i));
    });
    this.element.addEventListener('focusout', (e) => {
      const el = (e.target as HTMLElement).closest?.('.he-edit');
      if (!el) return;
      this.deps.onEditLock?.(false);
      this.commitFrom(e.target as HTMLElement);
    });
    this.element.addEventListener('paste', (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest?.('.he-edit')) return;
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      document.execCommand('insertText', false, text);
    });
  }

  /** Rebuild the whole page from md + its blocks (doc switch, source-pane edits). */
  render(md: string, blocks: readonly SurfaceBlock[], opts: RenderOpts = {}): void {
    this.opts = opts;
    const top = this.element.scrollTop;
    this.element.replaceChildren(this.chrome);
    this.blocks = [];
    // the .style compiled to scoped CSS — the HTML twin of the typst rules,
    // appended after CHROME_CSS so a stylesheet margin wins over the default
    this.styleNow = this.deps.style?.() ?? {};
    const styleEl = document.createElement('style');
    styleEl.textContent = buildCss(this.styleNow);
    this.element.append(styleEl);
    const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(md);
    if (fm) {
      const d = document.createElement('div');
      d.className = 'he-fm';
      d.textContent = `${fm[0]} — frontmatter: edit in the source pane`;
      this.element.append(d);
    }
    let curPage = 1;
    let page = this.newPage();
    for (const a of blocks) {
      const startPage = opts.pages?.get(a.index);
      if (startPage !== undefined && startPage > curPage) {
        this.closePage(page, curPage, opts);
        curPage = startPage;
        page = this.newPage();
      }
      const raw = md.slice(a.start, a.end);
      const t = raw.trim();
      let el: HTMLElement;
      let kind: Block['kind'] = a.kind;
      let level = 0;
      const hm = /^(#{1,6})\s+/.exec(t);
      if (a.kind === 'figure') {
        el = this.figureEl(t);
      } else if (a.kind === 'other') {
        el = document.createElement('div');
        el.className = 'he-block he-raw';
        el.textContent = raw;
      } else if (hm) {
        kind = 'heading';
        level = hm[1].length;
        el = document.createElement('div');
        el.className = `he-block he-edit he-h${level}`;
        el.append(...renderInline(t.slice(hm[0].length), this.deps.imgSrc));
        el.contentEditable = 'true';
      } else {
        kind = 'para';
        el = document.createElement('div');
        el.className = 'he-block he-edit he-para';
        el.append(...renderInline(t, this.deps.imgSrc));
        el.contentEditable = 'true';
      }
      el.dataset.i = String(this.blocks.length);
      this.blocks.push({ el, kind, level, start: a.start, end: a.end, text: raw });
      page.append(el);
    }
    this.closePage(page, curPage, opts);
    if (!this.blocks.length) {
      const d = document.createElement('div');
      d.className = 'he-fm';
      d.textContent = 'nothing to edit yet — the document is empty';
      this.element.append(d);
    }
    this.rendered = true;
    this.element.scrollTop = top;
  }

  /** Debounced re-render for host typing — never while the caret is inside a
   *  block (that would destroy the selection); retries until free. */
  syncSoon(md: string, blocks: readonly SurfaceBlock[], opts?: RenderOpts): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.element.contains(document.activeElement)) this.syncSoon(md, blocks, opts);
      else this.render(md, blocks, opts ?? this.opts);
    }, 400);
  }

  /** Which block covers this md offset? -1 = none. */
  blockIndexAt(off: number): number {
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i] as Block;
      if (off >= b.start && off <= b.end) return i;
    }
    return -1;
  }

  scrollToBlock(i: number): void {
    this.blocks[i]?.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /** md offsets of a rendered block (the host scrolls its buffer there) */
  blockRange(i: number): { start: number; end: number } | null {
    const b = this.blocks[i];
    return b ? { start: b.start, end: b.end } : null;
  }

  clear(): void {
    window.clearTimeout(this.timer);
    this.element.replaceChildren(this.chrome);
    this.blocks = [];
    this.rendered = false;
  }

  // ---- internals -----------------------------------------------------------

  private newPage(): HTMLDivElement {
    const page = document.createElement('div');
    page.className = 'he-page';
    this.element.append(page);
    return page;
  }

  /** Close a page column; when we know the compile's page count, stamp a
   *  footer so the writer sees where the print engine will break the page. */
  private closePage(page: HTMLDivElement, n: number, opts: RenderOpts): void {
    if (opts.pages && opts.pageCount && opts.pageCount > 1) {
      const foot = document.createElement('div');
      foot.className = 'he-pgnum';
      foot.textContent = `page ${n} / ${opts.pageCount}`;
      if (opts.stale) foot.dataset.stale = '1';
      page.append(foot);
    }
  }

  private figureEl(t: string): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'he-block he-figure';
    const lines = t.split('\n');
    const m = IMG_RE.exec(lines[0] ?? '');
    if (!m) {
      wrap.classList.add('he-raw');
      wrap.textContent = t;
      return wrap;
    }
    const fig = document.createElement('figure');
    const img = document.createElement('img');
    const src = m[2] ?? '';
    if (/^(https?:|data:)/.test(src)) img.src = src;
    else {
      const u = this.deps.imgSrc(src);
      if (u) img.src = u;
    }
    img.alt = m[1] ?? '';
    fig.append(img);
    const capText = m[1] ?? '';
    if (capText) {
      const cap = document.createElement('figcaption');
      cap.append(...renderInline(capText, this.deps.imgSrc));
      fig.append(cap);
    }
    // Word-style wrap: a side placement (inline braces > figure#label >
    // defaults) floats the figure so following paragraphs thread beside it.
    const braces = m[4] ?? '';
    const label = /#([\w:.-]+)/.exec(braces)?.[1];
    const inlineAt = /(?:placement|position|pos)=([\w-]+)/.exec(braces)?.[1];
    const inlineW = /width=([\w.%]+)/.exec(braces)?.[1];
    // precedence: inline braces > figure#label rule > bare-figure defaults
    const one = label ? this.styleNow.objectLayouts?.[label] : undefined;
    const defs = this.styleNow.figureDefaults ?? {};
    const at = inlineAt ?? one?.at ?? defs.placement ?? '';
    const side = /\bleft\b/.test(at) ? 'left' : /\bright\b/.test(at) ? 'right' : '';
    // the print engine renders a sized figure at exactly that width — honor
    // it here too, or figures fall back to their intrinsic size and look small
    const widthCss = cssWidth(inlineW ?? one?.width ?? defs.width);
    if (side) {
      wrap.style.float = side;
      wrap.style.width = widthCss ?? '40%';
      wrap.style.margin = side === 'right' ? '0 0 8px 15px' : '0 15px 8px 0';
      wrap.classList.add('he-figw');
    } else if (widthCss) {
      wrap.style.width = widthCss;
      wrap.classList.add('he-figw');
    }
    wrap.append(fig);
    const rest = lines.slice(1).join('\n').trim();
    if (rest) {
      const p = document.createElement('pre');
      p.className = 'he-raw';
      p.textContent = rest;
      wrap.append(p);
    }
    return wrap;
  }

  private serializeBlock(b: Block): string {
    const body = serializeInline(b.el);
    return b.kind === 'heading' ? `${'#'.repeat(b.level)} ${body}` : body;
  }

  /** A block lost focus: if its markdown changed, splice it into the buffer
   *  and shift the later blocks' offsets by the delta (no re-render, so the
   *  user can Tab straight through the page). */
  private commitFrom(target: HTMLElement): void {
    const el = target.closest<HTMLElement>('.he-edit');
    if (!el) return;
    const i = Number(el.dataset.i);
    const b = this.blocks[i];
    if (!b || b.el !== el) return;
    let newMd = this.serializeBlock(b);
    // the last block's chunk carries the file's final newline — keep it
    if (b.text.endsWith('\n') && !newMd.endsWith('\n')) newMd += '\n';
    if (newMd === b.text) return;
    const delta = newMd.length - (b.end - b.start);
    this.deps.spliceMd(b.start, b.end, newMd);
    b.text = newMd;
    b.end = b.start + newMd.length;
    for (let j = i + 1; j < this.blocks.length; j++) {
      const later = this.blocks[j] as Block;
      later.start += delta;
      later.end += delta;
    }
  }
}
