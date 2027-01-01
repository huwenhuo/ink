import {
  apiActiveBib,
  apiUrl,
  apiExists,
  apiInkwell,
  apiRoots,
  apiWriteFile,
  FileWatcher,
  relpath,
  ServerFileLink,
  type FileLink,
} from '../../core/doc/FileLink';
import { styleTemplate } from '../../core/doc/templates';
import { CitePanel } from '../cite/CitePanel';
import { CodeEditor } from '../../ui/CodeEditor';
import { PagePreview, type PageAction, type PageImgData, type ParaData } from './PagePreview';
import { addAfterSplice, deleteSplice, moveSplice, relocateSplices, type Splice } from './pageEdit';
import { buildGestureBar } from './gestureBar';
import { HtmlEdit, type RenderOpts, type SurfaceBlock } from '../../surface';
import { makeSplitter } from '../../ui/splitter';
import { StylePane, selectorsForLine } from './StylePane';
import { anchorOf, listAnchors, reanchorFigure, stripPlacement } from './mdAnchors';
import { parseStyle, upsertRule } from '../../../plugins/ink-style';
import {
  bibDisplayAuthor,
  bibDisplayTitle,
  citeKeys,
  frontmatterField,
  paperUrl,
  parseBib,
  resolveBibPath,
  type BibEntry,
} from '../cite/parseBib';
import { buildChecklist, imagePaths, wordCount, wordsMax, type CheckRow } from './docStats';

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
  onMode: (m: 'NORMAL' | 'INSERT' | 'VISUAL') => void;
  /** toolbar element the open-doc tab strip renders into */
  tabHost: HTMLElement;
  /** open any server file in its own editor (figure click → SVG editor) */
  openPath: (path: string) => void;
  /** `:open <arg>` from the ex line (App resolves relative paths + opens) */
  openEx?: (arg: string) => void;
  /** Tab completion for the `:open` arg */
  completeEx?: (arg: string) => Promise<string | null>;
  /** last tab closed — leave doc mode */
  onEmpty?: () => void;
}

/** remembered preview surface; migrates the old boolean pageView setting */
function loadView(): 'pages' | 'pdf' | 'edit' {
  const v = localStorage.getItem('ink.doc.view');
  if (v === 'pages' || v === 'pdf' || v === 'edit') return v;
  return localStorage.getItem('ink.doc.pageView') === '0' ? 'pdf' : 'pages';
}

/** join a md-relative image path onto a directory, collapsing ./ and ../ */
function resolveRel(dir: string, rel: string): string {
  if (rel.startsWith('/')) return rel;
  const out: string[] = [];
  for (const s of `${dir}/${rel}`.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return `/${out.join('/')}`;
}

/** One opened document: the buffer as last seen by the tab bar, so an
 *  unsaved one survives switching away and back (never written anywhere). */
interface DocTab {
  key: string;
  link: FileLink | null;
  name: string;
  text: string;
  dirty: boolean;
}

interface FigurePlacement {
  label: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CompileResponse {
  ok: boolean;
  pages?: number;
  errors?: string;
  out?: string;
  figures?: FigurePlacement[];
  paras?: ParaData[];
  pageImgs?: PageImgData[];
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


/** `pages-max: N` from the leading frontmatter block (0 = no budget). */
export function pagesMax(md: string): number {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return 0;
  const p = /^\s*pages-max:\s*(\d+)\s*$/m.exec(m[1]);
  return p ? Number(p[1]) : 0;
}

export class DocModule {
  private root: HTMLDivElement;
  private srcPane: HTMLElement;
  private editor: CodeEditor;
  private prevEl!: HTMLElement;
  private splitEl!: HTMLElement;
  private renderBtn: HTMLButtonElement | null = null;
  private iframe: HTMLIFrameElement;
  private pageView: PagePreview;
  private htmlEdit: HtmlEdit;
  /** P2a gesture bar for the Edit view (the Page view has its own) */
  private editBar!: HTMLDivElement;
  private editBarI = -1;
  private viewSeg: HTMLDivElement;
  /** which preview surface is showing: page images | native PDF | editable HTML */
  private view: 'pages' | 'pdf' | 'edit' = loadView();
  /** last compile's block→page map + count, so the Edit view can show breaks */
  private pageByBlock?: Map<number, number>;
  private pageCount = 0;
  /** the buffer text the last compile ran on (page-break staleness) */
  private compiledText = '';
  private errBox: HTMLDivElement;
  private fitBox: HTMLDivElement;
  private pendingBox: HTMLDivElement; // "Rendering x.md…" while a fresh doc compiles
  private lastSyncedPara = -1; // editor→page scroll sync: last block we scrolled to
  /** the PDF iframe's URL without fragment; the native viewer can only be
   *  re-pointed (src + #page=N reloads it at that page), never scrolled */
  private pdfSrc = '';
  private lastSyncedPdfPage = -1;
  private dirtyMark: HTMLSpanElement;
  private link: FileLink | null = null;
  private watcher: FileWatcher | null = null;
  private name = '';
  private openDocs: DocTab[] = [];
  private tabBar: HTMLElement;
  private savedText = '';
  private dirty = false;
  /** a page edit is in flight (caret inside an Edit-view block) */
  private editLocked = false;
  /** a page edit was made and not yet saved — the Edit segment says Save */
  private pagePending = false;
  /** talk mode: preview only, browser full screen */
  private presenting = false;
  /** one PNG per page from the last compile — the slideshow surface */
  private slideUrls: string[] = [];
  private slideBox?: HTMLDivElement;
  private slideImg?: HTMLImageElement;
  private slideNum?: HTMLSpanElement;
  private slideIdx = 0;
  private compiling = false;
  private queued = false;
  private lastPages = 0;
  /** where each labeled figure landed in the last compiled PDF */
  private figPages = new Map<string, FigurePlacement>();
  private citePanel: CitePanel;
  private refsBox: HTMLDivElement;
  private checkBox: HTMLDivElement;
  private placeBox: HTMLDivElement;
  private tocBox: HTMLDivElement;
  private tocList: HTMLDivElement;
  private tocSplit: HTMLDivElement;
  /** folded TOC subtrees, keyed by section number (1, 2.1, …) */
  private tocFolded = new Set<string>();
  private stylePane: StylePane;
  private stylePath: string | null = null;
  private bibEntries: BibEntry[] = [];
  private bibKeys = new Set<string>();
  private bibLoaded = false;

  constructor(private deps: DocModuleDeps) {
    this.root = document.createElement('div');
    this.root.className = 'doc-editor';
    this.root.style.display = 'none';

    const src = document.createElement('div');
    src.className = 'doc-src';
    this.srcPane = src;
    this.tabBar = deps.tabHost;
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
    // Symbols only — thirteen words would wrap the toolbar; every button
    // carries its meaning in the hover tooltip (PDF export lives in the
    // command bar: `export pdf`).
    mk('📄', 'export DOCX to pdf_files/ (citations resolved)', () => void this.compile('docx', true));
    mk('🎞', 'export PPTX to pdf_files/ (one slide per # heading)', () => void this.compile('pptx', true));
    mk('🔖', 'Cite: search the bib library, insert [@key] at the caret', () => this.citePanel.toggle());
    // Fit and Bundle have buttons no longer — `fit <n>` / `bundle` in the
    // command bar (see CommandBar docCommand)
    mk('📑', 'Used refs: [@keys] used in this doc — click to jump', () => {
      this.refsBox.hidden = !this.refsBox.hidden;
      if (!this.refsBox.hidden) this.renderRefs();
    });
    mk('☰', 'Contents: heading outline of this doc — click jumps the caret (preview follows)', () =>
      this.toggleToc(),
    );
    // Check has no button — `check` in the command bar (see toggleCheck)
    mk('🎨', 'Style: show/edit the stylesheet — the rule for the current line glows', () => {
      if (!this.stylePath) {
        this.deps.status('this doc has no `stylesheet:` in its frontmatter');
        return;
      }
      this.stylePane.toggle();
      if (this.stylePane.shown) this.revealStyleRule();
    });
    mk('📍', 'Place: pin figures to page corners — writes figure#label { at: … } into the stylesheet', () => {
      if (!this.stylePath) {
        this.deps.status('this doc has no `stylesheet:` in its frontmatter');
        return;
      }
      this.placeBox.hidden = !this.placeBox.hidden;
      if (!this.placeBox.hidden) this.renderPlace();
    });
    mk('👁', 'Preview: show/hide the PDF pane (remembered)', () => {
      this.setPrev(this.prevEl.hidden);
      if (!this.prevEl.hidden) void this.compile('pdf');
    });
    mk('⬇', 'Save PDF: download the compiled PDF to your computer', () => void this.downloadPdf());
    mk('📽', 'Present: talk mode, the preview alone full screen — Esc or click again to exit', () =>
      void this.togglePresent(),
    );
    this.renderBtn = mk('🔄', 'Render: compile the PDF now — nothing compiles while you type', () =>
      void this.compile('pdf'),
    );
    this.dirtyMark = document.createElement('span');
    this.dirtyMark.className = 'doc-dirty';
    bar.append(this.dirtyMark);
    this.editor = new CodeEditor(
      () => this.onEdit(),
      () => this.save(),
      (m) => this.deps.onMode(m),
    );
    // `:q` closes this doc's tab — the same handler the tab's ✕ runs,
    // so its save-first behavior (and last-tab exit) comes along
    this.editor.onQuit = () => {
      const t = this.openDocs.find((d) => d.link === this.link);
      if (t) void this.closeTab(t);
    };
    this.editor.onOpen = (arg) => this.deps.openEx?.(arg);
    this.editor.onComplete = (arg) => this.deps.completeEx?.(arg) ?? Promise.resolve(null);
    this.editor.setAssistant(async (action, text) => {
      const r = await fetch(apiUrl('ask'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, text }),
      });
      const j = (await r.json()) as { ok: boolean; text?: string; errors?: string };
      if (!j.ok) throw new Error(j.errors ?? 'request failed');
      return j.text ?? '';
    }, (msg) => this.deps.status(msg));
    this.refsBox = document.createElement('div');
    this.refsBox.className = 'doc-refs';
    this.refsBox.hidden = true;
    this.checkBox = document.createElement('div');
    this.checkBox.className = 'doc-check';
    this.checkBox.hidden = true;
    this.placeBox = document.createElement('div');
    this.placeBox.className = 'doc-place';
    this.placeBox.hidden = true;
    // heading outline, docked left where the element tree sits in svg mode
    this.tocBox = document.createElement('div');
    this.tocBox.className = 'doc-toc';
    this.tocBox.hidden = true;
    const tocTitle = document.createElement('div');
    tocTitle.className = 'tree-title';
    tocTitle.textContent = 'Contents';
    this.tocList = document.createElement('div');
    this.tocBox.append(tocTitle, this.tocList);
    this.stylePane = new StylePane({
      onSave: (text) => this.saveStyle(text),
      onDirty: () => this.updateTitle(),
      status: (t) => this.deps.status(t),
      onMode: (m) => this.deps.onMode(m),
    });
    this.editor.onCursor = () => {
      if (this.stylePane.shown) this.revealStyleRule();
      this.syncPreviewToCursor();
    };
    src.append(bar, this.editor.element, this.refsBox, this.checkBox, this.placeBox, this.stylePane.element);
    this.citePanel = new CitePanel(src, (key) => this.insertAtCursor(`[@${key}]`));

    const prev = document.createElement('div');
    prev.className = 'doc-prev';
    this.iframe = document.createElement('iframe');
    this.iframe.className = 'doc-pdf';
    this.pageView = new PagePreview(
      (p) => this.pickPara(p),
      (a, p) => this.pageAction(a, p),
      (p) => this.guardedText(p),
      (p, text) => this.commitPara(p, text),
      (fig, target, side) => this.relocateFigure(fig, target, side),
    );
    this.htmlEdit = new HtmlEdit({
      // a content edit from the surface: splice the .md buffer (the .style
      // has its own owner, the Style pane — the two never mix)
      spliceMd: (start, end, newMd) => {
        const v = this.editor.value;
        if (v.slice(start, end) === newMd) return;
        this.editor.value = v.slice(0, start) + newMd + v.slice(end);
        this.onEdit();
      },
      imgSrc: (rel) => {
        if (/^(https?:|data:)/.test(rel)) return rel;
        const p = this.link instanceof ServerFileLink ? this.link.path : '';
        if (!p) return '';
        const dir = p.slice(0, p.lastIndexOf('/'));
        return `${apiUrl('file')}?path=${encodeURIComponent(resolveRel(dir, rel))}`;
      },
      // the Edit view renders fonts/sizes/placement from the same .style the
      // typst backend consumes (one source, two renderers). This assignment
      // is also the drift guard: the surface declares HtmlStyle locally, so
      // renaming or retyping a mirrored field in parseStyle fails tsc here.
      style: () => parseStyle(this.stylePane.current),
      // caret in a paragraph → show its markdown, like Page's click-to-jump,
      // and offer the structural gestures on it (P2a, Edit-view flavor)
      onBlockFocus: (i) => {
        const r = this.htmlEdit.blockRange(i);
        if (r) this.editor.selectRange(r.start, r.end);
        this.showEditBar(i);
      },
      // deliberate friction: while a page-edit is in flight the source pane
      // is read-only and dimmed — commit (click away) before writing there.
      onEditLock: (locked) => {
        this.editor.setEditable(!locked);
        this.srcPane.classList.toggle('locked', locked);
        if (locked) this.deps.status('editing on the page — click Save (or click away) to commit');
        this.editLocked = locked;
        // the surface unlocks BEFORE committing (focusout order), so the
        // dirty read below is one commit behind; pagePending is a "needs
        // your Save click" hint, not a diff check — set it on every leave.
        if (!locked) this.pagePending = true;
        this.updateEditSeg();
      },
    });
    this.viewSeg = document.createElement('div');
    this.viewSeg.className = 'pv-seg';
    const seg = (v: 'pages' | 'pdf' | 'edit', label: string, title: string): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.dataset.v = v;
      // clicking the ALREADY-active segment means "refresh this preview":
      // typing never recompiles or re-renders, it only pulses this button.
      // Exception: the Edit segment doubles as Save while a page edit is
      // in flight or pending — clicking it commits + saves, then says Edit.
      b.addEventListener('click', () => {
        if (v === 'edit' && this.view === 'edit' && (this.editLocked || this.pagePending)) {
          void this.savePageEdit();
        } else if (this.view === v) this.refreshPreview();
        else this.setView(v);
      });
      this.viewSeg.append(b);
    };
    seg('pages', 'Page', 'interactive page images (click a paragraph to jump to its source) — click again to re-render after typing');
    seg('pdf', 'PDF', 'native PDF viewer (text selection, search) — click again to recompile');
    seg('edit', 'Edit', 'edit paragraphs right on the page — writes markdown back into the source; click again to re-render after typing');
    this.errBox = document.createElement('div');
    this.errBox.className = 'doc-err';
    this.errBox.hidden = true;
    this.fitBox = document.createElement('div');
    this.fitBox.className = 'doc-fit';
    this.fitBox.hidden = true;
    this.pendingBox = document.createElement('div');
    this.pendingBox.className = 'pv-pending';
    this.pendingBox.hidden = true;
    this.editBar = buildGestureBar((a) => this.editBlockAction(a), true);
    prev.append(
      this.iframe,
      this.pageView.element,
      this.htmlEdit.element,
      this.errBox,
      this.fitBox,
      this.pendingBox,
      this.viewSeg,
      this.editBar,
    );
    // focus leaving the surface (source editor, elsewhere) retires the bar —
    // deferred so a bar-button click (which blurs the block first) can
    // answer "is the new focus one of mine?" before deciding
    this.htmlEdit.element.addEventListener('focusout', () => {
      setTimeout(() => {
        const ae = document.activeElement;
        if (!this.htmlEdit.element.contains(ae) && !this.editBar.contains(ae)) this.hideEditBar();
      }, 0);
    });

    const split = document.createElement('div');
    // drag the Contents panel's right edge to any width (persisted)
    this.tocSplit = document.createElement('div');
    this.tocSplit.className = 'toc-split';
    this.tocSplit.hidden = true;
    const tocSplit = this.tocSplit;
    makeSplitter({ handle: tocSplit, target: this.tocBox, prop: 'flexBasis', min: 160, storageKey: 'ink.doc.tocW' });
    this.root.append(this.tocBox, tocSplit, src, split, prev);
    makeSplitter({ handle: split, target: src, prop: 'flexBasis', min: 260, storageKey: 'ink.doc.srcW' });
    this.prevEl = prev;
    this.splitEl = split;
    if (localStorage.getItem('ink.doc.prev') === '0') this.setPrev(false);
    deps.host.append(this.root);
    // Esc (or the viewer's own exit button) leaves full screen: leave talk
    // mode with it, so the source pane is never left invisibly hidden
    document.addEventListener('fullscreenchange', () => {
      if (this.presenting && !document.fullscreenElement) this.setPresent(false);
    });
  }

  get active(): boolean {
    return this.root.style.display !== 'none';
  }

  /** Unsaved edits exist (drives the beforeunload guard). */
  get unsaved(): boolean {
    return this.dirty || this.stylePane.unsaved;
  }

  private setPrev(show: boolean): void {
    this.prevEl.hidden = !show;
    this.splitEl.hidden = !show;
    localStorage.setItem('ink.doc.prev', show ? '1' : '0');
  }

  /**
   * Talk mode: the preview alone in browser full screen. The fullscreen
   * request must ride the click gesture, so it goes out BEFORE any compile
   * await; a compile still pending just fills the (already full-screen)
   * pane when it lands. Esc leaves via the browser's own exit, which the
   * fullscreenchange listener below turns off the mode too.
   */
  private async togglePresent(): Promise<void> {
    if (this.presenting) {
      this.setPresent(false);
      return;
    }
    this.setPrev(true);
    this.setPresent(true);
    try {
      await this.root.requestFullscreen();
    } catch {
      // no fullscreen (or no gesture): undo the mode, keep the preview pane
      this.setPresent(false);
      this.deps.status('the browser refused full screen — try again from the Present button click');
    }
    if (this.slideUrls.length === 0) await this.compile('pdf');
  }

  private setPresent(on: boolean): void {
    this.presenting = on;
    this.root.classList.toggle('presenting', on);
    if (on && this.slideUrls.length) this.showSlides();
    else this.hideSlides();
    if (!on && document.fullscreenElement === this.root) void document.exitFullscreen().catch(() => {});
  }

  /* ---- slideshow (present mode with compiled pages) ---- */

  private slideKeys = (e: KeyboardEvent): void => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) {
      e.preventDefault();
      this.slideTo(this.slideIdx + 1);
    } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) {
      e.preventDefault();
      this.slideTo(this.slideIdx - 1);
    } else if (e.key === 'Home') this.slideTo(0);
    else if (e.key === 'End') this.slideTo(this.slideUrls.length - 1);
  };

  private showSlides(): void {
    if (!this.slideBox) {
      this.slideBox = document.createElement('div');
      this.slideBox.className = 'doc-slides';
      this.slideImg = document.createElement('img');
      this.slideNum = document.createElement('span');
      this.slideBox.append(this.slideImg, this.slideNum);
      // left third goes back, the rest forward — no controls to hit
      this.slideBox.addEventListener('click', (e) =>
        this.slideTo(this.slideIdx + (e.clientX < window.innerWidth / 3 ? -1 : 1)),
      );
      this.root.appendChild(this.slideBox);
    }
    if (this.slideBox.hidden) this.slideIdx = 0; // fresh show; a recompile mid-talk keeps the page
    this.slideBox.hidden = false;
    this.paintSlide();
    window.addEventListener('keydown', this.slideKeys);
  }

  private hideSlides(): void {
    if (this.slideBox) this.slideBox.hidden = true;
    window.removeEventListener('keydown', this.slideKeys);
  }

  private slideTo(i: number): void {
    this.slideIdx = Math.max(0, Math.min(this.slideUrls.length - 1, i));
    this.paintSlide();
  }

  private paintSlide(): void {
    if (!this.slideImg || !this.slideNum || !this.slideUrls.length) return;
    this.slideImg.src = this.slideUrls[this.slideIdx];
    this.slideNum.textContent = `${this.slideIdx + 1} / ${this.slideUrls.length}`;
    const nx = new Image();
    nx.src = this.slideUrls[Math.min(this.slideUrls.length - 1, this.slideIdx + 1)];
  }

  /** Download the last compiled PDF. The server copy lives in the doc's
   *  hidden .ink-build/ and is overwritten by the next compile — this is
   *  the way to get it onto the laptop. */
  private async downloadPdf(): Promise<void> {
    if (!this.pdfSrc) await this.compile('pdf');
    if (!this.pdfSrc) {
      this.deps.status('nothing to download — the PDF did not compile');
      return;
    }
    try {
      const blob = await (await fetch(this.pdfSrc)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const label = this.link instanceof ServerFileLink ? this.link.label : 'document';
      a.download = label.replace(/\.(md|markdown)$/i, '') + '.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      this.deps.status(`downloading ${a.download}`);
    } catch (err) {
      this.deps.status(`PDF download failed: ${String(err)}`);
    }
  }

  /** Open (or reload) a markdown document. */
  enter(name: string, text: string, link: FileLink | null): void {
    const same = this.active && this.link === link;
    // stash BEFORE this.name/this.link change — stash() reads both to find
    // and update the outgoing tab's record
    if (!same) this.stash();
    // the tab a new one should land beside (Chrome inserts right of the
    // tab you opened from) — same lookup must happen before the switch too
    const fromKey = this.active ? this.openDocs.find((d) => this.isActiveTab(d))?.key ?? null : null;
    this.root.style.display = 'flex';
    this.deps.onActiveChanged(true);
    this.name = name;
    if (!same) {
      this.setLink(link);
      this.editor.value = text;
      this.savedText = text;
      this.setDirty(false);
      this.lastPages = 0;
      this.lastSyncedPara = -1;
      this.figPages.clear();
      this.pageView.clear();
      // page breaks belong to the old doc's last compile — drop them
      this.pageByBlock = undefined;
      this.pageCount = 0;
      this.compiledText = '';
      this.htmlEdit.render(text, this.editBlocks(text), this.editOpts()); // honest even while hidden
      // the old doc's render must not linger: blank it and say what's coming
      this.iframe.src = 'about:blank';
      this.pdfSrc = '';
      this.lastSyncedPdfPage = -1;
      this.errBox.hidden = true;
      this.pendingBox.textContent = `Rendering ${name}…`;
      this.pendingBox.hidden = false;
      // slides + the native PDF viewer are a bad match: every jump (TOC,
      // cursor sync) reloads the whole PDF, and landscape pages render
      // tiny. The Page surface scrolls smoothly and is what Present uses
      // anyway — open slides there WITHOUT touching the stored preference
      if (frontmatterField(text, 'style') === 'slides' && this.view === 'pdf') this.view = 'pages';
      this.applyView();
    } else if (!this.dirty) {
      this.editor.value = text;
      this.savedText = text;
      this.htmlEdit.render(text, this.editBlocks(text), this.editOpts());
    } else {
      this.deps.status(`${name} changed on disk, but you have unsaved edits — Ctrl+S to overwrite, or reload to discard`);
    }
    // the sheet may reference a different file now (frontmatter edited)
    const sheetRef = frontmatterField(this.editor.value, 'stylesheet');
    const curName = this.stylePath ? this.stylePath.replace(/^.*\//, '') : '';
    if (sheetRef !== curName) void this.loadStyle(this.editor.value);
    this.updateTitle();
    this.updateRefOptions();
    if (!this.tocBox.hidden) this.renderToc();
    void this.updateIncludeOptions();
    void this.loadBib(text);
    void this.loadStyle(text);
    void this.compile('pdf');
    this.registerTab(name, link, this.editor.value, fromKey);
    this.editor.focus();
  }

  // ---- tabs ----------------------------------------------------------------

  private static tabKey(link: FileLink | null, name: string): string {
    return link instanceof ServerFileLink ? link.path : `mem:${name}`;
  }

  /** Write the live editor state back into the current tab record. */
  private stash(): void {
    if (!this.active) return; // exit() already stashed; a stale editor must never overwrite
    const t = this.openDocs.find((d) => d.link === this.link || (this.link === null && d.key === DocModule.tabKey(null, this.name)));
    if (t) {
      t.text = this.editor.value;
      t.dirty = this.dirty;
      t.name = this.name;
    }
  }

  private registerTab(name: string, link: FileLink | null, text: string, afterKey: string | null): void {
    const key = DocModule.tabKey(link, name);
    let t = this.openDocs.find((d) => d.key === key);
    if (!t) {
      t = { key, link, name, text, dirty: false };
      // Chrome-style: a new tab lands just right of the tab it was opened
      // from; with no doc on screen (svg/style mode) it goes to the end.
      const ai = afterKey === null ? -1 : this.openDocs.findIndex((d) => d.key === afterKey);
      this.openDocs.splice(ai >= 0 ? ai + 1 : this.openDocs.length, 0, t);
    }
    t.link = link;
    t.name = name;
    if (!t.dirty) t.text = text;
    this.renderTabs();
  }

  /** Close every tab — the start screen. `exit()` only leaves the view and
   *  keeps the strip, which is right for switching modes and wrong for Close. */
  closeAll(): void {
    this.openDocs = [];
    this.renderTabs();
  }

  /** Server paths of every tab, strip order. A new unsaved doc has no path and
   *  cannot be restored, so it is simply not in the list. */
  get openPaths(): string[] {
    return this.openDocs
      .map((d) => (d.link instanceof ServerFileLink ? d.link.path : null))
      .filter((p): p is string => p !== null);
  }

  /** The tab on screen, or null while another mode is showing. */
  get activePath(): string | null {
    return this.active && this.link instanceof ServerFileLink ? this.link.path : null;
  }

  /**
   * Rebuild the strip after a reload without entering anything: entering
   * compiles, and a typst compile per doc at startup is the slowest possible
   * way to say "open". The text is still read now — a tab holding an empty
   * buffer would be one Ctrl+S away overwriting the real file, and a file that
   * cannot be read any more is not a tab worth restoring.
   */
  async restoreTabs(paths: string[]): Promise<void> {
    for (const p of paths) {
      const name = p.replace(/^.*\//, '');
      const link = new ServerFileLink(p);
      const key = DocModule.tabKey(link, name);
      if (this.openDocs.some((d) => d.key === key)) continue;
      try {
        this.openDocs.push({ key, link, name, text: await link.read(), dirty: false });
      } catch {
        /* gone from disk */
      }
    }
    this.renderTabs();
  }

  /** Click a tab — works while doc mode is in the background (unified
   *  tab strip: clicking a doc tab from svg mode re-enters doc mode). */
  private async switchTo(t: DocTab): Promise<void> {
    if (this.active && t.link === this.link) return;
    this.stash();
    if (this.stylePane.unsaved) await this.stylePane.save().catch(() => {});
    let text = t.text;
    if (!t.dirty && t.link) {
      try {
        text = await t.link.read();
      } catch {
        /* stale copy beats an empty pane */
      }
    }
    this.enter(t.name, text, t.link);
    this.deps.status(`${t.name} (${this.openDocs.length} open)`);
  }

  private async closeTab(t: DocTab): Promise<void> {
    if (t.link === this.link && this.dirty) await this.save();
    else if (t.dirty && t.link) {
      // background tab: its unsaved edits live in t.text
      try {
        await t.link.write(t.text);
        t.dirty = false;
      } catch {
        /* save() reports; the tab still closes */
      }
    }
    const idx = this.openDocs.findIndex((d) => d.key === t.key);
    this.openDocs = this.openDocs.filter((d) => d.key !== t.key);
    // closing the last-active tab while doc mode is backgrounded just
    // removes it — the user stays in the figure editor, no surprise re-entry
    if (
      this.active &&
      (t.link === this.link || (this.link === null && t.key === DocModule.tabKey(null, this.name)))
    ) {
      // Chrome: land on the right neighbor (same index after the removal),
      // or the left one when closing the last tab
      const next = this.openDocs[Math.min(idx, this.openDocs.length - 1)];
      if (next) await this.switchTo(next);
      else {
        this.exit();
        this.deps.onEmpty?.();
        return;
      }
    }
    this.renderTabs();
  }

  /** The tab currently on screen (none while doc mode is backgrounded —
   *  this.link is null then, and a mem tab's null link must not match). */
  private isActiveTab(t: DocTab): boolean {
    return (
      this.active &&
      (t.link === this.link || (this.link === null && t.key === DocModule.tabKey(null, this.name)))
    );
  }

  private tabEl(t: DocTab): HTMLElement {
    const el = document.createElement('div');
    el.className = 'doc-tab' + (this.isActiveTab(t) ? ' on' : '');
    el.title = t.key.startsWith('mem:') ? t.name : `${t.key}\nclick to switch · ✕ to close (saves first)`;
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = t.name;
    el.append(nm);
    if (this.isActiveTab(t) ? this.dirty : t.dirty) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.textContent = '●';
      el.append(dot);
    }
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'x';
    x.textContent = '✕';
    x.title = 'close (saves unsaved edits)';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.closeTab(t);
    });
    el.append(x);
    el.addEventListener('click', () => void this.switchTo(t));
    return el;
  }

  /** Tab strip: the active file's name is always visible; beyond
   *  MAX_VISIBLE tabs the rest fold into a … menu (the active one stays
   *  shown even when it is in the folded range). */
  private renderTabs(): void {
    const MAX_VISIBLE = 3;
    this.tabBar.replaceChildren();
    const pinned = this.openDocs.slice(0, MAX_VISIBLE);
    const hidden = this.openDocs.slice(MAX_VISIBLE);
    if (hidden.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'doc-tab-more';
      more.textContent = '…';
      more.title = `${hidden.length} more open`;
      const menu = document.createElement('div');
      menu.className = 'doc-tab-menu';
      for (const t of hidden) {
        const item = document.createElement('div');
        item.className = 'doc-tab-menu-item' + (this.isActiveTab(t) ? ' on' : '');
        item.textContent = t.name;
        item.title = t.key;
        item.addEventListener('click', () => {
          menu.hidden = true;
          void this.switchTo(t);
        });
        menu.append(item);
      }
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.hidden = !menu.hidden;
      });
      const dismiss = () => {
        menu.hidden = true;
        document.removeEventListener('click', dismiss);
      };
      more.addEventListener('click', () => document.addEventListener('click', dismiss));
      this.tabBar.append(more, menu);
    }
    for (const t of pinned) this.tabBar.append(this.tabEl(t));
    const activeHidden = hidden.find((t) => this.isActiveTab(t));
    if (activeHidden) this.tabBar.append(this.tabEl(activeHidden));
  }

  /** Create <inkwell>/doc/<name>.md from the Nature or slides template and edit it. */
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
    const inkwell = await apiInkwell().catch(() => `${roots[0]}/inkwell`);
    const path = `${inkwell}/doc/${safe}.md`;
    const stylePath = `${inkwell}/doc/${safe}.style`;
    const template = kind === 'slides'
      ? `---
title: ${safe.replace(/[_-]/g, ' ')}
style: slides
stylesheet: ${safe}.style
csl: nature.csl
bibliography: ../refs/library.bib
# title-case: off   # keep your own capitalization in slide titles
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
stylesheet: ${safe}.style
csl: nature.csl
bibliography: ../refs/library.bib
pages-max: 4
---

# Results

Type prose here. Cite with [@key] — typing \`@\` pops up matching keys
from your library (Tab accepts); the Cite button searches too.

Figures: ![caption](../figure/002_spider.svg){width=42% placement=left}
puts the image beside the paragraphs that follow, resuming full width
at the next heading. Drop \`placement=left\` for a full-width figure.

Cross-references: label a figure with \`{#fig:spider}\` in its braces, a
heading with \`# Methods {#sec:methods}\`, then write \`#fig:spider\` or
\`#sec:methods\` inline — they render as "Figure 1" / "Section 1.1"
(section refs switch headings to numbered). \`#tab:x\` and \`#eq:x\` work
the same way.

Includes: a line \`!INCLUDE[methods.md]\` splices that file in at render
time (relative to this doc; never edited on disk).
`;
    try {
      // the house rule: a new md gets its .style companion (never clobbering
      // one that is already there — same-name recreate keeps the old rules)
      if (!(await apiExists(stylePath))) {
        await apiWriteFile(stylePath, styleTemplate(safe, kind));
      }
      const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(path)}`, { method: 'POST', body: template });
      if (!r.ok) {
        this.deps.status(`Create failed: ${(await r.text()).slice(0, 120)}`);
        return;
      }
      this.enter(`${safe}.md`, template, new ServerFileLink(path));
      this.deps.status(`Created ${path} + ${safe}.style`);
    } catch (err) {
      this.deps.status(`Create failed: ${String(err)}`);
    }
  }

  exit(): void {
    this.setPresent(false);
    this.stash();
    this.root.style.display = 'none';
    this.deps.onActiveChanged(false);
    this.citePanel.hide();
    this.refsBox.hidden = true;
    this.checkBox.hidden = true;
    this.stylePane.hide();
    this.placeBox.hidden = true;
    this.watcher?.stop();
    this.watcher = null;
    this.link = null;
  }

  async save(): Promise<void> {
    if (!this.link) {
      this.deps.status('No file link — open the .md from the 📁 panel');
      return;
    }
    try {
      await this.link.write(this.editor.value);
      this.savedText = this.editor.value;
      this.setDirty(false);
      await this.watcher?.syncBaseline();
      this.pagePending = false;
      this.updateEditSeg();
      this.deps.status(`Saved → ${this.link.label}`);
      void this.compile('pdf');
    } catch (err) {
      this.deps.status(`Save failed: ${String(err)}`);
    }
  }

  /** Insert text at the caret (used by the cite panel) and mark dirty. */
  insertAtCursor(text: string): void {
    this.editor.insertText(text);
    this.editor.focus();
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

  /** `check` command: pre-submission checklist (words/pages budgets,
   *  unknown cite keys, missing figure files). */
  toggleCheck(): void {
    this.checkBox.hidden = !this.checkBox.hidden;
    if (!this.checkBox.hidden) void this.renderCheck();
  }

  /** Scroll whichever preview surface is showing to the block at this md
   *  offset. Explicit (not via syncPreviewToCursor) because that sync only
   *  fires when the block UNDER THE CURSOR changes — clicking a TOC row in
   *  the same region, or the page-granular PDF view, felt dead. */
  private revealInPreview(off: number): void {
    if (!this.htmlEdit.element.hidden) {
      const i = this.htmlEdit.blockIndexAt(off);
      if (i >= 0) {
        this.lastSyncedPara = i;
        this.htmlEdit.scrollToBlock(i);
      }
      return;
    }
    if (!this.iframe.hidden) {
      const i = this.pageView.paraIndexAt(off);
      const page = i >= 0 ? this.pageByBlock?.get(i) : undefined;
      if (page && this.pdfSrc) {
        this.lastSyncedPdfPage = page;
        this.iframe.src = `${this.pdfSrc}#page=${page}&zoom=page-width`;
      }
      return;
    }
    const i = this.pageView.paraIndexAt(off);
    if (i >= 0) {
      this.lastSyncedPara = i;
      this.pageView.scrollToPara(i);
    }
  }

  /** ☰ — heading outline in the element-tree slot; click jumps the caret
   *  AND scrolls the preview (revealInPreview). */
  toggleToc(): void {
    this.tocBox.hidden = !this.tocBox.hidden;
    this.tocSplit.hidden = this.tocBox.hidden;
    if (!this.tocBox.hidden) this.renderToc();
  }

  private renderToc(): void {
    this.tocList.textContent = '';
    let fence = false;
    let off = 0;
    let ln = 0;
    // hierarchical counters: deck = slide numbers (# only), doc = 1, 1.2, …
    const ctr = [0, 0, 0, 0, 0, 0];
    const items: { lvl: number; num: string; text: string; off: number; len: number; ln: number }[] = [];
    for (const line of this.editor.value.split('\n')) {
      ln++;
      if (/^(```|~~~)/.test(line.trim())) fence = !fence;
      const m = fence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) {
        const lvl = m[1].length;
        ctr[lvl - 1]++;
        ctr.fill(0, lvl);
        items.push({ lvl, num: ctr.slice(0, lvl).join('.'), text: m[2].replace(/[*_`]/g, ''), off, len: line.length, ln });
      }
      off += line.length + 1;
    }
    // fold state keys on the number, so it survives typing; a fold hides the
    // whole subtree until the next item of the same level
    let hideBelow = 99;
    items.forEach((it, i) => {
      if (it.lvl > hideBelow) return;
      hideBelow = 99;
      const kids = i + 1 < items.length && items[i + 1].lvl > it.lvl;
      const folded = this.tocFolded.has(it.num);
      const b = document.createElement('button');
      b.type = 'button';
      const fold = document.createElement('span');
      fold.className = 'toc-fold';
      fold.textContent = kids ? (folded ? '▸' : '▾') : '';
      if (kids)
        fold.addEventListener('click', (e) => {
          e.stopPropagation();
          if (folded) this.tocFolded.delete(it.num);
          else this.tocFolded.add(it.num);
          this.renderToc();
        });
      const num = document.createElement('span');
      num.className = 'toc-ln';
      num.textContent = it.num;
      b.append(fold, num, document.createTextNode(it.text));
      b.title = `${it.text} — line ${it.ln}`;
      b.style.paddingLeft = `${8 + (it.lvl - 1) * 12}px`;
      if (it.lvl === 1) b.classList.add('toc-h1');
      b.addEventListener('click', () => {
        this.editor.selectRange(it.off, it.off + it.len);
        this.revealInPreview(it.off);
      });
      this.tocList.append(b);
      if (folded) hideBelow = it.lvl;
    });
    if (!items.length) {
      const e = document.createElement('div');
      e.className = 'panel-empty';
      e.textContent = 'no headings yet — start a line with #';
      this.tocList.append(e);
    }
  }

  searchCite(query: string): void {
    this.citePanel.search(query);
  }

  /** Knob loop on the server; shows an Apply/Dismiss proposal on success. */
  async fitTo(pages: number): Promise<void> {
    if (!(this.link instanceof ServerFileLink)) {
      this.deps.status('fit needs a server file (open from the 📁 panel)');
      return;
    }
    this.deps.status(`fitting to ${pages} pages — compiling…`);
    try {
      const r = await fetch(apiUrl(`fit?path=${encodeURIComponent(this.link.path)}&pages=${pages}`), {
        method: 'POST',
        body: this.editor.value,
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
        this.editor.value = j.md as string;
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
      this.deps.status('bundle needs a server file (open from the 📁 panel)');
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
    const used = [...new Set(citeKeys(this.editor.value))];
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
      if (e) this.addPaperLink(row, e);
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
        this.addPaperLink(row, e);
        row.addEventListener('click', () => {
          this.insertAtCursor(`[@${e.key}]`);
          this.renderRefs();
        });
        det.append(row);
      }
      this.refsBox.append(det);
    }
  }

  /** Corner ↗ that opens the paper (DOI / PubMed / Scholar) — the row's
   *  own click (jump / insert) stays untouched. */
  private addPaperLink(row: HTMLElement, e: BibEntry): void {
    const link = paperUrl(e);
    if (!link) return;
    const a = document.createElement('a');
    a.className = 'doc-ref-open';
    a.textContent = '↗';
    a.href = link;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = 'open the paper to check it';
    a.addEventListener('click', (ev) => ev.stopPropagation());
    row.append(a);
  }

  private jumpToKey(key: string): void {
    const idx = this.editor.value.indexOf(`@${key}`);
    if (idx < 0) return;
    this.editor.focus();
    this.editor.selectRange(idx, idx + key.length + 1);
  }

  // ---- stylesheet pane (L4) ------------------------------------------------

  /** Resolve the frontmatter `stylesheet:` file next to the doc and load
   *  it into the pane (hidden until the Style button; path remembered). */
  private async loadStyle(md: string): Promise<void> {
    this.stylePath = null;
    this.stylePane.clear();
    const ref = frontmatterField(md, 'stylesheet');
    if (!(this.link instanceof ServerFileLink) || !ref) return;
    const path = `${this.link.path.replace(/\/[^/]*$/, '')}/${ref}`;
    try {
      const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(path)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.stylePath = path;
      this.stylePane.load(ref, await r.text());
    } catch (err) {
      this.deps.status(`stylesheet "${ref}" not loaded: ${String(err)}`);
    }
  }

  private async saveStyle(text: string): Promise<void> {
    if (!this.stylePath) throw new Error('no stylesheet loaded');
    const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(this.stylePath)}`, {
      method: 'POST',
      body: text,
    });
    if (!r.ok) throw new Error(await r.text());
    this.deps.status(`Saved → ${this.stylePath}`);
    void this.compile('pdf');
  }

  /** Light up the pane rule(s) governing the source caret's line. */
  private revealStyleRule(): void {
    const pos = this.editor.selectionStart;
    const line = this.editor.view.state.doc.lineAt(pos).text;
    this.stylePane.reveal(selectorsForLine(line));
  }

  // ---- place panel (L3) ----------------------------------------------------

  /** One row per labeled figure in the source; the 3×3 grid picks the page
   *  corner. A click rewrites the `figure#label { at: … }` rule in the
   *  stylesheet (the native text — never the output) and recompiles. */
  private renderPlace(): void {
    this.placeBox.replaceChildren();
    const head = document.createElement('b');
    head.textContent = `Place figures → ${this.stylePath?.replace(/^.*\//, '') ?? ''}`;
    this.placeBox.append(head);
    const legend = document.createElement('div');
    legend.className = 'doc-place-hint';
    legend.textContent = '← → wrap text beside · ↖ ↗ ↙ ↘ ↑ ↓ pin to a page corner · ↙ ↘ + “wrap text” threads prose beside it';
    this.placeBox.append(legend);
    const labels: string[] = [];
    for (const m of this.editor.value.matchAll(/!\[[^\]]*\]\([^)]*\)\s*\{[^}]*#((?:fig|tab):[\w.-]+)[^}]*\}/g)) {
      if (!labels.includes(m[1])) labels.push(m[1]);
    }
    if (!labels.length) {
      const hint = document.createElement('div');
      hint.className = 'doc-place-hint';
      hint.textContent = 'no {#fig:…} figures here — give one an id in its braces to place it';
      this.placeBox.append(hint);
      return;
    }
    const layouts = parseStyle(this.stylePane.current).objectLayouts;
    const anchors = listAnchors(this.editor.value);
    const slots: [string, string][] = [
      ['top-left', '↖'], ['top', '↑'], ['top-right', '↗'],
      ['left', '←'], ['center', '▣'], ['right', '→'],
      ['bottom-left', '↙'], ['bottom', '↓'], ['bottom-right', '↘'],
    ];
    for (const label of labels) {
      const item = document.createElement('div');
      item.className = 'doc-place-item';
      const row = document.createElement('div');
      row.className = 'doc-place-row';
      const name = document.createElement('span');
      name.className = 'doc-place-name';
      name.textContent = label;
      const pl = this.figPages.get(label);
      const badge = document.createElement('span');
      badge.className = 'doc-place-page' + (pl ? '' : ' off');
      badge.textContent = pl ? `p${pl.page}` : '?';
      badge.title = pl
        ? `lands on page ${pl.page} in the last render (move its line in the source to change pages)`
        : 'Render the PDF to see which page it lands on';
      const grid = document.createElement('div');
      grid.className = 'doc-place-grid';
      const cur = layouts[label]?.at ?? '';
      for (const [at, glyph] of slots) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = glyph;
        b.title =
          at === 'left' || at === 'right'
            ? `${at} — text wraps beside the figure`
            : at === 'center'
              ? 'center — flows in place, no wrap'
              : /^bottom-(left|right)$/.test(at)
                ? `${at} — corner band; tick "wrap text" below to flow beside it`
                : `${at} — corner band: text stops above it`;
        if (cur === at) b.classList.add('on');
        b.addEventListener('click', () => this.setFigureAt(label, at));
        grid.append(b);
      }
      const auto = document.createElement('button');
      auto.type = 'button';
      auto.className = 'auto';
      auto.textContent = 'auto';
      auto.title = 'no rule — flow in place (or follow the figure default)';
      if (!cur) auto.classList.add('on');
      auto.addEventListener('click', () => this.setFigureAt(label, ''));
      grid.append(auto);
      row.append(name, badge, grid);
      item.append(row);

      // anchor picker: the figure floats from this paragraph — its page
      // follows the paragraph (LaTeX float semantics), so choosing the
      // paragraph is how you choose the page
      const anchored = anchorOf(this.editor.value, label, anchors);
      const sel = document.createElement('select');
      sel.className = 'doc-place-anchor';
      sel.title = 'anchor paragraph — the figure floats near this text; its page follows the paragraph';
      const placeholder = new Option(anchored ? '' : '— not anchored —', '');
      placeholder.disabled = true;
      if (anchored) placeholder.hidden = true;
      sel.append(placeholder);
      for (const a of anchors) {
        if (a.kind === 'figure' || a.kind === 'other') continue;
        const o = new Option(`${a.kind === 'heading' ? '§ ' : ''}${a.snippet}`, String(a.index));
        if (anchored?.index === a.index) o.selected = true;
        sel.append(o);
      }
      sel.addEventListener('change', () => {
        const a = anchors[parseInt(sel.value, 10)];
        if (!a) return;
        const out = reanchorFigure(this.editor.value, label, a.end);
        if (out == null) return;
        this.editor.value = out;
        this.setDirty(true);
        void this.save(); // writes the md + recompiles; badges refresh via compile
      });
      item.append(sel);

      // L2b: text beside a bottom-corner figure. The compile solver splits
      // the anchor paragraph and threads its tail beside the figure; the
      // checkbox just records `wrap: true` on the figure#label rule.
      const wrapRow = document.createElement('label');
      wrapRow.className = 'doc-place-wrap';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = layouts[label]?.wrap === true;
      const cornerOk = cur === 'bottom-left' || cur === 'bottom-right';
      cb.disabled = !cornerOk && !cb.checked;
      cb.title = cornerOk
        ? 'thread the anchor paragraph beside the figure (solved at compile time)'
        : cb.checked
          ? 'wrap kept — pick ↙ or ↘ to activate it'
          : 'available for ↙ / ↘ corner figures';
      cb.addEventListener('change', () => {
        const next = upsertRule(this.stylePane.current, `figure#${label}`, 'wrap', cb.checked ? 'true' : '');
        this.stylePane.setDraft(next);
        void this.stylePane.save();
      });
      wrapRow.append(cb, new Text(' wrap text beside'));
      item.append(wrapRow);
      this.placeBox.append(item);
    }
  }

  private setFigureAt(label: string, at: string): void {
    // braces outrank the sheet: drop a stale placement=/pos= that would
    // silently veto the slot just picked
    const md = stripPlacement(this.editor.value, label);
    if (md != null) {
      this.editor.value = md;
      this.setDirty(true);
      void this.save();
    }
    const next = upsertRule(this.stylePane.current, `figure#${label}`, 'at', at);
    this.stylePane.setDraft(next);
    void this.stylePane.save();
    this.renderPlace();
  }

  // ---- citations ----------------------------------------------------------

  /** Fetch + parse the frontmatter `bibliography:` file (cite panel + lint). */
  private async loadBib(md: string): Promise<void> {
    this.bibLoaded = false;
    this.bibKeys = new Set();
    this.bibEntries = [];
    this.citePanel.setEntries([]);
    this.editor.setCiteOptions([]);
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
      this.editor.setCiteOptions(
        entries.map((e) => ({
          key: e.key,
          detail: `${bibDisplayAuthor(e)} ${e.fields.year ?? ''}`.trim(),
          info: bibDisplayTitle(e),
        })),
      );
      // this doc's bibliography becomes the clipper's target (last doc wins)
      apiActiveBib(bibPath);
      this.updateTitle();
    } catch (err) {
      this.deps.status(`bibliography "${ref}" not loaded: ${String(err)} — cite lint off`);
    }
  }

  // ---- compile loop -------------------------------------------------------

  /** Typing marks the doc dirty + the PDF stale; rendering is on demand
   *  (Render/Preview buttons, open, watcher reload, save) — never per keystroke. */
  private onEdit(): void {
    this.setDirty(this.editor.value !== this.savedText);
    this.renderBtn?.classList.add('stale');
    this.updateRefOptions();
    if (!this.tocBox.hidden) this.renderToc();
    // typing never re-renders the preview — a long burst of words must not
    // reflow the page under the writer. The active segment pulses instead;
    // clicking it (or Render) brings the preview up to date.
    if (this.view === 'edit' || this.view === 'pages') this.segBtn(this.view)?.classList.add('stale');
  }

  private segBtn(v: 'pages' | 'pdf' | 'edit'): HTMLButtonElement | null {
    return this.viewSeg.querySelector(`button[data-v="${v}"]`);
  }

  /** The Edit segment reads Save while a page edit is in flight or waiting
   *  to be saved; otherwise it is the plain view switch. */
  private updateEditSeg(): void {
    const b = this.segBtn('edit');
    if (!b) return;
    const saving = this.view === 'edit' && (this.editLocked || this.pagePending);
    b.textContent = saving ? 'Save' : 'Edit';
    b.classList.toggle('issave', saving);
    b.title = saving
      ? 'commit the page edit and save the file'
      : 'edit paragraphs right on the page — writes markdown back into the source; click again to re-render after typing';
  }

  /** The Save click: commit any in-flight block (blur fires the surface's
   *  commit), write the file, re-render the page from the saved buffer. */
  private async savePageEdit(): Promise<void> {
    const a = document.activeElement as HTMLElement | null;
    if (a && this.htmlEdit.element.contains(a)) a.blur();
    this.hideEditBar();
    this.editLocked = false;
    if (this.dirty) await this.save();
    this.pagePending = false;
    if (this.view === 'edit') this.refreshPreview();
    this.updateEditSeg();
  }

  /** The active segment clicked again: re-render the Edit view from the
   *  buffer, or recompile for Page/PDF (which refreshes both). */
  private refreshPreview(): void {
    if (this.view === 'edit') {
      this.hideEditBar(); // the boxes are about to be rebuilt
      this.htmlEdit.render(this.editor.value, this.editBlocks(this.editor.value), this.editOpts());
      this.segBtn('edit')?.classList.remove('stale');
    } else {
      void this.compile('pdf');
    }
  }

  /** Labels the `#…` completion offers: every `{#fig:x}`/`{#sec:x}`/… in
   *  the buffer, with the figure caption or heading text as detail. */
  private updateRefOptions(): void {
    const md = this.editor.value;
    const opts: { key: string; detail: string; info: string }[] = [];
    for (const m of md.matchAll(/\{#((?:fig|sec|tab|eq):[\w.-]+)\}/g)) {
      const key = m[1];
      const line = md.slice(0, m.index).split('\n').pop() ?? '';
      const cap = /!\[([^\]]*)\]/.exec(line)?.[1];
      const head = /^#{1,6}\s+(.+?)\s*(?:\{|$)/.exec(line)?.[1];
      const path = /\]\(([^)\s]+)/.exec(line)?.[1];
      opts.push({ key, detail: cap ?? head ?? '', info: path ?? '' });
    }
    this.editor.setRefOptions(opts);
  }

  /** Sibling .md files for the `!INCLUDE[` completion, and image files for
   *  the `![cap](…` path completion (server ls): the doc's own folder plus
   *  the inkwell figure folder, as paths relative to the doc. */
  private async updateIncludeOptions(): Promise<void> {
    if (!(this.link instanceof ServerFileLink)) {
      this.editor.setIncludeOptions([]);
      this.editor.setFigureOptions([]);
      return;
    }
    const dir = this.link.path.replace(/\/[^/]*$/, '');
    const IMG = /\.(svg|png|jpe?g|gif|webp)$/i;
    try {
      const ls = async (p: string): Promise<string[]> => {
        const r = await fetch(`${apiUrl('ls')}?path=${encodeURIComponent(p)}`);
        if (!r.ok) return [];
        const j = (await r.json()) as { files?: { name: string }[] };
        return (j.files ?? []).map((f) => f.name);
      };
      const here = await ls(dir);
      this.editor.setIncludeOptions(here.filter((n) => /\.(md|markdown)$/i.test(n)));
      const imgs = here.filter((n) => IMG.test(n)).map((n) => `${dir}/${n}`);
      try {
        const figDir = `${await apiInkwell()}/figure`;
        imgs.push(...(await ls(figDir)).filter((n) => IMG.test(n)).map((n) => `${figDir}/${n}`));
      } catch {
        /* no inkwell; the doc's own folder is enough */
      }
      const seen = new Set<string>();
      this.editor.setFigureOptions(
        imgs.map((p) => relpath(dir, p)).filter((p) => (seen.has(p) ? false : (seen.add(p), true))),
      );
    } catch {
      /* offline; completion just stays empty */
    }
  }

  private async compile(to: 'pdf' | 'docx' | 'pptx', final = false): Promise<void> {
    if (!(this.link instanceof ServerFileLink)) {
      this.pendingBox.hidden = true;
      this.deps.status(`${this.name} — preview needs a server file (open from the 📁 panel)`);
      return;
    }
    if (this.compiling) {
      this.queued = true;
      return;
    }
    this.compiling = true;
    const text = this.editor.value;
    try {
      const q = `compile?path=${encodeURIComponent(this.link.path)}&to=${to}${final ? '&final=1' : ''}`;
      const r = await fetch(apiUrl(q), { method: 'POST', body: text });
      const j = (await r.json()) as CompileResponse;
      if (j.ok && to === 'pdf' && j.out) {
        this.errBox.hidden = true;
        this.pendingBox.hidden = true;
        const token = Date.now();
        this.pdfSrc = `${apiUrl('file')}?path=${encodeURIComponent(j.out)}&v=${token}`;
        this.iframe.src = this.pdfSrc;
        this.lastSyncedPdfPage = -1;
        this.pageView.setData(j.pageImgs, j.paras, token);
        this.slideUrls = (j.pageImgs ?? []).map(
          (im) => `${apiUrl('file')}?path=${encodeURIComponent(im.path)}&v=${token}`,
        );
        if (this.presenting && this.slideUrls.length) this.showSlides();
        this.applyView();
        this.lastPages = j.pages ?? 0;
        this.figPages = new Map((j.figures ?? []).map((f) => [f.label, f]));
        // remember where each block landed so the Edit view can show breaks
        this.compiledText = text;
        this.pageCount = j.pageImgs?.length ?? 0;
        this.pageByBlock = new Map(
          (j.paras ?? []).map((p) => [p.i, Math.min(...p.rects.map((r2) => r2.page), 99)]),
        );
        if (this.view === 'edit') this.htmlEdit.syncSoon(text, this.editBlocks(text), this.editOpts());
        if (!this.placeBox.hidden) this.renderPlace();
        this.renderBtn?.classList.remove('stale');
        // a fresh compile IS the refresh the pulsing segment asked for
        for (const b of Array.from(this.viewSeg.children)) b.classList.remove('stale');
        this.updateTitle();
        if (final) this.deps.status(`Exported pdf_files/${this.name.replace(/\.md$/i, '')}.pdf (${this.lastPages} pages)`);
      } else if (j.ok && (to === 'docx' || to === 'pptx')) {
        this.deps.status(`Exported ${j.out ?? to}`);
      } else {
        const first = String(j.errors ?? 'compile failed').split('\n').find((l) => l.trim()) ?? '';
        this.pendingBox.hidden = true;
        this.errBox.textContent = j.errors ?? 'compile failed';
        this.errBox.hidden = false;
        // visible even with the preview pane closed
        this.deps.status(`⚠ compile failed: ${first.slice(0, 160)}`);
      }
    } catch (err) {
      this.pendingBox.hidden = true;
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

  /** Pick a preview surface; Edit re-renders the HTML page from the buffer. */
  private setView(v: 'pages' | 'pdf' | 'edit'): void {
    this.view = v;
    this.hideEditBar();
    localStorage.setItem('ink.doc.view', v);
    // switching into a view is an explicit look — render fresh, drop the pulse
    if (v === 'edit') {
      this.htmlEdit.render(this.editor.value, this.editBlocks(this.editor.value), this.editOpts());
      this.segBtn('edit')?.classList.remove('stale');
    }
    // leaving (or re-entering) the page resets the Save affordance; the
    // buffer keeps its edits, Ctrl+S still works from anywhere
    this.editLocked = false;
    this.pagePending = false;
    this.updateEditSeg();
    this.applyView();
  }

  /** The surface renders whatever blocks the host hands it: block scanning
   *  is markdown knowledge, so it stays here rather than in the package. */
  private editBlocks(md: string): SurfaceBlock[] {
    return listAnchors(md);
  }

  /** page-break options for the Edit view, from the last compile */
  private editOpts(): RenderOpts {
    return {
      pages: this.pageByBlock,
      pageCount: this.pageCount,
      stale: this.editor.value !== this.compiledText,
    };
  }

  /** page images when we have them and the user wants them; Edit needs no
   *  compile (it renders from the buffer); everything else falls to the PDF */
  private applyView(): void {
    const edit = this.view === 'edit';
    const pages = this.view === 'pages' && this.pageView.ready;
    this.htmlEdit.element.hidden = !edit;
    this.pageView.element.hidden = !pages;
    this.iframe.hidden = edit || pages;
    if (edit) this.pendingBox.hidden = true; // "Rendering…" would cover a live surface
    for (const b of Array.from(this.viewSeg.children)) {
      (b as HTMLElement).classList.toggle('on', (b as HTMLElement).dataset.v === this.view);
    }
  }

  /** Editor → preview: clicking/typing in the md scrolls the showing
   *  surface (HTML edit view or interactive pages) to the block under the
   *  cursor; the PDF view can only jump per page (native viewer, see
   *  pdfSrc). */
  private syncPreviewToCursor(): void {
    if (!this.htmlEdit.element.hidden) {
      const i = this.htmlEdit.blockIndexAt(this.editor.selectionStart);
      if (i >= 0 && i !== this.lastSyncedPara) {
        this.lastSyncedPara = i;
        this.htmlEdit.scrollToBlock(i);
      }
      return;
    }
    if (!this.iframe.hidden) {
      // the native viewer can't be scrolled from here — the most we can do
      // is re-point it at the page the cursor's block landed on (a reload,
      // so only on actual page changes)
      if (!this.pdfSrc || !this.pageView.ready) return;
      const i = this.pageView.paraIndexAt(this.editor.selectionStart);
      const page = i >= 0 ? this.pageByBlock?.get(i) : undefined;
      if (page && page !== this.lastSyncedPdfPage) {
        this.lastSyncedPdfPage = page;
        this.iframe.src = `${this.pdfSrc}#page=${page}&zoom=page-width`;
      }
      return;
    }
    if (this.pageView.element.hidden || !this.pageView.ready) return;
    const i = this.pageView.paraIndexAt(this.editor.selectionStart);
    // scroll only when the block under the cursor changes — keeps typing calm
    if (i >= 0 && i !== this.lastSyncedPara) {
      this.lastSyncedPara = i;
      this.pageView.scrollToPara(i);
    }
  }

  /** P1: a paragraph on the page was clicked — select its md source.
   *  Figures instead open their image file (Word-like: click figure → figure);
   *  non-editable targets (.pdf/.png) still fall back to the md line. */
  private pickPara(p: ParaData): void {
    if (this.dirty) {
      this.deps.status('buffer changed since the last Render — click Render, then try again');
      this.renderBtn?.classList.add('stale');
      return;
    }
    if (p.kind === 'figure' && p.src) {
      const mdPath = this.link instanceof ServerFileLink ? this.link.path : '';
      if (mdPath) {
        const abs = resolveRel(mdPath.slice(0, mdPath.lastIndexOf('/')), p.src);
        if (/\.svg$/i.test(p.src)) {
          this.deps.openPath(abs);
          return;
        }
        if (/\.(png|jpe?g|gif|webp|pdf)$/i.test(p.src)) {
          window.open(`${apiUrl('file')}?path=${encodeURIComponent(abs)}`, '_blank');
          return;
        }
        // unknown type: fall through to the md line
      }
    }
    const a = listAnchors(this.editor.value)[p.i];
    if (!a || a.start !== p.start || a.end !== p.end) {
      this.deps.status('this paragraph no longer matches the compiled page — Render to refresh');
      return;
    }
    this.editor.selectRange(a.start, a.end);
  }

  /** P2a: the page view's gesture bar. Each action is ONE byte splice on
   *  the buffer (so editor undo restores it), applied only against text
   *  that provably matches the compiled page — the same double guard
   *  pickPara uses. Structural edits then save+re-render (the Place
   *  panel's precedent): the page confirms the edit, the md stays truth. */
  private pageAction(act: PageAction, p: ParaData): void {
    if (this.dirty) {
      this.deps.status('buffer changed since the last Render — click Render, then try again');
      this.renderBtn?.classList.add('stale');
      return;
    }
    const text = this.editor.value;
    const anchors = listAnchors(text);
    const a = anchors[p.i];
    if (!a || a.start !== p.start || a.end !== p.end) {
      this.deps.status('this block no longer matches the compiled page — Render to refresh');
      return;
    }
    let sp: Splice;
    if (act === 'add') {
      sp = addAfterSplice(p);
    } else if (act === 'del') {
      sp = deleteSplice(text, p);
    } else {
      const idx = anchors.findIndex((x) => x.start === p.start);
      const nb = act === 'up' ? anchors[idx - 1] : anchors[idx + 1];
      if (!nb) {
        this.deps.status(act === 'up' ? 'already the first block' : 'already the last block');
        return;
      }
      const mv = moveSplice(text, p, nb, act === 'up' ? -1 : 1);
      if (!mv) {
        this.deps.status('neighbor is not a swappable block (a list or table sits between)');
        return;
      }
      sp = mv;
    }
    this.editor.applySplice(sp.from, sp.to, sp.insert, sp.sel);
    this.pageView.clearSel();
    if (act === 'add') {
      // an empty paragraph is invisible in md — caret in the source, no
      // pointless save/render until there is something to render
      this.editor.focus();
      this.deps.status('new paragraph after this block — type it in the source');
      return;
    }
    void this.save(); // save() recompiles: the page comes back showing the edit
  }

  /** P2b gate for the page textarea: the block's md text, but only when
   *  the buffer is clean AND still matches the compiled page (the same
   *  double check pickPara/pageAction use). null = refused, status says why. */
  private guardedText(p: ParaData): string | null {
    if (this.dirty) {
      this.deps.status('buffer changed since the last Render — click Render, then try again');
      this.renderBtn?.classList.add('stale');
      return null;
    }
    const text = this.editor.value;
    const a = listAnchors(text)[p.i];
    if (!a || a.start !== p.start || a.end !== p.end) {
      this.deps.status('this block no longer matches the compiled page — Render to refresh');
      return null;
    }
    return text.slice(p.start, p.end);
  }

  /** P2b commit: the textarea's text replaces the block's bytes — one
   *  undoable splice, then save (which recompiles and rebuilds the page).
   *  Refused if the source was typed into while the textarea was open. */
  private commitPara(p: ParaData, text: string): void {
    if (this.dirty) {
      this.deps.status('source changed while editing on the page — nothing was written');
      return;
    }
    const v = this.editor.value;
    if (v.slice(p.start, p.end) === text) return;
    this.editor.applySplice(p.start, p.end, text, p.start + text.length);
    void this.save();
  }

  /** P3: the figure was dropped at a block edge — relocate its md block
   *  (delete + insert, one undo entry), save, re-render. Where it LANDS on
   *  the page is the float solver's call; the drag moved its anchor, the
   *  re-render confirms the result. Corner placement lives in the Place
   *  panel (.style `at:` slots), not here. */
  private relocateFigure(fig: ParaData, target: ParaData, side: 'before' | 'after'): void {
    if (this.dirty) {
      this.deps.status('buffer changed since the last Render — click Render, then try again');
      this.renderBtn?.classList.add('stale');
      return;
    }
    const text = this.editor.value;
    const anchors = listAnchors(text);
    const fa = anchors[fig.i];
    const ta = anchors[target.i];
    if (!fa || fa.start !== fig.start || fa.end !== fig.end || !ta || ta.start !== target.start) {
      this.deps.status('page is stale — Render to refresh, then drag again');
      return;
    }
    const fi = anchors.findIndex((a) => a.start === fig.start);
    const already =
      side === 'before'
        ? anchors[fi + 1]?.start === target.start
        : fi > 0 && anchors[fi - 1]?.start === target.start;
    if (already) return; // dropped back where it was — no churn, no save
    this.editor.applySplices(relocateSplices(text, fig, target, side));
    void this.save();
  }

  /** Anchor the Edit view's gesture bar to block i's box. */
  private showEditBar(i: number): void {
    const el = this.htmlEdit.element.querySelector<HTMLElement>(`.he-block[data-i="${i}"]`);
    if (!el) {
      this.hideEditBar();
      return;
    }
    const br = el.getBoundingClientRect();
    const pr = this.prevEl.getBoundingClientRect();
    this.editBarI = i;
    this.editBar.style.left = `${br.right - pr.left}px`;
    const top = br.top - pr.top;
    if (top < 10) {
      this.editBar.style.top = `${br.bottom - pr.top + 2}px`;
      this.editBar.style.transform = 'translateX(-100%)';
    } else {
      this.editBar.style.top = `${top}px`;
      this.editBar.style.transform = 'translateX(-100%) translateY(-110%)';
    }
    this.editBar.hidden = false;
  }

  private hideEditBar(): void {
    this.editBarI = -1;
    this.editBar.hidden = true;
  }

  /** P2a on the Edit view: same byte splices as the Page view, but no
   *  staleness guard is needed — the blocks are rendered from the live
   *  buffer, so their ranges are the buffer's ranges. A pending inline
   *  edit commits first (the bar buttons blur on purpose, see gestureBar). */
  private editBlockAction(act: PageAction): void {
    const i = this.editBarI;
    if (i < 0) return;
    const r = this.htmlEdit.blockRange(i);
    if (!r) {
      this.hideEditBar();
      return;
    }
    const text = this.editor.value;
    let sp: Splice;
    if (act === 'add') {
      sp = addAfterSplice(r);
    } else if (act === 'del') {
      sp = deleteSplice(text, r);
    } else {
      const nb = this.htmlEdit.blockRange(act === 'up' ? i - 1 : i + 1);
      if (!nb) {
        this.deps.status(act === 'up' ? 'already the first block' : 'already the last block');
        return;
      }
      if (act === 'up' && nb.start === 0 && text.startsWith('---')) {
        this.deps.status('the frontmatter stays on top');
        return;
      }
      const mv = moveSplice(text, r, nb, act === 'up' ? -1 : 1);
      if (!mv) {
        this.deps.status('neighbor is not a swappable block');
        return;
      }
      sp = mv;
    }
    this.editor.applySplice(sp.from, sp.to, sp.insert, sp.sel);
    this.hideEditBar();
    if (act === 'add') {
      this.editor.focus();
      this.deps.status('new paragraph after this block — type it in the source');
      return;
    }
    this.refreshPreview(); // the boxes re-render from the buffer right away
    void this.save(); // and the compiled page follows
  }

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
      this.editor.value = text;
      this.savedText = text;
      this.setDirty(false);
      this.htmlEdit.render(text, this.editBlocks(text), this.editOpts());
      if (!this.tocBox.hidden) this.renderToc();
      void this.compile('pdf');
      this.deps.status(`Reloaded ${this.name} (changed on disk)`);
    } catch {
      /* transient; watcher retries */
    }
  }

  private setDirty(d: boolean): void {
    this.dirty = d;
    this.dirtyMark.textContent = d ? '● unsaved' : '';
    this.stash();
    this.renderTabs();
    this.updateTitle();
  }

  /** Pre-submission checklist panel; figure existence checked on the
   *  server (paths resolve relative to the doc, same rules as compile). */
  private async renderCheck(): Promise<void> {
    const md = this.editor.value;
    const figs = imagePaths(md);
    const docDir = this.link instanceof ServerFileLink ? this.link.path.replace(/\/[^/]*$/, '') : null;
    const missing: string[] = [];
    if (docDir) {
      await Promise.all(
        [...new Set(figs)].map(async (f) => {
          if (/^(https?:|data:)/.test(f)) return;
          const abs = f.startsWith('/') ? f : `${docDir}/${f}`;
          try {
            const r = await fetch(`${apiUrl('stat')}?path=${encodeURIComponent(abs)}`);
            if (!r.ok) missing.push(f);
          } catch {
            missing.push(f);
          }
        }),
      );
    }
    const unknown = this.bibLoaded
      ? [...new Set(citeKeys(md))].filter((k) => !this.bibKeys.has(k))
      : [];
    const rows = buildChecklist(md, {
      words: wordCount(md),
      wordsMax: wordsMax(md),
      pages: this.lastPages > 0 ? this.lastPages : undefined,
      pagesMax: pagesMax(md),
      bibField: frontmatterField(md, 'bibliography'),
      bibLoaded: this.bibLoaded,
      unknownKeys: unknown,
      missingFigures: missing,
      figureCount: figs.length,
    });
    this.checkBox.replaceChildren();
    const head = document.createElement('b');
    head.textContent = 'Submission check';
    this.checkBox.append(head);
    for (const row of rows) this.checkBox.append(this.checkRow(row));
  }

  private checkRow(row: CheckRow): HTMLElement {
    const el = document.createElement('div');
    el.className = `doc-check-row ${row.state}`;
    el.textContent = `${row.state === 'ok' ? '✓' : row.state === 'warn' ? '⚠' : '✗'} ${row.text}`;
    return el;
  }

  private updateTitle(): void {
    const max = pagesMax(this.editor.value);
    const pages = this.lastPages > 0 ? ` · ${this.lastPages}${max > 0 ? ` / ${max}` : ''} pages` : '';
    const words = ` · ${wordCount(this.editor.value).toLocaleString()} words`;
    const styleDirty = this.stylePane.unsaved ? ' · style unsaved' : '';
    let warn = '';
    if (this.bibLoaded) {
      const unknown = [...new Set(citeKeys(this.editor.value))].filter((k) => !this.bibKeys.has(k));
      if (unknown.length > 0) warn = ` · ⚠ not in library: ${unknown.join(', ')}`;
    }
    if (!this.refsBox.hidden) this.renderRefs();
    this.deps.status(`${this.name}${pages}${words}${this.dirty ? ' · unsaved' : ''}${styleDirty}${warn}`);
  }
}
