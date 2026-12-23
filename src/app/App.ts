/**
 * Orchestrator: owns DocumentModel + Viewport + Stage + Selection + History
 * and the UI wiring. The only module that knows everyone; tools/panels/
 * modules get passed the pieces they need, never the App itself.
 */

import { DocumentModel } from '../core/doc/DocumentModel';
import { FsaFileLink, FileWatcher, ServerFileLink, type FileLink } from '../core/doc/FileLink';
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
import { CommandBar } from '../ui/CommandBar';
import { EditPanel } from '../ui/EditPanel';
import { ElementTree } from '../ui/ElementTree';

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

  private hint: HTMLElement;
  private zoomLabel: HTMLElement;
  private docName: HTMLElement;
  private statusText: HTMLElement;
  private fileInput: HTMLInputElement;
  private link: FileLink | null = null;
  private watcher: FileWatcher | null = null;
  private reloading = false;

  constructor(host: HTMLElement) {
    this.stage = new Stage(host);
    this.viewport.attachWrap(this.stage.wrap);
    this.overlay = new Overlay(this.stage.overlay);

    this.hint = document.getElementById('empty-hint')!;
    this.zoomLabel = document.getElementById('zoom-label')!;
    this.docName = document.getElementById('doc-name')!;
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
    });

    this.tree = new ElementTree(document.getElementById('tree-panel')!, this.selection);
    new EditPanel(document.getElementById('edit-panel')!, this.selection);
    this.cmdBar = new CommandBar({
      fit: () => this.fit(),
      zoom: (factor) => {
        const { width, height } = this.stage.stageSize;
        this.viewport.zoomCenter(width, height, factor);
      },
      setZoomPercent: (percent) => {
        const target = percent / 100;
        const factor = target / this.viewport.state.scale;
        const { width, height } = this.stage.stageSize;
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
        if (this.doc.isEmpty || !this.doc.viewBox) return;
        const vb = this.doc.viewBox;
        this.selection.set(this.bboxIndex.query({ x: vb.x, y: vb.y, width: vb.width, height: vb.height }));
      },
      clearSelection: () => this.selection.clear(),
      openPath: (path) => void this.openByPath(path),
      save: () => void this.save(),
      status: (text) => this.setStatus(text),
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === '`' && !(e.target instanceof HTMLInputElement)) {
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
    });
    this.selection.on('change', () => {
      this.overlay.drawSelection(this.selection, this.stage);
      this.updateStatusFromDoc();
    });
  }

  openText(name: string, text: string, link: FileLink | null = null): void {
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
    if (!this.reloading) {
      const { width, height } = this.stage.stageSize;
      this.viewport.fit(width, height, this.doc.sizePx!.widthPx, this.doc.sizePx!.heightPx);
    }
    this.setLink(link);
    this.updateStatusFromDoc();
  }

  /** Open a server-side file by absolute path and watch it for changes. */
  async openByPath(path: string): Promise<void> {
    const link = new ServerFileLink(path.trim());
    try {
      const text = await link.read();
      this.openText(basename(path), text, link);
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
    if (this.doc.isEmpty) return;
    const text = this.doc.serialize();
    if (!this.link) {
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = this.doc.fileName || 'figure.svg';
      a.click();
      URL.revokeObjectURL(url);
      this.setStatus('Downloaded (no file link — use Open path… or Open local… for live reload)');
      return;
    }
    try {
      await this.link.write(text);
      await this.watcher?.syncBaseline();
      this.setStatus(`Saved → ${this.link.label}`);
    } catch (err) {
      this.setStatus(`Save failed: ${String(err)}`);
    }
  }

  fit(): void {
    if (this.doc.isEmpty) return;
    const { width, height } = this.stage.stageSize;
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

  private onDocChanged(): void {
    this.bboxIndex?.invalidate();
    this.overlay.drawSelection(this.selection, this.stage);
    this.tree.refresh();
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
    document.getElementById('btn-open')!.addEventListener('click', () => this.fileInput.click());
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      if (file) void this.readFile(file);
      this.fileInput.value = '';
    });
    document.getElementById('btn-open-path')!.addEventListener('click', () => {
      const path = window.prompt('Absolute path to an SVG the editor can read:');
      if (path) void this.openByPath(path);
    });
    document.getElementById('btn-open-local')!.addEventListener('click', () => void this.openLocal());
    document.getElementById('btn-save')!.addEventListener('click', () => void this.save());
    document.getElementById('btn-fit')!.addEventListener('click', () => this.fit());
    document.getElementById('btn-zoom-in')!.addEventListener('click', () => {
      const { width, height } = this.stage.stageSize;
      this.viewport.zoomCenter(width, height, 1.25);
    });
    document.getElementById('btn-zoom-out')!.addEventListener('click', () => {
      const { width, height } = this.stage.stageSize;
      this.viewport.zoomCenter(width, height, 1 / 1.25);
    });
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

    stageEl.addEventListener('pointerdown', (e) => {
      const wantPan = e.button === 1 || this.tool.spaceDown;
      if (wantPan) {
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
      if (panning) {
        this.viewport.pan(e.clientX - last.x, e.clientY - last.y);
        last = { x: e.clientX, y: e.clientY };
        return;
      }
      this.tool.onPointerMove(e);
    });
    const end = (e: PointerEvent) => {
      if (panning) {
        panning = false;
        stageEl.classList.remove('panning');
      }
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
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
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
      } else if (key === 'escape') {
        this.selection.clear();
      } else if (key === '+' || key === '=') {
        const { width, height } = this.stage.stageSize;
        this.viewport.zoomCenter(width, height, 1.25);
      } else if (key === '-') {
        const { width, height } = this.stage.stageSize;
        this.viewport.zoomCenter(width, height, 1 / 1.25);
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
