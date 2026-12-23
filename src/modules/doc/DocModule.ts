import { apiUrl, apiRoots, FileWatcher, ServerFileLink, type FileLink } from '../../core/doc/FileLink';
import { CitePanel } from '../cite/CitePanel';
import {
  bibDisplayAuthor,
  bibDisplayTitle,
  citeKeys,
  frontmatterField,
  parseBib,
  resolveBibPath,
  type BibEntry,
} from '../cite/parseBib';

/**
 * Document editing mode: split markdown source + live PDF preview.
 * The preview is the REAL compiled PDF (server: pandoc -> typst), refreshed
 * ~500 ms after typing stops, so the page counter and the layout can never
 * disagree with what an export would produce. Source of truth stays the .md
 * on disk; everything here is a view of the current buffer.
 *
 * Compile needs a ServerFileLink (the server must know the .md path to place
 * temp files next to it and resolve ../figure/... refs); local FSA-opened
 * documents get editing + save but no preview.
 */

export interface DocModuleDeps {
  host: HTMLElement; // #stage-host
  status: (t: string) => void;
  onActiveChanged: (active: boolean) => void;
}

interface CompileResponse {
  ok: boolean;
  pages?: number;
  errors?: string;
  out?: string;
}

interface FitResponse {
  ok: boolean;
  target: number;
  pagesBefore: number;
  pagesAfter: number;
  md?: string;
  proposal: string[];
  advice?: string;
  errors?: string;
}

const DEBOUNCE_MS = 500;

/** `pages-max: N` from the leading frontmatter block (0 = no budget). */
export function pagesMax(md: string): number {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return 0;
  const p = /^\s*pages-max:\s*(\d+)\s*$/m.exec(m[1]);
  return p ? Number(p[1]) : 0;
}

export class DocModule {
  private root: HTMLDivElement;
  private textarea: HTMLTextAreaElement;
  private iframe: HTMLIFrameElement;
  private errBox: HTMLDivElement;
  private fitBox: HTMLDivElement;
  private dirtyMark: HTMLSpanElement;
  private link: FileLink | null = null;
  private watcher: FileWatcher | null = null;
  private name = '';
  private savedText = '';
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private compiling = false;
  private queued = false;
  private lastPages = 0;
  private citePanel: CitePanel;
  private refsBox: HTMLDivElement;
  private bibEntries: BibEntry[] = [];
  private bibKeys = new Set<string>();
  private bibLoaded = false;

  constructor(private deps: DocModuleDeps) {
    this.root = document.createElement('div');
    this.root.className = 'doc-editor';
    this.root.style.display = 'none';

    const src = document.createElement('div');
    src.className = 'doc-src';
    const bar = document.createElement('div');
    bar.className = 'doc-toolbar';
    const mk = (label: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      bar.append(b);
      return b;
    };
    mk('Export PDF', 'compile to pdf_files/<name>.pdf', () => void this.compile('pdf', true));
    mk('Export DOCX', 'pandoc -> .docx in pdf_files/ (citations resolved)', () => void this.compile('docx', true));
    mk('Export PPTX', 'pandoc -> .pptx in pdf_files/ (one slide per # heading)', () => void this.compile('pptx', true));
    mk('Cite', 'search the bib library, insert [@key] at the caret', () => this.citePanel.toggle());
    mk('Fit', 'shrink figures/margins/font to fit a page budget', () => {
      const ask = prompt('Fit to how many pages?', String(pagesMax(this.textarea.value) || 2));
      const n = ask ? parseInt(ask, 10) : NaN;
      if (Number.isFinite(n) && n >= 1) void this.fitTo(n);
    });
    mk('Bundle', 'tar.gz of doc + figures + bib + Makefile', () => void this.bundleDoc());
    mk('Refs', 'list of [@keys] used in this doc — click to jump', () => {
      this.refsBox.hidden = !this.refsBox.hidden;
      if (!this.refsBox.hidden) this.renderRefs();
    });
    this.dirtyMark = document.createElement('span');
    this.dirtyMark.className = 'doc-dirty';
    bar.append(this.dirtyMark);
    this.textarea = document.createElement('textarea');
    this.textarea.className = 'doc-text';
    this.textarea.spellcheck = false;
    this.textarea.addEventListener('input', () => this.onEdit());
    this.textarea.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        void this.save();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const { selectionStart: s, selectionEnd: t, value } = this.textarea;
        this.textarea.value = `${value.slice(0, s)}  ${value.slice(t)}`;
        this.textarea.selectionStart = this.textarea.selectionEnd = s + 2;
        this.onEdit();
      }
    });
    this.refsBox = document.createElement('div');
    this.refsBox.className = 'doc-refs';
    this.refsBox.hidden = true;
    src.append(bar, this.textarea, this.refsBox);
    this.citePanel = new CitePanel(src, (key) => this.insertAtCursor(`[@${key}]`));

    const prev = document.createElement('div');
    prev.className = 'doc-prev';
    this.iframe = document.createElement('iframe');
    this.iframe.className = 'doc-pdf';
    this.errBox = document.createElement('div');
    this.errBox.className = 'doc-err';
    this.errBox.hidden = true;
    this.fitBox = document.createElement('div');
    this.fitBox.className = 'doc-fit';
    this.fitBox.hidden = true;
    prev.append(this.iframe, this.errBox, this.fitBox);

    this.root.append(src, prev);
    deps.host.append(this.root);
  }

  get active(): boolean {
    return this.root.style.display !== 'none';
  }

  /** Open (or reload) a markdown document. */
  enter(name: string, text: string, link: FileLink | null): void {
    const same = this.active && this.link === link;
    this.root.style.display = 'flex';
    this.deps.onActiveChanged(true);
    this.name = name;
    if (!same) {
      this.setLink(link);
      this.textarea.value = text;
      this.savedText = text;
      this.setDirty(false);
      this.lastPages = 0;
    } else if (!this.dirty) {
      this.textarea.value = text;
      this.savedText = text;
    } else {
      this.deps.status(`${name} changed on disk, but you have unsaved edits — Ctrl+S to overwrite, or reload to discard`);
    }
    this.updateTitle();
    void this.loadBib(text);
    void this.compile('pdf');
    this.textarea.focus();
  }

  /** Create <repo>/tm/doc/<name>.md from the Nature or slides template and edit it. */
  async newDoc(kind: 'nature' | 'slides' = 'nature'): Promise<void> {
    const asked = prompt(`New ${kind === 'slides' ? 'slide deck' : 'document'} name (letters, digits, - and _):`, kind === 'slides' ? 'slides' : 'report');
    if (!asked) return;
    const safe = asked.trim().replace(/\.md$/i, '').replace(/[^A-Za-z0-9_-]/g, '_');
    if (safe) await this.newDocNamed(safe, kind);
  }

  async newDocNamed(safe: string, kind: 'nature' | 'slides' = 'nature'): Promise<void> {
    const roots = await apiRoots().catch(() => [] as string[]);
    if (roots.length === 0) {
      this.deps.status('New doc needs the ink file API (run via start.sh)');
      return;
    }
    const path = `${roots[0]}/tm/doc/${safe}.md`;
    const template = kind === 'slides'
      ? `---
title: ${safe.replace(/[_-]/g, ' ')}
style: slides
csl: nature.csl
bibliography: ../refs/library.bib
---

# ${safe.replace(/[_-]/g, ' ')}

One slide per \`#\` heading. Bullets, figures, and [@citations] all work.

![figure](../figure/002_spider.svg){width=60%}

# Second slide

Export with the Export PPTX button.
`
      : `---
title: ${safe.replace(/[_-]/g, ' ')}
style: nature
csl: nature.csl
bibliography: ../refs/library.bib
pages-max: 4
---

# Results

Type prose here. Cite with [@key] — the Cite button searches your library.

Figures: ![caption](../figure/002_spider.svg){width=42% placement=left}
puts the image beside the paragraphs that follow, resuming full width
at the next heading. Drop \`placement=left\` for a full-width figure.
`;
    try {
      const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(path)}`, { method: 'POST', body: template });
      if (!r.ok) {
        this.deps.status(`Create failed: ${(await r.text()).slice(0, 120)}`);
        return;
      }
      this.enter(`${safe}.md`, template, new ServerFileLink(path));
      this.deps.status(`Created ${path}`);
    } catch (err) {
      this.deps.status(`Create failed: ${String(err)}`);
    }
  }

  exit(): void {
    this.root.style.display = 'none';
    this.deps.onActiveChanged(false);
    this.citePanel.hide();
    this.refsBox.hidden = true;
    this.watcher?.stop();
    this.watcher = null;
    this.link = null;
  }

  async save(): Promise<void> {
    if (!this.link) {
      this.deps.status('No file link — use Open path… to open the .md from the server');
      return;
    }
    try {
      await this.link.write(this.textarea.value);
      this.savedText = this.textarea.value;
      this.setDirty(false);
      await this.watcher?.syncBaseline();
      this.deps.status(`Saved → ${this.link.label}`);
      void this.compile('pdf');
    } catch (err) {
      this.deps.status(`Save failed: ${String(err)}`);
    }
  }

  /** Insert text at the caret (used by the cite panel) and mark dirty. */
  insertAtCursor(text: string): void {
    const { selectionStart: s, selectionEnd: e, value } = this.textarea;
    this.textarea.value = `${value.slice(0, s)}${text}${value.slice(e)}`;
    this.textarea.selectionStart = this.textarea.selectionEnd = s + text.length;
    this.textarea.focus();
    this.onEdit();
  }

  // ---- fit + bundle + export (also driven from the command bar) -----------

  exportPdf(): void {
    void this.compile('pdf', true);
  }

  exportDocx(): void {
    void this.compile('docx', true);
  }

  exportPptx(): void {
    void this.compile('pptx', true);
  }

  searchCite(query: string): void {
    this.citePanel.search(query);
  }

  /** Knob loop on the server; shows an Apply/Dismiss proposal on success. */
  async fitTo(pages: number): Promise<void> {
    if (!(this.link instanceof ServerFileLink)) {
      this.deps.status('fit needs a server file (Open path…)');
      return;
    }
    this.deps.status(`fitting to ${pages} pages — compiling…`);
    try {
      const r = await fetch(apiUrl(`fit?path=${encodeURIComponent(this.link.path)}&pages=${pages}`), {
        method: 'POST',
        body: this.textarea.value,
      });
      const j = (await r.json()) as FitResponse;
      if (!j.ok) {
        this.deps.status(`fit failed: ${(j.errors ?? 'unknown error').slice(0, 160)}`);
        return;
      }
      const lines = [...j.proposal];
      if (j.advice) lines.push(j.advice);
      this.showFit(j, lines);
    } catch (err) {
      this.deps.status(`fit request failed: ${String(err)}`);
    }
  }

  private showFit(j: FitResponse, lines: string[]): void {
    this.fitBox.replaceChildren();
    const head = document.createElement('b');
    head.textContent = `fit ${j.pagesBefore} → ${j.pagesAfter} pages (target ${j.target})`;
    this.fitBox.append(head);
    for (const l of lines) {
      const li = document.createElement('div');
      li.textContent = `• ${l}`;
      this.fitBox.append(li);
    }
    if (j.md) {
      const btns = document.createElement('div');
      btns.className = 'doc-fit-btns';
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.textContent = 'Apply';
      apply.addEventListener('click', () => {
        this.textarea.value = j.md as string;
        this.fitBox.hidden = true;
        this.onEdit();
        this.deps.status('fit applied — review the diff, Ctrl+S to keep');
      });
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.textContent = 'Dismiss';
      dismiss.addEventListener('click', () => {
        this.fitBox.hidden = true;
      });
      btns.append(apply, dismiss);
      this.fitBox.append(btns);
    }
    this.fitBox.hidden = false;
  }

  async bundleDoc(): Promise<void> {
    if (!(this.link instanceof ServerFileLink)) {
      this.deps.status('bundle needs a server file (Open path…)');
      return;
    }
    this.deps.status('bundling…');
    try {
      const r = await fetch(apiUrl(`bundle?path=${encodeURIComponent(this.link.path)}`), { method: 'POST' });
      const j = (await r.json()) as { ok: boolean; out?: string; files?: string[]; missing?: string[]; errors?: string };
      if (!j.ok) {
        this.deps.status(`bundle failed: ${(j.errors ?? '').slice(0, 160)}`);
        return;
      }
      const miss = j.missing?.length ? ` — missing: ${j.missing.join(', ')}` : '';
      this.deps.status(`Bundled ${j.files?.length ?? 0} files → ${j.out}${miss}`);
    } catch (err) {
      this.deps.status(`bundle request failed: ${String(err)}`);
    }
  }

  // ---- used-refs sidebar ----------------------------------------------------

  private renderRefs(): void {
    const used = [...new Set(citeKeys(this.textarea.value))];
    const byKey = new Map(this.bibEntries.map((e) => [e.key, e]));
    this.refsBox.replaceChildren();
    const head = document.createElement('b');
    head.textContent = `used in this doc (${used.length})`;
    this.refsBox.append(head);
    for (const key of used) {
      const e = byKey.get(key);
      const row = document.createElement('div');
      row.className = e ? 'doc-ref-row' : 'doc-ref-row warn';
      const who = document.createElement('b');
      who.textContent = e ? `${bibDisplayAuthor(e)}${e.fields.year ? ` (${e.fields.year})` : ''}` : key;
      const title = document.createElement('span');
      title.textContent = e ? bibDisplayTitle(e) : '⚠ not in library';
      row.append(who, title);
      row.title = `@${key} — click to jump`;
      row.addEventListener('click', () => this.jumpToKey(key));
      this.refsBox.append(row);
    }
    if (this.bibLoaded) {
      const unused = this.bibEntries.filter((e) => !used.includes(e.key));
      const det = document.createElement('details');
      const sum = document.createElement('summary');
      sum.textContent = `not cited (${unused.length})`;
      det.append(sum);
      for (const e of unused) {
        const row = document.createElement('div');
        row.className = 'doc-ref-row unused';
        row.textContent = `${bibDisplayAuthor(e)}${e.fields.year ? ` (${e.fields.year})` : ''} — ${bibDisplayTitle(e)}`;
        row.title = `click to insert [@${e.key}] at the caret`;
        row.addEventListener('click', () => {
          this.insertAtCursor(`[@${e.key}]`);
          this.renderRefs();
        });
        det.append(row);
      }
      this.refsBox.append(det);
    }
  }

  private jumpToKey(key: string): void {
    const idx = this.textarea.value.indexOf(`@${key}`);
    if (idx < 0) return;
    this.textarea.focus();
    this.textarea.setSelectionRange(idx, idx + key.length + 1);
  }

  // ---- citations ----------------------------------------------------------

  /** Fetch + parse the frontmatter `bibliography:` file (cite panel + lint). */
  private async loadBib(md: string): Promise<void> {
    this.bibLoaded = false;
    this.bibKeys = new Set();
    this.bibEntries = [];
    this.citePanel.setEntries([]);
    const ref = frontmatterField(md, 'bibliography');
    if (!(this.link instanceof ServerFileLink) || !ref) return;
    try {
      const bibPath = resolveBibPath(this.link.path, ref);
      const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(bibPath)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const entries = parseBib(await r.text());
      this.bibEntries = entries;
      this.bibKeys = new Set(entries.map((e) => e.key));
      this.bibLoaded = true;
      this.citePanel.setEntries(entries);
      this.updateTitle();
    } catch (err) {
      this.deps.status(`bibliography "${ref}" not loaded: ${String(err)} — cite lint off`);
    }
  }

  // ---- compile loop -------------------------------------------------------

  private onEdit(): void {
    this.setDirty(this.textarea.value !== this.savedText);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.compile('pdf'), DEBOUNCE_MS);
  }

  private async compile(to: 'pdf' | 'docx' | 'pptx', final = false): Promise<void> {
    if (!(this.link instanceof ServerFileLink)) {
      this.deps.status(`${this.name} — preview needs a server file (Open path…)`);
      return;
    }
    if (this.compiling) {
      this.queued = true;
      return;
    }
    this.compiling = true;
    try {
      const q = `compile?path=${encodeURIComponent(this.link.path)}&to=${to}${final ? '&final=1' : ''}`;
      const r = await fetch(apiUrl(q), { method: 'POST', body: this.textarea.value });
      const j = (await r.json()) as CompileResponse;
      if (j.ok && to === 'pdf' && j.out) {
        this.errBox.hidden = true;
        this.iframe.src = `${apiUrl('file')}?path=${encodeURIComponent(j.out)}&v=${Date.now()}`;
        this.lastPages = j.pages ?? 0;
        this.updateTitle();
        if (final) this.deps.status(`Exported pdf_files/${this.name.replace(/\.md$/i, '')}.pdf (${this.lastPages} pages)`);
      } else if (j.ok && (to === 'docx' || to === 'pptx')) {
        this.deps.status(`Exported ${j.out ?? to}`);
      } else {
        this.errBox.textContent = j.errors ?? 'compile failed';
        this.errBox.hidden = false;
        this.deps.status('compile error — see panel over the preview');
      }
    } catch (err) {
      this.deps.status(`compile request failed: ${String(err)}`);
    } finally {
      this.compiling = false;
      if (this.queued && to === 'pdf') {
        this.queued = false;
        void this.compile('pdf');
      }
    }
  }

  // ---- chrome -------------------------------------------------------------

  private setLink(link: FileLink | null): void {
    this.watcher?.stop();
    this.link = link;
    if (link) {
      this.watcher = new FileWatcher(link, () => void this.reloadFromDisk(), () => {});
      this.watcher.start();
    }
  }

  private async reloadFromDisk(): Promise<void> {
    if (!this.link) return;
    if (this.dirty) {
      this.deps.status(`${this.name} changed on disk, but you have unsaved edits — Ctrl+S to overwrite, or reopen to discard`);
      return;
    }
    try {
      const text = await this.link.read();
      this.textarea.value = text;
      this.savedText = text;
      this.setDirty(false);
      void this.compile('pdf');
      this.deps.status(`Reloaded ${this.name} (changed on disk)`);
    } catch {
      /* transient; watcher retries */
    }
  }

  private setDirty(d: boolean): void {
    this.dirty = d;
    this.dirtyMark.textContent = d ? '● unsaved' : '';
    this.updateTitle();
  }

  private updateTitle(): void {
    const max = pagesMax(this.textarea.value);
    const pages = this.lastPages > 0 ? ` · ${this.lastPages}${max > 0 ? ` / ${max}` : ''} pages` : '';
    let warn = '';
    if (this.bibLoaded) {
      const unknown = [...new Set(citeKeys(this.textarea.value))].filter((k) => !this.bibKeys.has(k));
      if (unknown.length > 0) warn = ` · ⚠ not in library: ${unknown.join(', ')}`;
    }
    if (!this.refsBox.hidden) this.renderRefs();
    this.deps.status(`${this.name}${pages}${this.dirty ? ' · unsaved' : ''}${warn}`);
  }
}
