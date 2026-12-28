import { listAnchors } from './mdAnchors';
import type { StyleResult, TextStyleProps } from '../../../plugins/ink-style';

/**
 * Route B stage 1: an editable HTML page rendered from our own view of the
 * markdown — blocks from listAnchors, a small inline subset, figures as
 * images. Typing here splices markdown straight back into the source
 * buffer, so the .md file stays the single source of truth and typst stays
 * the print engine. Deliberately NOT paginated: this column shows content
 * order and reflows instantly; the typst page images remain the
 * authoritative layout (toggle Page / PDF / Edit).
 *
 * Inline subset: strong, em (`*` or `_`), code spans, links, inline images
 * with attrs, [@citations], $math$, {#labels} / {.classes} chips.
 * Everything else survives as literal text. The round-trip rule — what the
 * tests pin — is serializeInline(renderInline(x)) === x for the subset, so
 * an edit to one paragraph never reformats its markup in the git diff.
 */

/** the slice of a parsed .style the HTML view uses */
export type HtmlStyle = Partial<Pick<StyleResult, 'styles' | 'page' | 'figureDefaults' | 'objectLayouts'>>;

export interface RenderOpts {
  /** block index → 1-based page it starts on, from the last compile */
  pages?: Map<number, number>;
  pageCount?: number;
  /** the page boundaries predate the current buffer (edits since compile) */
  stale?: boolean;
}

export interface HtmlEditDeps {
  /** replace md[start,end) with newMd in the buffer (DocModule owns it) */
  onSplice: (start: number, end: number, newMd: string) => void;
  /** md-relative image path → loadable URL ('' when unresolvable) */
  imgSrc: (rel: string) => string;
  /** the document's parsed stylesheet, re-read each render (fonts, sizes,
   *  page geometry, figure placement); inline braces still win over it */
  style?: () => HtmlStyle;
}

interface Block {
  el: HTMLElement;
  kind: 'para' | 'heading' | 'figure' | 'other';
  level: number;
  start: number;
  end: number;
  /** the block's md text as last known (updated on commit) */
  text: string;
}

const IMG_RE = /^!\[([^\]]*)\]\(([^)\s]+)([^)]*)\)(\{[^}]*\})?/;

/** md/style widths (42%, 12cm, 3.5in…) → CSS px/% the page column honors */
function cssWidth(w: string | undefined): string | undefined {
  if (!w) return undefined;
  if (/%$/.test(w)) return w;
  const n = parseFloat(w);
  if (!Number.isFinite(n)) return undefined;
  const perPx: Record<string, number> = { cm: 1 / 0.026458, mm: 1 / 0.0026458, in: 96, pt: 96 / 72, px: 1 };
  const unit = w.slice(String(n).length);
  const f = perPx[unit || 'px'];
  return f ? `${Math.round(n * f)}px` : undefined;
}

/** paper sizes at 96 dpi: [width, height] px */
const PAPERS: Record<string, [number, number]> = {
  letter: [816, 1056],
  a4: [794, 1123],
  a5: [550, 777],
  legal: [816, 1344],
  tabloid: [1224, 1584],
};

function lenPx(v: string | undefined): string | undefined {
  if (!v) return undefined;
  if (/%$/.test(v) || v === 'auto') return v;
  return cssWidth(v);
}

function textCss(p: TextStyleProps | undefined): string {
  if (!p) return '';
  const d: string[] = [];
  if (p.size) d.push(`font-size: ${p.size}`);
  if (p.font) d.push(`font-family: "${p.font}", Georgia, serif`);
  if (p.color) d.push(`color: ${p.color}`);
  if (p.bold) d.push('font-weight: 700');
  if (p.style === 'italic') d.push('font-style: italic');
  return d.join('; ');
}

/** .style rules → scoped CSS for the page column (the HTML twin of the
 *  typst rules ink-compile prepends — same source, two renderers) */
export function buildCss(st: HtmlStyle): string {
  const out: string[] = [];
  const page: string[] = ['box-sizing: border-box'];
  const m = st.page?.margin;
  if (m) {
    const parts = m.split(',').map((s) => s.trim());
    const y = lenPx(parts[0]);
    const x = lenPx(parts[1] ?? parts[0]);
    if (x && y) page.push(`padding: ${y} ${x}`);
  }
  const paper = st.page?.size ? PAPERS[st.page.size] : undefined;
  if (paper) page.push(`width: min(100%, ${paper[0]}px)`, `min-height: ${paper[1]}px`);
  const t = textCss(st.styles?.text);
  if (t) page.push(t);
  out.push(`.he-page { ${page.join('; ')} }`);
  for (let lv = 1; lv <= 6; lv++) {
    const h = { ...(st.styles?.heading ?? {}), ...(st.styles?.[`heading.level-${lv}`] ?? {}) };
    const d = textCss(h);
    if (d) out.push(`.doc-edit .he-h${lv} { ${d} }`);
  }
  const cap = textCss(st.styles?.caption);
  if (cap) out.push(`.he-figure figcaption { ${cap} }`);
  for (const sel of ['strong', 'em'] as const) {
    const d = textCss(st.styles?.[sel]);
    if (d) out.push(`.he-page ${sel} { ${d} }`);
  }
  return out.join('\n');
}

/** md text (one block's worth) → DOM nodes for the inline subset. */
export function renderInline(text: string, imgSrc: (rel: string) => string): Node[] {
  const out: Node[] = [];
  let buf = '';
  const flush = (): void => {
    if (buf) out.push(document.createTextNode(buf));
    buf = '';
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    const rest = text.slice(i);
    // strong: ** or __
    const two = text.slice(i, i + 2);
    if (two === '**' || two === '__') {
      const close = text.indexOf(two, i + 2);
      if (close > i + 1) {
        flush();
        const el = document.createElement('strong');
        el.dataset.mark = two;
        el.append(...renderInline(text.slice(i + 2, close), imgSrc));
        out.push(el);
        i = close + 2;
        continue;
      }
    }
    // em: * or _ (underscore only at word boundaries, CommonMark-ish, so
    // snake_case identifiers stay literal)
    if (c === '*' || c === '_') {
      const free = c === '*';
      if (free || !/\w/.test(text[i - 1] ?? ' ')) {
        let close = -1;
        for (let j = i + 1; j < text.length; j++) {
          if (text[j] !== c || text[j - 1] === c) continue;
          if (free || !/\w/.test(text[j + 1] ?? ' ')) {
            close = j;
            break;
          }
        }
        if (close > 0) {
          flush();
          const el = document.createElement('em');
          el.dataset.mark = c;
          el.append(...renderInline(text.slice(i + 1, close), imgSrc));
          out.push(el);
          i = close + 1;
          continue;
        }
      }
    }
    // code span
    if (c === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i) {
        flush();
        const el = document.createElement('code');
        el.textContent = text.slice(i + 1, close);
        out.push(el);
        i = close + 1;
        continue;
      }
    }
    // inline image (figure blocks are handled block-level; this covers the
    // rare inline one) — kept raw so attrs/src survive untouched
    if (c === '!') {
      const m = IMG_RE.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('img');
        el.dataset.raw = m[0];
        const src = m[2] ?? '';
        if (/^(https?:|data:)/.test(src)) el.src = src;
        else {
          const u = imgSrc(src);
          if (u) el.src = u;
        }
        el.alt = m[1] ?? '';
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // citation [@key; @key2]
    if (c === '[' && text[i + 1] === '@') {
      const m = /^\[@[^\]]*\]/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('span');
        el.className = 'he-cite';
        el.dataset.raw = m[0];
        el.textContent = m[0];
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // link [text](url){attrs?}
    if (c === '[') {
      const m = /^\[([^\]]*)\]\(([^)]*)\)(\{[^}]*\})?/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('a');
        el.href = m[2] ?? '';
        if (m[3]) el.dataset.suffix = m[3];
        el.append(...renderInline(m[1] ?? '', imgSrc));
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // inline math $…$
    if (c === '$') {
      const m = /^\$[^$\n]+\$/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('span');
        el.className = 'he-math';
        el.dataset.raw = m[0];
        el.textContent = m[0];
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // attribute chip {#label} {.class} — dim, kept verbatim
    if (c === '{' && /^\{[#.]/.test(rest)) {
      const m = /^\{[^}]*\}/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('span');
        el.className = 'he-attr';
        el.dataset.raw = m[0];
        el.textContent = m[0];
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/** contenteditable DOM → the markdown it was rendered from (plus edits). */
export function serializeInline(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (node.nodeType !== 1) return '';
  const el = node as HTMLElement;
  const inner = (): string => serializeChildren(el);
  switch (el.tagName) {
    case 'BR':
      return '\n';
    case 'IMG':
      return el.dataset.raw ?? '';
    case 'CODE':
      return '`' + inner() + '`';
    case 'STRONG':
    case 'EM': {
      const m = el.dataset.mark ?? (el.tagName === 'STRONG' ? '**' : '*');
      return m + inner() + m;
    }
    case 'A':
      return `[${inner()}](${el.getAttribute('href') ?? ''})${el.dataset.suffix ?? ''}`;
    default:
      // spans (cite/math/attr) and anything the browser synthesized: their
      // text content IS the md (raw spans display verbatim)
      return inner();
  }
}

function serializeChildren(el: HTMLElement): string {
  let out = '';
  for (const n of Array.from(el.childNodes)) {
    const s = serializeInline(n);
    if (!s) continue;
    // Enter in a contenteditable div makes sibling <div>s — those are newlines
    const block = n.nodeType === 1 && /^(DIV|P)$/.test((n as HTMLElement).tagName);
    if (block && out && !out.endsWith('\n')) out += '\n';
    out += s;
  }
  return out;
}

export class HtmlEdit {
  readonly element: HTMLDivElement;
  rendered = false;
  private blocks: Block[] = [];
  private timer: number | undefined;
  private opts: RenderOpts = {};
  private styleNow: HtmlStyle = {};

  constructor(private deps: HtmlEditDeps) {
    this.element = document.createElement('div');
    this.element.className = 'doc-edit';
    this.element.hidden = true;
    this.element.addEventListener('focusout', (e) => this.commitFrom(e.target as HTMLElement));
    this.element.addEventListener('paste', (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest?.('.he-edit')) return;
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      document.execCommand('insertText', false, text);
    });
  }

  /** Rebuild the whole page from md (doc switch, source-pane edits). */
  render(md: string, opts: RenderOpts = {}): void {
    this.opts = opts;
    const top = this.element.scrollTop;
    this.element.replaceChildren();
    this.blocks = [];
    // the .style compiled to scoped CSS — the HTML twin of the typst rules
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
    for (const a of listAnchors(md)) {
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

  /** Debounced re-render for source-pane typing — never while the caret is
   *  inside a block (that would destroy the selection); retries until free. */
  syncSoon(md: string, opts?: RenderOpts): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.element.contains(document.activeElement)) this.syncSoon(md, opts);
      else this.render(md, opts ?? this.opts);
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

  clear(): void {
    window.clearTimeout(this.timer);
    this.element.replaceChildren();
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
   *  footer so the writer sees where typst will actually break the page. */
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
    // HTML has real floats — typst never did, which is why this view can
    // show the wrap the print view only approximates with the grid.
    const braces = m[4] ?? '';
    const label = /#([\w:.-]+)/.exec(braces)?.[1];
    const inlineAt = /(?:placement|position|pos)=([\w-]+)/.exec(braces)?.[1];
    const inlineW = /width=([\w.%]+)/.exec(braces)?.[1];
    // precedence: inline braces > figure#label rule > bare-figure defaults
    const one = label ? this.styleNow.objectLayouts?.[label] : undefined;
    const defs = this.styleNow.figureDefaults ?? {};
    const at = inlineAt ?? one?.at ?? defs.placement ?? '';
    const side = /\bleft\b/.test(at) ? 'left' : /\bright\b/.test(at) ? 'right' : '';
    // typst renders a sized figure at exactly that width — honor it here
    // too, or figures fall back to their intrinsic size and look small
    const widthCss = cssWidth(inlineW ?? one?.width ?? defs.width);
    if (side) {
      wrap.style.float = side;
      wrap.style.width = widthCss ?? '40%';
      wrap.style.margin = side === 'right' ? '2px 0 12px 18px' : '2px 18px 12px 0';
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
    this.deps.onSplice(b.start, b.end, newMd);
    b.text = newMd;
    b.end = b.start + newMd.length;
    for (let j = i + 1; j < this.blocks.length; j++) {
      const later = this.blocks[j] as Block;
      later.start += delta;
      later.end += delta;
    }
  }
}
