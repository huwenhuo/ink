/**
 * CSV/TSV grid editor (M7 — the data station). Edits the text file and
 * nothing else: cells, headers, rows/cols, autosave, watcher. Plotting is
 * PlotModule's job (📈 opens <stem>.plot.json), finishing a figure is the
 * svg editor's. Text is truth; this grid is one careful pair of hands on it.
 */

import { apiWriteFile, FileWatcher, ServerFileLink } from '../../core/doc/FileLink';
import type { CsvModel } from './csv';
import { parseCsv, serializeCsv } from './csv';

export interface CsvDeps {
  host: HTMLElement;
  status: (text: string) => void;
  onActiveChanged: (active: boolean) => void;
  /** open a file by path (App.openByPath) — 📈 sends <stem>.plot.json to
   *  the plot interface */
  onOpen: (path: string) => void;
}

const RENDER_CAP = 2000; // grid rows in the DOM; the file still saves fully

export class CsvModule {
  active = false;
  readonly root = document.createElement('div');
  /** the csv on screen (the session records it as the active file) */
  path = '';
  private model: CsvModel | null = null;
  private dirty = false; // grid edits not yet written
  private pending = false; // edited again while a save was in flight
  private busy = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private csvWatcher: FileWatcher | null = null;
  private selRow = -1;
  private selCol = -1;

  private gridEl = document.createElement('div');
  private nameEl = document.createElement('b');
  private statusEl = document.createElement('span');

  constructor(private deps: CsvDeps) {
    this.root.className = 'csv-view';
    this.root.style.display = 'none';

    const bar = document.createElement('div');
    bar.className = 'gel-bar csv-bar';
    this.nameEl.className = 'gel-name';
    const btn = (text: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    bar.append(
      this.nameEl,
      btn('＋row', 'add a row', () => this.addRow()),
      btn('＋col', 'add a column', () => this.addCol()),
      btn('−row', 'delete the selected row (click its number)', () => this.delRow()),
      btn('−col', 'delete the selected column (click its header)', () => this.delCol()),
      btn('📈 Plot', 'open the plot interface for this data (<stem>.plot.json)', () =>
        this.deps.onOpen(`${this.path.replace(/\.[^.]+$/, '')}.plot.json`),
      ),
      this.statusEl,
    );
    this.statusEl.className = 'gel-status';

    this.gridEl.className = 'csv-grid';
    this.root.append(bar, this.gridEl);
    deps.host.append(this.root);
  }

  // ---------------------------------------------------------------- lifecycle

  async enter(path: string): Promise<void> {
    this.path = path;
    this.active = true;
    this.dirty = false;
    this.selRow = this.selCol = -1;
    this.root.style.display = 'flex';
    this.deps.onActiveChanged(true);
    this.nameEl.textContent = path.slice(path.lastIndexOf('/') + 1);
    this.deps.status('csv: loading…');
    try {
      this.model = parseCsv(await new ServerFileLink(path).read());
    } catch (err) {
      this.deps.status(`csv: ${String(err)}`);
      return;
    }
    this.renderGrid();
    this.startWatcher();
    this.deps.status(`csv: ${this.model.rows.length} rows × ${this.model.headers.length} cols`);
  }

  /** Flushes a pending autosave and resolves once it is on disk — callers
   *  that open the plot right after (📈) must await it: plot.py reads the
   *  file, so the last grid edit must land before the next station reads. */
  async exit(): Promise<void> {
    if (!this.active) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.save();
    }
    this.csvWatcher?.stop();
    this.active = false;
    this.root.style.display = 'none';
    this.deps.onActiveChanged(false);
  }

  // ------------------------------------------------------------------- server

  /** Autosave target: write the csv text. Concurrent calls re-arm instead of
   *  racing (gel pattern). */
  private async save(): Promise<void> {
    if (!this.model) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.busy) {
      this.queueAutosave(300);
      return;
    }
    this.busy = true;
    try {
      if (this.dirty) {
        await apiWriteFile(this.path, serializeCsv(this.model));
        void this.csvWatcher?.syncBaseline(); // our write is not an outside edit
        this.dirty = false;
      }
      this.busy = false;
      this.deps.status(`csv: saved ${this.path.split('/').pop()}`);
    } catch (err) {
      this.busy = false;
      this.deps.status(`csv: save failed — ${String(err)}`);
      return;
    }
    if (this.pending || this.dirty) {
      this.pending = false;
      this.queueAutosave(200); // edited while the save was in flight
    }
  }

  private queueAutosave(ms = 900): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, ms);
  }

  private markEdited(): void {
    this.dirty = true;
    this.pending = true;
    this.queueAutosave();
  }

  /** Outside edit of the csv (vim, R write.csv): reload the grid — unless the
   *  GUI holds unsaved edits, which win until they autosave. */
  private async reloadFromDisk(): Promise<void> {
    if (this.pending || this.busy || this.saveTimer || this.dirty) return;
    try {
      this.model = parseCsv(await new ServerFileLink(this.path).read());
    } catch (err) {
      this.deps.status(`csv: ${String(err)}`);
      return;
    }
    void this.csvWatcher?.syncBaseline();
    this.selRow = this.selCol = -1;
    this.renderGrid();
    this.deps.status('csv: reloaded (edited outside Ink)');
  }

  private startWatcher(): void {
    this.csvWatcher?.stop();
    this.csvWatcher = new FileWatcher(new ServerFileLink(this.path), () => void this.reloadFromDisk(), () => {});
    this.csvWatcher.start();
  }

  // --------------------------------------------------------------------- grid

  private renderGrid(): void {
    const m = this.model;
    this.gridEl.replaceChildren();
    if (!m) return;
    const cols = `34px repeat(${m.headers.length}, minmax(72px, 1fr))`;
    const head = document.createElement('div');
    head.className = 'csv-row csv-head';
    head.style.gridTemplateColumns = cols;
    const corner = document.createElement('span');
    corner.className = 'csv-ridx';
    corner.textContent = '#';
    head.append(corner);
    m.headers.forEach((h, ci) => {
      const inp = document.createElement('input');
      inp.className = 'csv-cell csv-h';
      inp.value = h;
      if (ci === this.selCol) inp.classList.add('sel');
      inp.addEventListener('focus', () => this.selectCol(ci));
      inp.addEventListener('change', () => {
        m.headers[ci] = inp.value.trim() || (m.headers[ci] ?? '');
        this.markEdited();
        this.renderGrid();
      });
      head.append(inp);
    });
    this.gridEl.append(head);

    const shown = Math.min(m.rows.length, RENDER_CAP);
    for (let ri = 0; ri < shown; ri++) {
      const row = m.rows[ri];
      const d = document.createElement('div');
      d.className = 'csv-row';
      d.style.gridTemplateColumns = cols;
      const idx = document.createElement('span');
      idx.className = 'csv-ridx';
      idx.textContent = String(ri + 1);
      idx.title = 'click to select this row for −row';
      if (ri === this.selRow) idx.classList.add('sel');
      idx.addEventListener('click', () => this.selectRow(ri));
      d.append(idx);
      for (let ci = 0; ci < m.headers.length; ci++) {
        const inp = document.createElement('input');
        inp.className = 'csv-cell';
        inp.value = row[ci] ?? '';
        if (ci === this.selCol) inp.classList.add('sel');
        inp.addEventListener('change', () => {
          row[ci] = inp.value;
          this.markEdited();
        });
        d.append(inp);
      }
      this.gridEl.append(d);
    }
    if (m.rows.length > shown) {
      const hint = document.createElement('div');
      hint.className = 'gel-hint';
      hint.textContent = `showing the first ${RENDER_CAP} of ${m.rows.length} rows — the rest still save; edit them in the text tab`;
      this.gridEl.append(hint);
    }
  }

  private selectRow(ri: number): void {
    this.selRow = this.selRow === ri ? -1 : ri;
    this.renderGrid();
  }

  private selectCol(ci: number): void {
    this.selCol = ci;
    this.gridEl.querySelectorAll('.csv-cell.sel, .csv-h.sel').forEach((el) => el.classList.remove('sel'));
    this.gridEl.querySelectorAll('.csv-head input')[ci]?.classList.add('sel');
  }

  private addRow(): void {
    if (!this.model) return;
    this.model.rows.push(this.model.headers.map(() => ''));
    this.markEdited();
    this.renderGrid();
    this.gridEl.scrollTop = this.gridEl.scrollHeight;
  }

  private addCol(): void {
    if (!this.model) return;
    const m = this.model;
    let name = `col${m.headers.length + 1}`;
    while (m.headers.includes(name)) name = `${name}_`;
    m.headers.push(name);
    for (const r of m.rows) r.push('');
    this.markEdited();
    this.renderGrid();
  }

  private delRow(): void {
    if (!this.model || this.selRow < 0) {
      this.deps.status('csv: click a row number first, then −row');
      return;
    }
    this.model.rows.splice(this.selRow, 1);
    this.selRow = -1;
    this.markEdited();
    this.renderGrid();
  }

  private delCol(): void {
    if (!this.model || this.selCol < 0) {
      this.deps.status('csv: click a column header first, then −col');
      return;
    }
    this.model.headers.splice(this.selCol, 1);
    for (const r of this.model.rows) r.splice(this.selCol, 1);
    this.selCol = -1;
    this.markEdited();
    this.renderGrid();
  }
}
