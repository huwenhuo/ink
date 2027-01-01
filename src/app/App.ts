/**
 * Orchestrator: owns DocumentModel + Viewport + Stage + Selection + History
 * and the UI wiring. The only module that knows everyone; tools/panels/
 * modules get passed the pieces they need, never the App itself.
 */

import { DocumentModel } from '../core/doc/DocumentModel';
import {
  apiActiveBib,
  apiInkwell,
  apiRoots,
  apiUrl,
  FsaFileLink,
  FileWatcher,
  ServerFileLink,
  type FileLink,
} from '../core/doc/FileLink';
import { ResizeTool } from '../core/edit/ResizeTool';
import { SelectTool } from '../core/edit/SelectTool';
import { Selection } from '../core/edit/Selection';
import {
  deleteSelection,
  duplicateSelection,
  groupSelection,
  lowerSelection,
  raiseSelection,
  ungroupSelection,
  type StructureCtx,
} from '../core/edit/structure';
import { History } from '../core/history/History';
import { BboxIndex } from '../core/view/bboxes';
import { Overlay } from '../core/view/Overlay';
import { Stage } from '../core/view/Stage';
import { Viewport } from '../core/view/Viewport';
import { DocModule } from '../modules/doc/DocModule';
import { StylePane } from '../modules/doc/StylePane';
import { RefsModule } from '../modules/refs/RefsModule';
import { GelModule } from '../modules/gel/GelModule';
import { CsvModule } from '../modules/table/CsvModule';
import { PlotModule } from '../modules/table/PlotModule';
import { NodeModule } from '../modules/nodes/NodeModule';
import { TextRecoverModule } from '../modules/textrecover/TextRecoverModule';
import { ShapesModule } from '../modules/shapes/ShapesModule';
import { TextModule } from '../modules/text/TextModule';
import { CommandBar } from '../ui/CommandBar';
import { FileBrowser } from '../ui/FileBrowser';
import { FilePanel } from '../ui/FilePanel';
import { EditPanel } from '../ui/EditPanel';
import { ElementTree } from '../ui/ElementTree';
import { makeSplitter } from '../ui/splitter';
import {
  LEGACY_KEY,
  parseSession,
  RESTORABLE,
  restorePlan,
  serializeSession,
  SESSION_KEY,
  type Session,
} from './session';

/** True when the event target is a text entry (input, textarea, CodeMirror,
 *  or any contenteditable — the Edit view's paragraphs would otherwise have
 *  every letter fire an SVG shortcut: t place-text, n node editor, …). */
function isInField(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    (t instanceof HTMLElement && (t.isContentEditable || t.closest('.cm-editor') !== null))
  );
}

export class App {
  readonly doc = new DocumentModel();
  readonly stage: Stage;
  readonly viewport = new Viewport();
  readonly selection = new Selection();
  readonly history = new History(25);

  private overlay: Overlay;
  private bboxIndex: BboxIndex;
  private tool: SelectTool;
  private tree: ElementTree;
  private cmdBar: CommandBar;
  private resize: ResizeTool;
  private text: TextModule;
  private shapes: ShapesModule;
  private nodes: NodeModule;
  private recover: TextRecoverModule;
  private docs: DocModule;
  private refs: RefsModule;
  private gel: GelModule;
  private csv: CsvModule;
  private plot: PlotModule;
  private browser: FileBrowser;
  private files: FilePanel;
  private lastDir = '';

  private hint: HTMLElement;
  private zoomLabel: HTMLElement;
  private docName: HTMLElement;
  /** the figure's tab in the unified strip (App-owned; doc tabs are DocModule's). */
  private svgTabHost: HTMLElement;
  /** The strip's third host: `.style`/`.bib` files shown as plain text. */
  private textTabHost: HTMLElement;
  private stationTabHost: HTMLElement;
  /** the last gel/csv/plot station (path to reopen it with + what the tab
   *  says); survives mode switches so the user can always walk back */
  private stationTab: { path: string; label: string } | null = null;
  /** Open text files — a list, so two .bib sheets can sit side by side in
   *  the strip. `styleView` is the live buffer of the SHOWN one only; the
   *  others rest in these records (stashText writes the buffer back on
   *  every switch, so `text`/`dirty` stay honest for hidden tabs). */
  private textTabs: { key: string; name: string; link: FileLink | null; text: string; dirty: boolean }[] = [];
  private textShown: string | null = null;
  /** The SHOWN tab's file — never `link`, which belongs to the figure and
   *  drives its watcher and Save; borrowing it made the figure save onto
   *  the sheet. */
  private textLink: FileLink | null = null;
  /** unsaved figure edits (approximate: any edit sets it, save/open clears it). */
  private svgDirty = false;
  /** Standalone editor for .style files opened directly from the panel. */
  private styleView: StylePane;
  private styleWrap: HTMLDivElement;
  private statusText: HTMLElement;
  private fileInput: HTMLInputElement;
  private link: FileLink | null = null;
  private watcher: FileWatcher | null = null;
  private reloading = false;
  /** Has the current overflow been explained? See `noteOverflow`. */
  private warnedPan = false;

  constructor(host: HTMLElement) {
    this.stage = new Stage(host);
    this.viewport.attachStage(this.stage);
    this.overlay = new Overlay(this.stage.overlay);

    this.hint = document.getElementById('empty-hint')!;
    this.zoomLabel = document.getElementById('zoom-label')!;
    // name store only — the tab strip (svg-tab + doc-tabs) is the display
    this.docName = document.createElement('span');
    this.svgTabHost = document.getElementById('svg-tab')!;
    this.textTabHost = document.getElementById('text-tab')!;
    this.stationTabHost = document.getElementById('station-tab')!;
    this.statusText = document.getElementById('status-text')!;
    this.fileInput = document.getElementById('file-input') as HTMLInputElement;

    this.bboxIndex = new BboxIndex(() => this.doc.svg);
    this.tool = new SelectTool({
      doc: this.doc,
      stage: this.stage,
      viewport: this.viewport,
      selection: this.selection,
      overlay: this.overlay,
      bboxIndex: this.bboxIndex,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
      status: (t) => this.setStatus(t),
    });

    this.tree = new ElementTree(document.getElementById('tree-panel')!, this.selection);
    // drag the element tree wider/narrower (survives reloads)
    const treeSplit = document.createElement('div');
    treeSplit.className = 'splitter splitter-tree';
    document.getElementById('tree-panel')!.insertAdjacentElement('afterend', treeSplit);
    makeSplitter({ handle: treeSplit, target: document.getElementById('tree-panel')!, prop: 'width', min: 160, storageKey: 'ink.tree.w' });
    this.resize = new ResizeTool({
      doc: this.doc,
      stage: this.stage,
      viewport: this.viewport,
      selection: this.selection,
      overlay: this.overlay,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
    });
    this.text = new TextModule({
      doc: this.doc,
      stage: this.stage,
      viewport: this.viewport,
      selection: this.selection,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
      status: (t) => this.setStatus(t),
    });
    new EditPanel(document.getElementById('edit-panel')!, this.selection, {
      doc: this.doc,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
    });
    // property panel mirrors the tree: draggable, remembered, drag left grows
    const editSplit = document.createElement('div');
    editSplit.className = 'splitter splitter-edit';
    const editPanel = document.getElementById('edit-panel')!;
    editPanel.insertAdjacentElement('beforebegin', editSplit);
    makeSplitter({ handle: editSplit, target: editPanel, prop: 'width', min: 180, storageKey: 'ink.edit.w', invert: true });
    this.shapes = new ShapesModule({
      doc: this.doc,
      stage: this.stage,
      viewport: this.viewport,
      selection: this.selection,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
      status: (t) => this.setStatus(t),
    });
    this.nodes = new NodeModule({
      doc: this.doc,
      stage: this.stage,
      viewport: this.viewport,
      selection: this.selection,
      overlay: this.overlay,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
      status: (t) => this.setStatus(t),
    });
    this.recover = new TextRecoverModule({
      doc: this.doc,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
      status: (t) => this.setStatus(t),
    });
    this.docs = new DocModule({
      host,
      tabHost: document.getElementById('doc-tabs')!,
      openPath: (path) => void this.openByPath(path),
      openEx: (arg) => this.openExPath(arg),
      completeEx: (arg) => this.completeExPath(arg),
      status: (t) => this.setStatus(t),
      onActiveChanged: (active) => {
        if (active) {
          // tabs are clickable from every mode: entering a doc leaves refs
          // (buffer stays in memory) and the standalone style editor
          // (saved best-effort — same auto-save as the Place panel)
          if (this.refs.active) this.refs.exit();
          this.gel.exit();
          this.csv.exit();
          this.plot.exit();
          if (!this.styleWrap.hidden) {
            this.stashText();
            void this.styleView.save().catch(() => {});
            this.styleWrap.hidden = true;
          }
        } else {
          this.setVimMode(null);
        }
        this.applyMode();
      },
      onMode: (m) => this.setVimMode(m),
    });
    this.refs = new RefsModule({
      host,
      status: (t) => this.setStatus(t),
      // nothing mode-independent to do here: applyMode owns the chrome
      onActiveChanged: () => this.applyMode(),
      // the other view of the library: the raw .bib in the text pane
      onShowText: () => {
        if (this.refs.path) void this.openByPath(this.refs.path);
      },
    });
    this.gel = new GelModule({
      host,
      status: (t) => this.setStatus(t),
      onActiveChanged: () => {
        this.applyMode();
        this.writeSession(); // the gel image is the active file while shown
      },
    });
    this.csv = new CsvModule({
      host,
      status: (t) => this.setStatus(t),
      onActiveChanged: () => {
        this.applyMode();
        this.writeSession(); // the csv is the active file while shown
      },
      onOpen: (p) => void this.openByPath(p), // 📈: plot.json → plot interface
    });
    this.plot = new PlotModule({
      host,
      status: (t) => this.setStatus(t),
      onActiveChanged: () => {
        this.applyMode();
        this.writeSession(); // the plot spec is the active file while shown
      },
      onOpen: (p) => void this.openByPath(p), // ✎ → figure editor, ⤺ → grid
    });
    this.styleView = new StylePane({
      onSave: async (text) => {
        if (!(this.textLink instanceof ServerFileLink)) throw new Error('no file link');
        const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(this.textLink.path)}`, {
          method: 'POST',
          body: text,
        });
        if (!r.ok) throw new Error(await r.text());
        this.setStatus(`Saved → ${this.textLink.path}`);
      },
      onDirty: () => this.renderTextTabs(), // the tab's unsaved dot
      status: (t) => this.setStatus(t),
      onMode: (m) => this.setVimMode(m),
      // the other view of a .bib: the manager's table
      onOpenTable: () => {
        if (this.textPath && /\.bib$/i.test(this.textPath)) this.openLibrary(this.textPath);
      },
      // `:q` on a text tab: the tab's ✕ (prompts if dirty)
      onQuit: () => this.closeText(),
      openEx: (arg) => this.openExPath(arg),
      completeEx: (arg) => this.completeExPath(arg),
    });
    this.styleWrap = document.createElement('div');
    this.styleWrap.className = 'style-view';
    this.styleWrap.hidden = true;
    this.styleWrap.append(this.styleView.element);
    host.append(this.styleWrap);
    this.browser = new FileBrowser((path) => {
      const cut = path.lastIndexOf('/');
      if (cut > 0) this.lastDir = path.slice(0, cut);
      if (/\.bib$/i.test(path)) {
        this.files.setActive(path);
        this.openLibrary(path);
        return;
      }
      void this.openByPath(path);
    });
    this.refs.setPicker(() => void this.browser.open(this.lastDir));
    this.files = new FilePanel((path) => {
      if (/\.bib$/i.test(path)) this.openLibrary(path);
      else void this.openByPath(path);
    });
    this.cmdBar = new CommandBar({
      fit: () => this.fit(),
      zoom: (factor) => {
        const { width, height } = this.stage.visibleSize;
        this.viewport.zoomStepCenter(width, height, factor);
      },
      setZoomPercent: (percent) => {
        const target = percent / 100;
        const factor = target / this.viewport.state.scale;
        const { width, height } = this.stage.visibleSize;
        this.viewport.zoomCenter(width, height, factor);
      },
      undo: () => this.undoRedo(true),
      redo: () => this.undoRedo(false),
      del: () => {
        const ctx = this.structureCtx();
        if (ctx) deleteSelection(ctx);
      },
      duplicate: () => {
        const ctx = this.structureCtx();
        if (ctx) duplicateSelection(ctx);
      },
      group: () => {
        const ctx = this.structureCtx();
        if (ctx) groupSelection(ctx);
      },
      ungroup: () => {
        const ctx = this.structureCtx();
        if (ctx) ungroupSelection(ctx);
      },
      raise: () => {
        const ctx = this.structureCtx();
        if (ctx) raiseSelection(ctx);
      },
      lower: () => {
        const ctx = this.structureCtx();
        if (ctx) lowerSelection(ctx);
      },
      selectAll: () => {
        if (this.doc.isEmpty) return;
        this.selection.set(this.bboxIndex.query({ x: -1e9, y: -1e9, width: 2e9, height: 2e9 }));
      },
      clearSelection: () => this.selection.clear(),
      openPath: (path) => void this.openByPath(path),
      save: () => void this.save(),
      docCommand: (verb, arg) => {
        if (verb === 'newdoc') {
          if (!/^[A-Za-z0-9_-]+$/.test(arg)) {
            this.setStatus('new doc name: letters, digits, - and _');
            return true;
          }
          void this.docs.newDocNamed(arg);
          return true;
        }
        if (verb === 'refs') {
          if (!this.refs.active) this.docs.exit();
          void this.refs.toggle();
          return true;
        }
        if (verb === 'import') {
          const m = /^doi\s+(\S+)$/.exec(arg);
          if (m) void this.refs.importDoi(m[1]);
          else this.setStatus('usage: import doi <doi>');
          return true;
        }
        if (!this.docs.active) return false;
        switch (verb) {
          case 'export':
            if (arg === 'docx') this.docs.exportDocx();
            else if (arg === 'pptx') this.docs.exportPptx();
            else this.docs.exportPdf();
            return true;
          case 'fit': {
            const n = parseInt(arg, 10);
            if (Number.isFinite(n) && n >= 1) void this.docs.fitTo(n);
            return true;
          }
          case 'bundle':
            void this.docs.bundleDoc();
            return true;
          case 'check':
            this.docs.toggleCheck();
            return true;
          case 'cite':
            this.docs.searchCite(arg);
            return true;
          default:
            return false;
        }
      },
      status: (text) => this.setStatus(text),
    });
    window.addEventListener('keydown', (e) => {
      if (isInField(e.target)) return; // typing in inputs / CodeMirror (vim!)
      if (e.key === '\\') {
        e.preventDefault();
        this.togglePanel('files-off');
        return;
      }
      if (e.key === '`') {
        e.preventDefault();
        this.cmdBar.focus();
      }
    });

    this.wireToolbar();
    this.wirePointer();
    this.wireDrop();
    this.wireKeys();

    this.viewport.on('change', () => {
      this.updateZoomLabel();
      this.overlay.drawSelection(this.selection, this.stage);
      this.nodes.sync();
      this.noteOverflow();
    });
    this.selection.on('change', () => {
      this.nodes.syncSelection();
      this.overlay.drawSelection(this.selection, this.stage);
      this.updateStatusFromDoc();
    });

    // don't let a tab close with un-saved edits silently
    window.addEventListener('beforeunload', (e) => {
      this.writeSession(); // the open set, as of the moment the page goes away
      if (this.docs.unsaved || this.refs.unsaved || this.styleView.unsaved) e.preventDefault();
    });
    // the reliable one on mobile/background-tab discard, where beforeunload skips
    window.addEventListener('pagehide', () => this.writeSession());

    this.applyMode(); // initial toolbar = "empty" until a file opens
    // ./start.sh FIG.svg appends ?open=/abs/path to the URL (one per file);
    // otherwise put back what this browser had open (JupyterLab-style).
    const params = new URLSearchParams(window.location.search);
    const autoOpen = params.getAll('open').filter((p) => RESTORABLE.test(p));
    const saved = parseSession(
      localStorage.getItem(SESSION_KEY),
      localStorage.getItem(LEGACY_KEY), // the old one-path entry, read once
    );
    localStorage.removeItem(LEGACY_KEY);
    if (params.has('open')) void this.autoOpen(autoOpen);
    else void this.restoreFromServer(saved);
  }

  /**
   * Restore the tab strip from the server's copy of the session when there
   * is one — that is what makes the open files follow the user to another
   * computer — and fall back to this browser's localStorage when the server
   * has no session file yet (or the file API is off). An empty session on
   * the server is a deliberate blank: restore nothing, do not resurrect the
   * local copy.
   */
  private async restoreFromServer(local: Session | null): Promise<void> {
    try {
      const r = await fetch(apiUrl('session'));
      if (r.ok) {
        const text = await r.text();
        if (text.trim() !== 'null') {
          const data: unknown = JSON.parse(text);
          if (data && typeof data === 'object' && Array.isArray((data as { open?: unknown }).open) &&
              ((data as { open: unknown[] }).open.length === 0)) {
            return; // blank on purpose
          }
          const s = parseSession(text, null) ?? local;
          if (s) void this.restoreSession(s);
          return;
        }
      }
    } catch {
      // no server session (or no file API) — localStorage decides
    }
    if (local) void this.restoreSession(local);
  }

  /**
   * `./start.sh DIR a.md figure.svg` opens all those files in this one editor
   * — the internal tab strip is the point, not a pile of browser tabs — and
   * lands on the first, the file you named first. The names arrive either as
   * `?open=/abs/path` params or, when the URL is the short bare `?open` that
   * start.sh prints (terminal links break when they wrap), by asking the
   * server what it was launched with.
   */
  private async autoOpen(paths: string[]): Promise<void> {
    if (paths.length === 0) {
      try {
        const r = await fetch(apiUrl('launch'));
        if (r.ok) {
          const list: unknown = await r.json();
          if (Array.isArray(list)) paths = list.filter((p): p is string => typeof p === 'string' && RESTORABLE.test(p));
        }
      } catch {
        // no launch list — nothing to open
      }
    }
    for (const p of paths) await this.openByPath(p);
    if (paths.length > 1) await this.openByPath(paths[0]);
  }

  /**
   * Put the strip back after a reload: the markdown tabs first (registered, not
   * entered — entering compiles), then the figure, then the file that was on
   * screen, which is what decides the mode we end in.
   */
  private async restoreSession(s: Session): Promise<void> {
    const plan = restorePlan(s);
    await this.docs.restoreTabs(plan.tabs);
    if (plan.figure) await this.openByPath(plan.figure);
    // the text file comes back as a tab, not as the screen — it is a pane that
    // sits over the others, and a reload should not end on it
    for (const p of plan.texts) await this.openTextQuiet(p);
    // the library last: opening a .bib as text steps out of refs mode, so a
    // table loaded before it would just be closed again. load it even when it
    // is the active file — if the text view of it was on screen instead of
    // the table, the table should still hold it after the reload
    if (plan.library && !plan.libraryShown) {
      await this.refs.openQuiet(plan.library);
      await this.openTextQuiet(plan.library);
    }
    if (plan.libraryShown) this.openLibrary(plan.active);
    else await this.openByPath(plan.active);
  }

  /** The figure on disk, if one is open (an unsaved one has no path). */
  private get svgPath(): string | null {
    return this.link instanceof ServerFileLink ? this.link.path : null;
  }

  /** The `.style`/`.bib` in the text view, if one is up. */
  private get textPath(): string | null {
    return this.textLink instanceof ServerFileLink ? this.textLink.path : null;
  }

  /**
   * What a reload should bring back, read from the live editors: every tab, the
   * figure, the library, and whichever of them is on screen.
   */
  private sessionState(): Session {
    const open = [...this.docs.openPaths];
    const texts = this.textTabs.map((t) => (t.link instanceof ServerFileLink ? t.link.path : null));
    for (const p of [this.svgPath, this.refs.path, ...texts]) if (p) open.push(p);
    const mode = this.computeMode();
    // the gel/csv views have no tab — their file is only worth restoring while shown
    if (mode === 'gel') open.push(this.gel.path);
    if (mode === 'csv') open.push(this.csv.path);
    if (mode === 'plot') open.push(this.plot.path);
    const active =
      mode === 'gel'
        ? this.gel.path
        : mode === 'csv'
        ? this.csv.path
        : mode === 'plot'
        ? this.plot.path
        : mode === 'svg'
        ? this.svgPath
        : mode === 'refs'
          ? this.refs.path
          : mode === 'style'
            ? this.textPath
            : this.docs.activePath;
    return { open, active: active ?? null, library: this.refs.path, tableShown: mode === 'refs' };
  }

  /** Cheap enough to write on every open as well as when the page goes away. */
  private writeSession(): void {
    const s = this.sessionState();
    const json = serializeSession(s);
    if (s.open.length === 0) localStorage.removeItem(SESSION_KEY);
    else localStorage.setItem(SESSION_KEY, json);
    // mirror to the server (inkwell/session.json): the open set should
    // survive a change of computer, not just a reload. keepalive so the
    // final write from pagehide/beforeunload still goes out.
    void fetch(apiUrl('session'), { method: 'POST', body: json, keepalive: true }).catch(() => {});
  }

  openText(name: string, text: string, link: FileLink | null = null, show = true): void {
    if (/\.(md|markdown)$/i.test(name)) {
      this.styleWrap.hidden = true;
      this.refs.exit();
      this.gel.exit();
      this.csv.exit();
      this.plot.exit();
      this.docs.enter(name, text, link);
      return;
    }
    // .style (and .bib outside refs mode): a plain text view *over* whatever is
    // already open. It must not touch the figure — neither its document (that
    // labelled the figure's tab "x.style" and then dropped it from the strip)
    // nor its link (Save would then write the sheet onto the .svg).
    if (/\.(style|bib|json)$/i.test(name)) {
      if (this.docs.active) this.docs.exit();
      this.refs.exit();
      this.gel.exit();
      this.csv.exit();
      this.plot.exit();
      const t = this.registerTextTab(name, text, link);
      if (show) this.showTextTab(t);
      else if (this.textShown === t.key) {
        // re-opened hidden (session restore of the active file): yield the pane
        this.styleView.load(name, t.text);
        this.styleView.hide();
      }
      this.applyMode();
      return;
    }
    this.styleWrap.hidden = true;
    if (this.docs.active) this.docs.exit();
    this.refs.exit();
    this.gel.exit();
    this.csv.exit();
    this.plot.exit();
    const result = this.doc.load(text, name);
    if (!result.ok) {
      this.setStatus(`Could not open ${name}: ${result.error}`);
      return;
    }
    this.stage.setDocument(this.doc.svg);
    this.hint.style.display = 'none';
    this.docName.textContent = name;
    this.selection.clear();
    this.history.clear();
    this.bboxIndex.invalidate();
    this.tree.setDocument(this.doc.svg);
    this.viewport.setDocSize(this.doc.sizePx!.widthPx, this.doc.sizePx!.heightPx);
    if (!this.reloading) {
      const { width, height } = this.stage.visibleSize;
      this.viewport.fit(width, height, this.doc.sizePx!.widthPx, this.doc.sizePx!.heightPx);
    }
    this.setLink(link);
    this.svgDirty = false;
    this.updateStatusFromDoc();
    this.applyMode();
  }

  /** The editing context the toolbar follows (data-modes in index.html). */
  private computeMode(): 'empty' | 'svg' | 'doc' | 'refs' | 'style' | 'gel' | 'csv' | 'plot' {
    if (this.gel.active) return 'gel';
    if (this.csv.active) return 'csv';
    if (this.plot.active) return 'plot';
    if (!this.styleWrap.hidden) return 'style';
    if (this.refs.active) return 'refs';
    if (this.docs.active) return 'doc';
    if (!this.doc.isEmpty) return 'svg';
    return 'empty';
  }

  /** Show only the toolbar controls whose data-modes include the context. */
  private applyMode(): void {
    const mode = this.computeMode();
    // The figure's content box steps out entirely outside svg mode: the
    // doc/refs/style views are absolute children of the same scroll port, and
    // an oversized box would leave scrollbars under the editor (and a leftover
    // scroll would draw those views shifted).
    this.stage.root.hidden = mode !== 'svg';
    // one class for the whole app, so the panels hide for every mode that is
    // not the figure — including the ones added after this rule was written
    document.getElementById('app')?.classList.toggle('svg-mode', mode === 'svg');
    // and the exact mode, so CSS can light exactly one tab: doc tabs mark the
    // current doc even while the figure or the style pane is on screen
    document.getElementById('app')?.setAttribute('data-mode', mode);
    if (mode !== 'svg') this.viewport.resetScroll();
    const chrome = document.querySelectorAll<HTMLElement>('#toolbar [data-modes], #mode-bar');
    for (const el of chrome) {
      el.hidden = !(el.dataset.modes ?? '').split(' ').includes(mode);
    }
    this.hint.style.display = mode === 'empty' ? 'flex' : 'none'; // start screen
    // the toolbar is editing chrome — the start screen replaces it entirely.
    // gel mode keeps it: the open-file tabs live here, and hiding it left no
    // way back to the md editor (the gel view adds its own bar below)
    const toolbar = document.getElementById('toolbar');
    if (toolbar) toolbar.style.display = mode === 'empty' ? 'none' : 'flex';
    this.renderSvgTab();
    this.renderTextTabs();
    this.renderStationTab();
  }

  /** The unified strip's figure tab: click switches back from doc mode,
   *  ✕ closes the figure and leaves the documents open. */
  private renderSvgTab(): void {
    const host = this.svgTabHost;
    host.replaceChildren();
    host.hidden = this.doc.isEmpty; // the span has no data-modes now — we own hidden
    if (this.doc.isEmpty) return;
    const name = this.docName.textContent || this.link?.label || this.doc.fileName || 'figure.svg';
    const el = document.createElement('div');
    el.className = 'doc-tab' + (this.computeMode() === 'svg' ? ' on' : '');
    el.title =
      (this.link instanceof ServerFileLink ? `${this.link.path}\n` : '') +
      'click to switch to the figure editor';
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = name;
    el.append(nm);
    if (this.svgDirty) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.textContent = '●';
      el.append(dot);
    }
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'x';
    x.textContent = '✕';
    x.title = 'close the figure — open documents stay in the strip';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeSvg();
    });
    el.append(x);
    el.addEventListener('click', () => this.backToSvg());
    host.append(el);
  }

  /**
   * The strip's third host: `.style`/`.bib` files open as plain text, one tab
   * each. They are views over the other files rather than documents of their
   * own, so a tab says *open* (it survives clicking to the figure, and a
   * reload) while `.on` says this one is on screen.
   */
  private renderTextTabs(): void {
    const host = this.textTabHost;
    host.replaceChildren();
    host.hidden = this.textTabs.length === 0;
    for (const t of this.textTabs) {
      const shown = t.key === this.textShown && !this.styleWrap.hidden;
      const dirty = t.key === this.textShown ? this.styleView.unsaved : t.dirty;
      const path = t.link instanceof ServerFileLink ? t.link.path : null;
      const el = document.createElement('div');
      el.className = 'doc-tab' + (shown ? ' on' : '');
      el.title = `${path ?? t.name}\nclick to show this text file`;
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = t.name;
      el.append(nm);
      if (dirty) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.textContent = '●';
        el.append(dot);
      }
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.textContent = '✕';
      x.title = 'close this text file — the others, the figure and documents stay open';
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeText(t.key);
      });
      el.append(x);
      el.addEventListener('click', () => this.showText(t.key));
      host.append(el);
    }
  }

  /** The strip's fourth host: the gel/csv/plot station you last stood in.
   *  One tab, persistent across modes (that's the point — walk back after
   *  moving to the figure or a doc); `.on` while that station is on screen. */
  private renderStationTab(): void {
    const host = this.stationTabHost;
    host.replaceChildren();
    host.hidden = !this.stationTab;
    if (!this.stationTab) return;
    const { path, label } = this.stationTab;
    const shown = ['gel', 'csv', 'plot'].includes(this.computeMode());
    const el = document.createElement('div');
    el.className = 'doc-tab' + (shown ? ' on' : '');
    el.title = `${path}\nclick to return to this station`;
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = label;
    el.append(nm);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'x';
    x.textContent = '✕';
    x.title = 'close this station';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      if (shown) this.closeFile(); // on screen: ✕ closes the view (and the tab)
      else {
        this.stationTab = null;
        this.renderStationTab();
      }
    });
    el.append(x);
    el.addEventListener('click', () => void this.openByPath(path));
    host.append(el);
  }

  /** Add/refresh a text tab WITHOUT touching the view — the refs table and
   *  a .bib text tab are two views of one file, and opening the table must
   *  not steal the screen from whatever is on it. */
  private registerTextTab(name: string, text: string, link: FileLink | null): {
    key: string; name: string; link: FileLink | null; text: string; dirty: boolean;
  } {
    const key = link instanceof ServerFileLink ? link.path : `mem:${name}`;
    let t = this.textTabs.find((d) => d.key === key);
    if (!t) {
      t = { key, name, link, text, dirty: false };
      this.textTabs.push(t);
    } else {
      t.name = name;
      t.link = link;
      // a hidden tab refreshes from disk only when its record is clean;
      // the shown tab refreshes only when the pane holds no edits
      const clean = this.textShown === key ? !this.styleView.unsaved : !t.dirty;
      if (clean) t.text = text;
    }
    // opening a .bib tab makes it the clipper's target (last wins)
    if (/\.bib$/i.test(name) && link instanceof ServerFileLink) apiActiveBib(link.path);
    this.renderTextTabs();
    return t;
  }

  /** Read a file just to give it a tab (no view change); silent if it is gone. */
  private async openTextQuiet(path: string): Promise<void> {
    try {
      const link = new ServerFileLink(path);
      this.registerTextTab(basename(path), await link.read(), link);
    } catch {
      /* file vanished — no tab for it */
    }
  }

  /** Write the live pane buffer back into its tab record (the pane is a
   *  single editor; the records are what hidden tabs rest in). */
  private stashText(): void {
    if (this.textShown === null) return;
    const t = this.textTabs.find((d) => d.key === this.textShown);
    if (t) {
      t.text = this.styleView.current;
      t.dirty = this.styleView.unsaved;
    }
  }

  /** Make one tab the shown one: stash the old buffer, load this one. */
  private showTextTab(t: { key: string; name: string; link: FileLink | null; text: string }): void {
    if (this.textShown !== t.key) this.stashText();
    this.textShown = t.key;
    this.textLink = t.link;
    this.gel.exit(); // any tab click leaves the gel/csv views (they have no tab)
    this.csv.exit();
    this.plot.exit();
    this.styleView.load(t.name, t.text);
    this.styleView.show();
    this.styleWrap.hidden = false;
    this.hint.style.display = 'none';
  }

  /** Text tab click: bring that file's pane over the canvas. */
  private showText(key?: string): void {
    const t =
      this.textTabs.find((d) => d.key === (key ?? this.textShown)) ??
      this.textTabs[this.textTabs.length - 1];
    if (!t) return;
    if (t.key !== this.textShown) this.showTextTab(t);
    else {
      this.styleView.show();
      this.styleWrap.hidden = false;
      this.hint.style.display = 'none';
    }
    if (t.link instanceof ServerFileLink && /\.bib$/i.test(t.name)) apiActiveBib(t.link.path);
    this.applyMode();
  }

  /** Text tab ✕: put that file away; show the neighbour if the pane was up. */
  private closeText(key?: string): void {
    this.stashText();
    const idx = this.textTabs.findIndex((d) => d.key === (key ?? this.textShown));
    if (idx < 0) return;
    const t = this.textTabs[idx];
    if (t.dirty && !window.confirm(`unsaved changes in ${t.name} — close anyway?`)) return;
    this.textTabs.splice(idx, 1);
    const wasVisible = !this.styleWrap.hidden;
    if (this.textShown === t.key) {
      this.textShown = null;
      this.textLink = null;
      this.styleView.hide();
      this.styleWrap.hidden = true;
      const next = wasVisible ? this.textTabs[Math.min(idx, this.textTabs.length - 1)] : undefined;
      if (next) this.showTextTab(next);
    }
    this.applyMode();
    this.writeSession();
  }

  /** svg tab click: leave doc/refs mode back to the figure (others stay open). */
  private backToSvg(): void {
    if (this.computeMode() === 'svg') return;
    if (this.docs.active) this.docs.exit();
    if (this.refs.active) this.refs.exit();
    this.gel.exit();
    this.csv.exit();
    this.plot.exit();
    this.styleWrap.hidden = true; // the text view yields, its tab stays open
    this.applyMode();
    this.overlay.drawSelection(this.selection, this.stage);
    this.setStatus(this.link ? this.link.label : this.doc.fileName);
  }

  /** svg tab ✕: close just the figure; documents (and refs) stay open. */
  private closeSvg(): void {
    const name = this.docName.textContent || 'Figure';
    if (this.svgDirty && !window.confirm(`${name}: unsaved edits — close anyway?`)) return;
    this.nodes.exit();
    this.setLink(null);
    this.doc.clear();
    this.stage.setDocument(null);
    this.tree.setDocument(null);
    this.selection.clear();
    this.history.clear();
    this.bboxIndex.invalidate();
    this.docName.textContent = '';
    this.files.setActive('');
    this.svgDirty = false;
    this.writeSession(); // one fewer open file from here on
    this.setStatus(this.docs.active || this.refs.active ? 'Figure closed' : 'Closed');
    this.applyMode();
  }

  /** vim mode indicator in the status bar (doc mode only). */
  private setVimMode(m: 'NORMAL' | 'INSERT' | 'VISUAL' | null): void {
    const el = document.getElementById('vim-mode');
    if (!el) return;
    el.hidden = m === null;
    if (m) el.textContent = m;
  }

  /**
   * All three panels are chrome, not content, and all three hide the same way:
   * one `*-off` class on #app (app.css), each with its own name so the toggles
   * stay independent.
   */
  private togglePanel(offClass: 'files-off' | 'tree-off' | 'edit-off'): void {
    document.getElementById('app')?.classList.toggle(offClass);
  }

  /** Pick a library from the browser: refs draws over the canvas, and the text
   *  pane is the topmost pane, so it has to step out or the library opens
   *  underneath it — visible only as a toolbar that no longer matches. */
  private openLibrary(path: string): void {
    this.styleWrap.hidden = true;
    this.gel.exit();
    this.csv.exit();
    this.plot.exit();
    void this.refs.openPicked(path);
    // the table and the raw text are two views of one file: the strip shows
    // the file either way, so the text tab comes along without stealing focus
    void this.openTextQuiet(path);
    this.writeSession(); // the library belongs to the session, not just the view
  }

  private async toggleRefs(): Promise<void> {
    if (!this.refs.active) {
      this.docs.exit();
      this.gel.exit();
      this.csv.exit();
      this.plot.exit();
      // refs draws over the canvas too, and the text pane is the topmost of the
      // three — leave it up and the library would open underneath it
      this.styleWrap.hidden = true;
    }
    await this.refs.toggle();
  }

  /** Close the open file: back to the start screen, watcher off, and the
   *  session entry rewritten so none of it comes back next time. */
  closeFile(): void {
    const name = this.docName.textContent || this.link?.label || '';
    if ((this.docs.unsaved || this.refs.unsaved || this.styleView.unsaved ||
          this.textTabs.some((t) => t.dirty)) &&
        !window.confirm(`${name ? `${name}: ` : ''}unsaved changes — close anyway?`)) return;
    this.nodes.exit();
    this.docs.exit();
    this.docs.closeAll(); // "Closed" means the whole strip, not just the view
    this.refs.exit();
    this.gel.exit();
    this.csv.exit();
    this.plot.exit();
    this.styleWrap.hidden = true;
    this.styleView.clear();
    this.textTabs = [];
    this.textShown = null;
    this.textLink = null;
    this.stationTab = null; // ✕ closes the whole strip, stations included
    this.setLink(null); // stops the FileWatcher
    this.doc.clear();
    this.stage.setDocument(null);
    this.tree.setDocument(null);
    this.selection.clear();
    this.history.clear();
    this.bboxIndex.invalidate();
    this.docName.textContent = '';
    this.files.setActive('');
    this.svgDirty = false;
    this.writeSession(); // one fewer open file from here on
    // drop ?open= so a browser reload doesn't reopen the file
    const params = new URLSearchParams(window.location.search);
    if (params.has('open')) {
      params.delete('open');
      const q = params.toString();
      history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : ''));
    }
    this.setStatus('Closed');
    this.applyMode();
  }

  /** Base dir for `:open` args typed in an editor: the open file's folder. */
  private exBaseDir(): string {
    const p =
      this.docs.activePath ??
      this.textPath ??
      (this.link instanceof ServerFileLink ? this.link.path : '');
    return p ? p.replace(/\/[^/]*$/, '') : '';
  }

  /** `~/x` → `/home/<netid>/x`. The browser cannot know the server's home,
   *  but the roots do: any root under /home names it. */
  private async expandHome(p: string): Promise<string> {
    if (!p.startsWith('~')) return p;
    const roots = await apiRoots().catch(() => [] as string[]);
    const home = roots.map((r) => /^\/home\/[^/]+/.exec(r)?.[0]).find(Boolean);
    return home ? home + p.slice(1) : p;
  }

  /** Candidate bases for a relative `:open` arg, in order: the open file's
   *  folder (a bare name next door), then the app's folder — inkwell, the
   *  closest thing Ink has to a cwd, so `il4/x.md` works from anywhere. */
  private async exBases(): Promise<string[]> {
    const here = this.exBaseDir();
    const ink = await apiInkwell().catch(() => '');
    return [...new Set([here, ink].filter(Boolean))];
  }

  /** `:open <arg>` — `~` and absolute pass through; relative is tried at
   *  each exBases() root (first that exists wins; the first is opened
   *  anyway so the failure lands in the status bar). */
  private openExPath(arg: string): void {
    void (async () => {
      const a = await this.expandHome(arg);
      if (a.startsWith('/')) {
        void this.openByPath(a);
        return;
      }
      const bases = await this.exBases();
      for (const b of bases) {
        const p = `${b}/${a}`;
        const r = await fetch(`${apiUrl('stat')}?path=${encodeURIComponent(p)}`).catch(() => null);
        if (r?.ok) {
          void this.openByPath(p);
          return;
        }
      }
      void this.openByPath(`${bases[0] ?? ''}/${a}`);
    })();
  }

  /** Tab completion for `:open <arg>`: ls every base's arg-dir, merge,
   *  prefix-filter, insert the longest common prefix (dirs come back with
   *  a trailing / so a second Tab descends). */
  private async completeExPath(arg: string): Promise<string | null> {
    const a = await this.expandHome(arg);
    const cut = a.lastIndexOf('/');
    const typedDir = a.slice(0, cut + 1);
    const part = a.slice(cut + 1);
    const dirs = a.startsWith('/') ? [typedDir] : (await this.exBases()).map((b) => `${b}/${typedDir}`);
    const names = new Set<string>();
    for (const dir of dirs) {
      try {
        const r = await fetch(`${apiUrl('ls')}?path=${encodeURIComponent(dir)}`);
        if (!r.ok) continue;
        const j = (await r.json()) as { dirs: string[]; files: { name: string }[] };
        for (const d of j.dirs) names.add(`${d}/`);
        for (const f of j.files) names.add(f.name);
      } catch {
        /* an unreadable base just contributes nothing */
      }
    }
    const hits = [...names].filter((n) => n.startsWith(part)).sort();
    if (hits.length === 0) return null;
    let cp = hits[0];
    for (const h of hits) while (cp && !h.startsWith(cp)) cp = cp.slice(0, -1);
    return `${typedDir}${cp}`;
  }

  /** Open a server-side file by absolute path and watch it for changes.
   *  `show = false` opens a `.style`/`.bib` without bringing its pane on screen
   *  (session restore: open in the strip, not under the user's eyes). */
  async openByPath(path: string, show = true): Promise<void> {
    const p = path.trim();
    this.files.setActive(p);
    // raster images are the gel quantifier's turf — and they must never reach
    // link.read(): utf8-decoding a PNG is mojibake the text pane would show
    if (/\.(png|jpe?g|webp)$/i.test(p)) {
      this.styleWrap.hidden = true;
      this.docs.exit();
      this.refs.exit();
      await this.csv.exit();
      this.plot.exit();
      await this.gel.enter(p);
      this.stationTab = { path: p, label: basename(p) };
      this.applyMode();
      return;
    }
    // a plot spec opens the plot interface (its csv is found beside it);
    // it must be checked before the generic text path, which would show raw json
    if (/\.plot\.json$/i.test(p)) {
      this.styleWrap.hidden = true;
      this.docs.exit();
      this.refs.exit();
      this.gel.exit();
      this.csv.exit();
      await this.plot.enter(p);
      // the tab names the DATA and clicking opens what the name says — the
      // grid; the plot interface is one 📈 away (falls back to the spec if
      // no csv sits beside it)
      this.stationTab = {
        path: this.plot.dataPath || p,
        label: this.plot.dataPath ? basename(this.plot.dataPath) : basename(p),
      };
      this.applyMode();
      return;
    }
    // csv/tsv is the grid editor's turf: it edits the text file and nothing
    // else — never the SVG/text path (a .csv would die "Not a valid XML/SVG
    // file")
    if (/\.(csv|tsv|tab)$/i.test(p)) {
      this.styleWrap.hidden = true;
      this.docs.exit();
      this.refs.exit();
      this.gel.exit();
      await this.plot.exit(); // a pending spec write lands before anything reads it
      await this.csv.enter(p);
      this.stationTab = { path: p, label: basename(p) };
      this.applyMode();
      return;
    }
    const link = new ServerFileLink(p);
    try {
      const text = await link.read();
      this.openText(basename(p), text, link, show);
      this.writeSession(); // the strip grew by one — or this replaced a view
    } catch (err) {
      this.setStatus(`Open by path failed: ${String(err)} (is the ink file API enabled? path under INK_FILE_ROOTS?)`);
    }
  }

  async openLocal(): Promise<void> {
    const picker = FsaFileLink.picker;
    if (!picker) return;
    try {
      const [entry] = await picker();
      if (!entry) return;
      const link = new FsaFileLink(entry.handle);
      this.openText(link.label, await link.read(), link);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        this.setStatus(`Open local failed: ${String(err)}`);
      }
    }
  }

  /** Save to the linked file, or download when unlinked. */
  async save(): Promise<void> {
    if (!this.styleWrap.hidden) {
      await this.styleView.save();
      return;
    }
    if (this.docs.active) {
      await this.docs.save();
      return;
    }
    if (this.doc.isEmpty) return;
    const text = this.doc.serialize();
    if (!this.link) {
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = this.doc.fileName || 'figure.svg';
      a.click();
      URL.revokeObjectURL(url);
      this.setStatus('Downloaded (no file link — open from the 📁 panel for live reload)');
      return;
    }
    try {
      await this.link.write(text);
      await this.watcher?.syncBaseline();
      this.svgDirty = false;
      this.renderSvgTab();
      this.setStatus(`Saved → ${this.link.label}`);
    } catch (err) {
      this.setStatus(`Save failed: ${String(err)}`);
    }
  }

  /** TIFF button: rasterize the open (server-side) SVG at 300 dpi. */
  private async exportTiff(): Promise<void> {
    if (!(this.link instanceof ServerFileLink) || !/\.svg$/i.test(this.link.path)) {
      this.setStatus('TIFF export needs an SVG opened from the server (📁 panel)');
      return;
    }
    this.setStatus(`rasterizing ${this.link.label} at 300 dpi…`);
    try {
      const r = await fetch(`${apiUrl('figure')}?path=${encodeURIComponent(this.link.path)}&dpi=300`, { method: 'POST' });
      const j = (await r.json()) as { ok: boolean; out?: string; errors?: string };
      this.setStatus(j.ok ? `TIFF → ${j.out}` : `TIFF failed: ${(j.errors ?? 'unknown').slice(0, 160)}`);
    } catch (err) {
      this.setStatus(`TIFF failed: ${String(err)}`);
    }
  }

  fit(): void {
    if (this.doc.isEmpty) return;
    const { width, height } = this.stage.visibleSize;
    this.viewport.fit(width, height, this.doc.sizePx!.widthPx, this.doc.sizePx!.heightPx);
  }

  private structureCtx(): StructureCtx | null {
    if (!this.doc.svg) return null;
    return {
      svg: this.doc.svg,
      selection: this.selection,
      history: this.history,
      onDocChanged: () => this.onDocChanged(),
    };
  }

  private onDocChanged(markDirty = true): void {
    if (markDirty) this.svgDirty = true;
    this.bboxIndex?.invalidate();
    this.overlay.drawSelection(this.selection, this.stage);
    this.nodes.sync();
    this.tree.refresh();
    this.renderSvgTab();
  }

  private undoRedo(undo: boolean): void {
    const label = undo ? this.history.undo() : this.history.redo();
    if (label === null) return;
    this.selection.prune((el) => el.isConnected);
    this.onDocChanged();
    this.setStatus(`${undo ? 'Undo' : 'Redo'}: ${label}`);
  }

  private setLink(link: FileLink | null): void {
    this.watcher?.stop();
    this.link = link;
    if (!link) return;
    this.watcher = new FileWatcher(
      link,
      () => void this.reloadFromDisk(),
      (message) => this.setStatus(message),
    );
    this.watcher.start();
  }

  /** External change detected: re-read the file, keep the view. */
  private async reloadFromDisk(): Promise<void> {
    if (!this.link || this.reloading) return;
    if (!this.styleWrap.hidden && this.styleView.unsaved) {
      this.setStatus(`${this.link.label} changed on disk — kept your unsaved edits (Save overwrites)`);
      return;
    }
    this.reloading = true;
    try {
      const text = await this.link.read();
      const view = { ...this.viewport.state };
      this.openText(this.docName.textContent ?? this.link.label, text, this.link);
      this.viewport.set(view);
      this.setStatus(`Reloaded ${this.link.label} — ${new Date().toLocaleTimeString()}`);
    } catch (err) {
      this.setStatus(`Reload failed: ${String(err)}`);
    } finally {
      this.reloading = false;
    }
  }

  private wireToolbar(): void {
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      if (file) void this.readFile(file);
      this.fileInput.value = '';
    });
    document.getElementById('btn-open-local')!.addEventListener('click', () => void this.openLocal());
    document.getElementById('btn-save')!.addEventListener('click', () => void this.save());
    document.getElementById('btn-close')!.addEventListener('click', () => this.closeFile());
    document.getElementById('btn-text')!.addEventListener('click', () => {
      if (this.doc.isEmpty) this.setStatus('Open a document first');
      else this.text.enterAddMode();
    });
    for (const [id, kind] of [
      ['btn-rect', 'rect'],
      ['btn-ellipse', 'ellipse'],
      ['btn-line', 'line'],
    ] as const) {
      document.getElementById(id)!.addEventListener('click', () => {
        if (this.doc.isEmpty) this.setStatus('Open a document first');
        else this.shapes.startTool(kind);
      });
    }
    document.getElementById('btn-nodes')!.addEventListener('click', () => this.nodes.toggle());
    document
      .getElementById('btn-recover')!
      .addEventListener('click', () => void this.recover.convertAll());
    document.getElementById('btn-tiff')!.addEventListener('click', () => void this.exportTiff());
    document.getElementById('btn-doc')!.addEventListener('click', () => void this.docs.newDoc());
    document.getElementById('btn-files')!.addEventListener('click', () => this.togglePanel('files-off'));
    document.getElementById('btn-tree')!.addEventListener('click', () => this.togglePanel('tree-off'));
    document.getElementById('btn-edit')!.addEventListener('click', () => this.togglePanel('edit-off'));
    document.getElementById('btn-refs')!.addEventListener('click', () => void this.toggleRefs());
    // start-screen cards (empty state)
    document.getElementById('start-svg')!.addEventListener('click', () => this.fileInput.click());
    document.getElementById('start-doc')!.addEventListener('click', () => void this.docs.newDoc());
    document.getElementById('start-slides')!.addEventListener('click', () => void this.docs.newDoc('slides'));
    document.getElementById('start-refs')!.addEventListener('click', () => void this.toggleRefs());
    document.getElementById('btn-fit')!.addEventListener('click', () => this.fit());
    document.getElementById('btn-zoom-in')!.addEventListener('click', () => {
      const { width, height } = this.stage.visibleSize;
      this.viewport.zoomStepCenter(width, height, 1.25);
    });
    document.getElementById('btn-zoom-out')!.addEventListener('click', () => {
      const { width, height } = this.stage.visibleSize;
      this.viewport.zoomStepCenter(width, height, 1 / 1.25);
    });
    for (const id of ['btn-theme', 'start-theme']) {
      document.getElementById(id)!.addEventListener('click', () =>
        this.applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'),
      );
    }
    this.applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'); // icons
  }

  /** ☀/🌙: html[data-theme] flips the token palette (app.css :root vs
   *  [data-theme="light"]), remembered in localStorage. The icon previews
   *  the theme the click will bring. */
  private applyTheme(theme: 'light' | 'dark'): void {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('ink.theme', theme);
    for (const el of document.querySelectorAll<HTMLButtonElement>('.theme-btn')) {
      el.textContent = theme === 'light' ? '🌙' : '☀';
      el.title = theme === 'light' ? 'switch to dark theme' : 'switch to light theme';
    }
  }

  private wirePointer(): void {
    const stageEl = this.stage.root;

    stageEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const point = this.stage.stagePointFrom(e.clientX, e.clientY);
        this.viewport.zoomAt(point, Math.pow(1.0015, -e.deltaY));
      },
      { passive: false },
    );

    let panning = false;
    let last = { x: 0, y: 0 };

    stageEl.addEventListener('dblclick', (e) => {
      if (!this.text.handleDblClick(e)) this.nodes.enterOnDblClick(e);
    });

    stageEl.addEventListener('pointerdown', (e) => {
      if (this.nodes.tryStart(e)) {
        stageEl.setPointerCapture(e.pointerId);
        return; // node markers own the drag while node mode is on
      }
      if (this.text.tryPlaceText(e)) return; // "T" mode claims the next click
      if (this.shapes.tryStart(e)) {
        stageEl.setPointerCapture(e.pointerId);
        return; // shape tool claims the drag
      }
      if (this.resize.tryStart(e)) return; // handles capture on the stage
      // Space and middle-drag always pan. Alt/Cmd pan too, but only off empty
      // canvas — on an element the press still belongs to the select tool, so
      // Alt+click keeps meaning "walk up to the group"; there the drag becomes
      // a pan in pointermove, once the tool has picked but not yet moved.
      const wantPan =
        e.button === 1 || this.tool.spaceDown || ((e.altKey || e.metaKey) && !this.tool.hitTest(e));
      if (wantPan) {
        e.preventDefault(); // no text selection, no native drag of the figure
        panning = true;
        last = { x: e.clientX, y: e.clientY };
        stageEl.classList.add('panning');
        stageEl.setPointerCapture(e.pointerId);
        return;
      }
      if (this.tool.onPointerDown(e)) {
        stageEl.setPointerCapture(e.pointerId);
      }
    });
    stageEl.addEventListener('pointermove', (e) => {
      if (this.nodes.dragging) {
        this.nodes.onPointerMove(e);
        return;
      }
      if (this.shapes.drawing) {
        this.shapes.onPointerMove(e);
        return;
      }
      if (this.resize.active) {
        this.resize.onPointerMove(e);
        return;
      }
      if (panning) {
        this.viewport.pan(e.clientX - last.x, e.clientY - last.y);
        last = { x: e.clientX, y: e.clientY };
        return;
      }
      if ((e.altKey || e.metaKey) && this.tool.gesturePending) {
        // Alt/Cmd started on an element: take the drag over before the tool
        // crosses its threshold, so it never touches the document and the pick
        // the press made stands.
        this.tool.cancelGesture();
        panning = true;
        last = { x: e.clientX, y: e.clientY };
        stageEl.classList.add('panning');
        return;
      }
      this.tool.onPointerMove(e);
    });
    const end = (e: PointerEvent) => {
      if (panning) {
        panning = false;
        stageEl.classList.remove('panning');
      }
      this.nodes.onPointerUp();
      this.shapes.onPointerUp(e);
      this.resize.onPointerUp(e);
      this.tool.onPointerUp(e);
      if (stageEl.hasPointerCapture(e.pointerId)) stageEl.releasePointerCapture(e.pointerId);
    };
    stageEl.addEventListener('pointerup', end);
    stageEl.addEventListener('pointercancel', end);
  }

  private wireDrop(): void {
    const host = this.stage.hostElement;
    host.addEventListener('dragover', (e) => e.preventDefault());
    host.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) void this.readFile(file);
    });
  }

  private wireKeys(): void {
    window.addEventListener('keydown', (e) => {
      if (isInField(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 's') {
        e.preventDefault();
        void this.save();
      } else if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        this.undoRedo(true);
      } else if ((mod && key === 'z' && e.shiftKey) || (mod && key === 'y')) {
        e.preventDefault();
        this.undoRedo(false);
      } else if (mod && key === 'd') {
        e.preventDefault();
        const ctx = this.structureCtx();
        if (ctx) duplicateSelection(ctx);
      } else if (mod && key === 'g') {
        e.preventDefault();
        const ctx = this.structureCtx();
        if (!ctx) return;
        if (e.shiftKey) ungroupSelection(ctx);
        else groupSelection(ctx);
      } else if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        const ctx = this.structureCtx();
        if (ctx) deleteSelection(ctx);
      } else if (key === '[' || key === ']') {
        const ctx = this.structureCtx();
        if (!ctx) return;
        if (key === ']') raiseSelection(ctx);
        else lowerSelection(ctx);
      } else if (key.startsWith('arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const d: Record<string, [number, number]> = {
          arrowleft: [-step, 0],
          arrowright: [step, 0],
          arrowup: [0, -step],
          arrowdown: [0, step],
        };
        const [dx, dy] = d[key] ?? [0, 0];
        this.tool.nudge(dx, dy);
      } else if (key === 'tab') {
        e.preventDefault(); // don't move focus to the browser chrome
        this.tool.cycleBelow(e.shiftKey ? -1 : 1);
      } else if (key === 'escape') {
        this.browser.close();
        this.shapes.cancel();
        this.nodes.exit();
        this.text.cancelAddMode();
        this.selection.clear();
      } else if (key === 'n') {
        this.nodes.toggle();
      } else if (key === 'e') {
        this.togglePanel('tree-off');
      } else if (key === 'p') {
        this.togglePanel('edit-off');
      } else if (key === '+' || key === '=') {
        const { width, height } = this.stage.visibleSize;
        this.viewport.zoomStepCenter(width, height, 1.25);
      } else if (key === '-') {
        const { width, height } = this.stage.visibleSize;
        this.viewport.zoomStepCenter(width, height, 1 / 1.25);
      } else if (key === '0') {
        this.fit();
      }
    });
  }

  private async readFile(file: File): Promise<void> {
    const text = await file.text();
    this.openText(file.name, text);
  }

  private updateZoomLabel(): void {
    this.zoomLabel.textContent = `${Math.round(this.viewport.state.scale * 100)}%`;
  }

  /**
   * Once per overflow: the scrollbars are thin and auto-hiding on a trackpad,
   * so the first zoom past the panel says how to reach the rest of the figure.
   * Re-armed when it fits again, so the next figure gets told too.
   */
  private noteOverflow(): void {
    if (!this.viewport.overflows) {
      this.warnedPan = false;
      return;
    }
    if (this.warnedPan || this.computeMode() !== 'svg') return;
    this.warnedPan = true;
    this.setStatus('Bigger than the panel — Alt/Cmd-drag (or Space-drag) to pan');
  }

  private updateStatusFromDoc(): void {
    if (this.doc.isEmpty) return;
    const vb = this.doc.viewBox!;
    const sel = this.selection.size > 0 ? ` · ${this.selection.size} selected` : '';
    const linkNote = this.link ? ` · linked (watching)` : '';
    this.setStatus(
      `${this.doc.sizePx!.widthPx} × ${this.doc.sizePx!.heightPx} px · viewBox ${vb.width} × ${vb.height}${sel}${linkNote}`,
    );
  }

  private setStatus(text: string): void {
    this.statusText.textContent = text;
  }
}

function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}
