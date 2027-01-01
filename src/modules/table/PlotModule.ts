/**
 * Plot interface (M7 — the plot station). No data editing here: pick the
 * chart type and columns over a csv, scripts/plot.py draws, the figure
 * shows. The truth is <stem>.plot.json (this GUI writes it through the
 * server; vim/AI can too) + the csv it plots. ✎ hands <stem>.plot.svg to
 * the figure editor for the last mile. Opening a .plot.json anywhere in
 * Ink lands here.
 */

import { apiUrl, FileWatcher, ServerFileLink } from '../../core/doc/FileLink';
import { makeSplitter } from '../../ui/splitter';
import type { CsvModel, PlotSpec } from './csv';
import { guessSpec, mergeSpec, parseCsv, toInches } from './csv';

/** One-click canvas sizes (inches; Nature widths). Fonts never scale —
 *  plot.py scales the strokes, so a panel and a full-width figure match. */
const SIZES: [string, number, number][] = [
  ['panel', 3.3, 2.6],
  ['column', 3.5, 2.8],
  ['1.5col', 5.0, 3.2],
  ['full', 7.2, 3.6],
];

export interface PlotDeps {
  host: HTMLElement;
  status: (text: string) => void;
  onActiveChanged: (active: boolean) => void;
  /** open a file by path (App.openByPath) — ✎ → figure editor, ⤺ → grid */
  onOpen: (path: string) => void;
}

export class PlotModule {
  active = false;
  readonly root = document.createElement('div');
  /** the spec file on screen (the session records it as the active file) */
  path = '';
  /** the csv/tsv found beside the spec (App's station tab names the data) */
  dataPath = '';
  private model: CsvModel | null = null;
  private spec: PlotSpec | null = null;
  private specDirty = false; // toolbar edits not yet written
  private pending = false; // changed again while a render was in flight
  private busy = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dataWatcher: FileWatcher | null = null;
  private specWatcher: FileWatcher | null = null;

  private img = document.createElement('img');
  private nameEl = document.createElement('b');
  private statusEl = document.createElement('span');
  private typeSel = document.createElement('select');
  private xSel = document.createElement('select');
  private ySel = document.createElement('select');
  private gSel = document.createElement('select');
  private eSel = document.createElement('select');
  private sizeSel = document.createElement('select');
  private wEl = document.createElement('input');
  private hEl = document.createElement('input');
  private unitSel = document.createElement('select');
  // left panel: ticks & spacing, then the live plot.json (the escape hatch)
  private panelEl = document.createElement('div');
  private codeEl = document.createElement('textarea');
  private xValsEl = document.createElement('input');
  private xLblsEl = document.createElement('input');
  private xNEl = document.createElement('input');
  private xAngEl = document.createElement('input');
  private yValsEl = document.createElement('input');
  private yNEl = document.createElement('input');
  private yAngEl = document.createElement('input');
  private yMinEl = document.createElement('input');
  private yMaxEl = document.createElement('input');
  private tickFsEl = document.createElement('input');
  private gGapEl = document.createElement('input');
  private bGapEl = document.createElement('input');
  private ptEl = document.createElement('input');
  private barRows: HTMLElement[] = [];
  private ptRows: HTMLElement[] = [];
  private panelBtn = document.createElement('button');
  private panelOff = localStorage.getItem('ink.plot.panel.off') === '1';
  private splitEl!: HTMLElement;

  constructor(private deps: PlotDeps) {
    this.root.className = 'plot-view';
    this.root.style.display = 'none';

    const bar = document.createElement('div');
    bar.className = 'gel-bar plot-bar';
    this.nameEl.className = 'gel-name plot-csv-name';
    this.nameEl.addEventListener('click', () => {
      if (this.dataPath) this.deps.onOpen(this.dataPath); // back to the grid
    });
    const btn = (text: string, title: string, fn: () => void, primary = false) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.title = title;
      if (primary) b.className = 'gel-primary';
      b.addEventListener('click', fn);
      return b;
    };
    const sel = (el: HTMLSelectElement, title: string, opts: string[]) => {
      el.title = title;
      el.className = 'csv-sel';
      for (const o of opts) {
        const op = document.createElement('option');
        op.value = o;
        op.textContent = o;
        el.append(op);
      }
      el.addEventListener('change', () => this.markSpecEdited());
      return el;
    };
    sel(this.typeSel, 'chart type', ['bar', 'scatter', 'line']);
    sel(this.xSel, 'x column', []);
    sel(this.ySel, 'y column', []);
    sel(this.gSel, 'group column (legend)', []);
    sel(this.eSel, 'error bars', ['sem', 'sd', 'ci95', 'none']);
    sel(this.sizeSel, 'canvas size (fonts stay 7 pt; strokes scale)', [...SIZES.map(([n]) => n), 'custom']);
    // exact size: number boxes + unit (the spec stores inches; the json may
    // also carry "8.9cm" — plot.py converts either way)
    for (const el of [this.wEl, this.hEl]) {
      el.type = 'text';
      el.className = 'plot-num';
      el.addEventListener('change', () => this.sizeTyped());
    }
    this.wEl.title = 'width';
    this.hEl.title = 'height';
    for (const u of ['in', 'cm', 'mm']) {
      const op = document.createElement('option');
      op.value = u;
      op.textContent = u;
      this.unitSel.append(op);
    }
    this.unitSel.className = 'csv-sel';
    this.unitSel.title = 'size units (stored as inches in plot.json)';
    this.unitSel.value = localStorage.getItem('ink.plot.units') === 'cm' || localStorage.getItem('ink.plot.units') === 'mm'
      ? localStorage.getItem('ink.plot.units')!
      : 'in';
    this.unitSel.addEventListener('change', () => {
      localStorage.setItem('ink.plot.units', this.unitSel.value);
      this.showSizeInputs();
    });
    // two deliberate rows: file + actions on top, the plot definition below
    const bar2 = document.createElement('div');
    bar2.className = 'gel-bar plot-bar plot-def-row';
    bar.append(
      this.nameEl,
      btn('⤺ data', 'back to the grid editor for this csv', () => this.deps.onOpen(this.dataPath)),
      this.panelBtn,
      btn('Render', 'redraw the plot from the csv + spec', () => void this.render({}), true),
      btn('✎ SVG', 'open <stem>.plot.svg in the figure editor (text stays editable there)', () =>
        this.deps.onOpen(`${this.path.replace(/\.plot\.json$/i, '')}.plot.svg`),
      ),
      this.statusEl,
    );
    bar2.append(this.typeSel, this.xSel, this.ySel, this.gSel, this.eSel, this.sizeSel, this.wEl, this.hEl, this.unitSel);
    this.statusEl.className = 'gel-status';

    // ---- left panel: tick/spacing controls (type-aware) + live plot.json
    const panel = this.panelEl;
    panel.className = 'plot-panel';
    const pin = (el: HTMLInputElement, on: () => void, title: string) => {
      el.type = 'text';
      el.className = 'pp-in';
      el.title = title;
      el.addEventListener('change', () => {
        if (!this.spec) return;
        on();
        this.applyTouch();
      });
      return el;
    };
    const num = (el: HTMLInputElement, set: (v: number | null) => void, title: string) =>
      pin(el, () => {
        const t = el.value.trim();
        set(t === '' ? null : Number(t));
      }, title);
    const lst = (el: HTMLInputElement, set: (v: (number | string)[] | null) => void, title: string) =>
      pin(el, () => set(PlotModule.parseList(el.value)), title);
    const prow = (label: string, el: HTMLElement, rows?: HTMLElement[]) => {
      const row = document.createElement('label');
      row.className = 'pp-row';
      const t = document.createElement('span');
      t.textContent = label;
      row.append(t, el);
      if (rows) rows.push(row);
      return row;
    };
    const psec = (title: string, rows?: HTMLElement[]) => {
      const h = document.createElement('h4');
      h.textContent = title;
      if (rows) rows.push(h);
      return h;
    };
    panel.append(
      psec('x ticks'),
      prow('values', lst(this.xValsEl, (v) => { this.spec!.xtick_vals = v; }, 'explicit tick positions, comma separated; empty = auto')),
      prow('labels', lst(this.xLblsEl, (v) => { this.spec!.xtick_lbls = v; }, 'tick labels (bar: category labels only); empty = auto')),
      prow('max #', num(this.xNEl, (v) => { this.spec!.xtick_n = v; }, 'maximum tick count (numeric axes); empty = auto')),
      prow('angle', num(this.xAngEl, (v) => { this.spec!.xangle = v ?? 0; }, 'label rotation in degrees')),
      psec('y ticks'),
      prow('values', lst(this.yValsEl, (v) => { this.spec!.ytick_vals = v; }, 'explicit tick positions, comma separated; empty = auto')),
      prow('max #', num(this.yNEl, (v) => { this.spec!.ytick_n = v; }, 'maximum tick count; empty = auto')),
      prow('angle', num(this.yAngEl, (v) => { this.spec!.yangle = v ?? 0; }, 'label rotation in degrees')),
      prow('min', num(this.yMinEl, () => this.syncYlim(), 'y minimum; empty = auto')),
      prow('max', num(this.yMaxEl, () => this.syncYlim(), 'y maximum; empty = auto')),
      psec('text'),
      prow('tick pt', num(this.tickFsEl, (v) => { this.spec!.tick_fs = v; }, 'tick label size in pt; empty = 7')),
      psec('bars', this.barRows),
      prow('group gap', num(this.gGapEl, (v) => { this.spec!.group_gap = v ?? 0.2; }, 'fraction of each category slot left empty between groups'), this.barRows),
      prow('bar gap', num(this.bGapEl, (v) => { this.spec!.bar_gap = v ?? 0.08; }, 'empty space between bars inside a group'), this.barRows),
      psec('points', this.ptRows),
      prow('size', num(this.ptEl, (v) => { this.spec!.point_size = v ?? 14; }, 'scatter dot size'), this.ptRows),
    );
    this.codeEl.className = 'plot-code';
    this.codeEl.spellcheck = false;
    this.codeEl.title = 'the live spec — edit and Apply (everything without a widget lives here)';
    const apply = document.createElement('button');
    apply.textContent = 'Apply';
    apply.title = 'parse this json into the spec and redraw';
    apply.addEventListener('click', () => {
      try {
        this.spec = mergeSpec(JSON.parse(this.codeEl.value));
      } catch (err) {
        this.deps.status(`plot: json not applied — ${String(err)}`);
        return;
      }
      this.fillSelects();
      this.applyTouch();
    });
    const revert = document.createElement('button');
    revert.textContent = '↺ from spec';
    revert.title = 'put the current spec back into the box';
    revert.addEventListener('click', () => this.renderCode());
    const cbtns = document.createElement('div');
    cbtns.className = 'plot-codebtns';
    cbtns.append(apply, revert);
    panel.append(psec('plot.json'), this.codeEl, cbtns);

    const stage = document.createElement('div');
    stage.className = 'plot-stage';
    this.img.className = 'plot-img';
    this.img.addEventListener('dragstart', (e) => e.preventDefault());
    stage.append(this.img);
    // same splitter as the gel numbers panel: drag right widens the panel,
    // the width survives reloads
    const split = (this.splitEl = document.createElement('div'));
    makeSplitter({ handle: split, target: panel, prop: 'width', min: 170, storageKey: 'ink.plot.panel.w' });
    this.panelBtn.textContent = '▤';
    this.panelBtn.addEventListener('click', () => {
      this.panelOff = !this.panelOff;
      localStorage.setItem('ink.plot.panel.off', this.panelOff ? '1' : '0');
      this.applyPanelOff();
    });
    const main = document.createElement('div');
    main.className = 'plot-main';
    main.append(panel, split, stage);
    this.root.append(bar, bar2, main);
    deps.host.append(this.root);
    // after the assembly: applyPanelOff touches splitEl/panelEl (the gel
    // boot-killer lesson — never call it before its fields exist)
    this.applyPanelOff();
  }

  /** ▤: the figure gets the whole width; the choice survives reloads */
  private applyPanelOff(): void {
    this.panelEl.style.display = this.panelOff ? 'none' : '';
    this.splitEl.style.display = this.panelOff ? 'none' : '';
    this.panelBtn.title = this.panelOff ? 'show the ticks panel' : 'hide the ticks panel';
  }

  /** "1, 2, 5" -> [1,2,5]; "a,b" -> ['a','b']; "" -> null */
  private static parseList(txt: string): (number | string)[] | null {
    const parts = txt.split(',').map((s) => s.trim()).filter((s) => s !== '');
    if (!parts.length) return null;
    return parts.every((p) => Number.isFinite(Number(p))) ? parts.map(Number) : parts;
  }

  private syncYlim(): void {
    if (!this.spec) return;
    const lo = this.yMinEl.value.trim();
    const hi = this.yMaxEl.value.trim();
    this.spec.ylim = lo === '' && hi === '' ? null : [lo === '' ? null : Number(lo), hi === '' ? null : Number(hi)];
  }

  /** any panel change: dirty + autosave + keep the code box in step */
  private applyTouch(): void {
    this.specDirty = true;
    this.pending = true;
    this.renderCode();
    this.queueAutosave();
  }

  private renderCode(): void {
    this.codeEl.value = JSON.stringify(this.spec ?? {}, null, 2) + '\n';
  }

  private applyTypeVis(): void {
    const kind = this.spec?.plot;
    for (const r of this.barRows) r.style.display = kind === 'bar' ? '' : 'none';
    for (const r of this.ptRows) r.style.display = kind === 'scatter' ? '' : 'none';
  }

  // ---------------------------------------------------------------- lifecycle

  /** `path` is the <stem>.plot.json; the csv is found beside it. A missing
   *  spec file is fine — the guess (plot.py's own algorithm) is shown and
   *  only written when a control changes. */
  async enter(path: string): Promise<void> {
    this.path = path;
    this.active = true;
    this.specDirty = false;
    this.root.style.display = 'flex';
    this.deps.onActiveChanged(true);
    const stem = path.replace(/\.plot\.json$/i, '');
    this.dataPath = '';
    for (const ext of ['.csv', '.tsv', '.tab']) {
      const p = stem + ext;
      if (await new ServerFileLink(p).stat()) {
        this.dataPath = p;
        break;
      }
    }
    // the strip names the DATA (that's the file you came from and return
    // to); the spec file it edits rides in the tooltip
    const specName = stem.slice(stem.lastIndexOf('/') + 1);
    if (this.dataPath) {
      this.nameEl.textContent = this.dataPath.slice(this.dataPath.lastIndexOf('/') + 1);
      this.nameEl.title = `${this.dataPath}\nclick to edit the data · spec: ${specName}`;
    } else {
      this.nameEl.textContent = specName;
      this.nameEl.title = path;
    }
    if (!this.dataPath) {
      this.deps.status(`plot: no ${stem}.csv|.tsv|.tab beside this spec — the data is the other half`);
      return;
    }
    this.deps.status('plot: loading…');
    try {
      this.model = parseCsv(await new ServerFileLink(this.dataPath).read());
    } catch (err) {
      this.deps.status(`plot: ${String(err)}`);
      return;
    }
    try {
      this.spec = mergeSpec(JSON.parse(await new ServerFileLink(path).read()));
    } catch {
      this.spec = this.model ? guessSpec(this.model) : { ...mergeSpec(null) };
      this.deps.status('plot: no plot.json yet — guessed columns; a control change saves it');
    }
    this.fillSelects();
    this.startWatchers();
    void this.render({});
  }

  /** Flushes a pending spec save; await it when the next step reads
   *  plot.json (same reason as CsvModule.exit). */
  async exit(): Promise<void> {
    if (!this.active) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.save();
    }
    this.dataWatcher?.stop();
    this.specWatcher?.stop();
    this.active = false;
    this.root.style.display = 'none';
    this.deps.onActiveChanged(false);
  }

  // ------------------------------------------------------------------- server

  private async postPlot(body: object): Promise<{ ok: boolean; png?: string; pdf?: string; svgKept?: boolean; error?: string }> {
    try {
      const res = await fetch(`${apiUrl('plot')}?path=${encodeURIComponent(this.dataPath)}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) return { ok: false, error: String(j?.error ?? `HTTP ${res.status}`) };
      return { ok: true, png: String(j.result.png ?? ''), pdf: String(j.result.pdf ?? ''), svgKept: Boolean(j.result.svg_kept) };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  private showPng(): void {
    const stem = this.path.replace(/\.plot\.json$/i, '');
    this.img.src = `${apiUrl('file')}?path=${encodeURIComponent(`${stem}.plot.png`)}&v=${Date.now()}`;
  }

  /** Draw without touching the spec (first open, Render, outside edits). */
  private async render(body: object): Promise<void> {
    if (!this.dataPath) return;
    this.deps.status('plot: rendering…');
    const r = await this.postPlot(body);
    if (!r.ok) {
      this.deps.status(`plot: ${r.error}`);
      return;
    }
    this.showPng();
    const made = r.pdf ? `${r.pdf.split('/').pop()} (${r.svgKept ? 'hand-edited svg kept' : '+ svg'}) — ` : '';
    this.deps.status(`plot: ${made}${this.spec?.plot ?? 'plot'} ${this.spec?.x ?? '?'}→${this.spec?.y ?? '?'}`);
  }

  /** Autosave target for control changes: the server writes plot.json and
   *  renders in one call. Concurrent calls re-arm instead of racing. */
  private async save(): Promise<void> {
    if (!this.spec) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.busy) {
      this.queueAutosave(300);
      return;
    }
    this.busy = true;
    const wasDirty = this.specDirty;
    const r = await this.postPlot(wasDirty ? { spec: this.spec } : {});
    this.busy = false;
    if (wasDirty) {
      this.specDirty = false;
      void this.specWatcher?.syncBaseline(); // the route wrote it, not "outside"
    }
    if (!r.ok) {
      this.deps.status(`plot: ${r.error}`);
      return;
    }
    this.showPng();
    this.deps.status(
      `plot: saved ${this.path.split('/').pop()} — figure redrawn` +
        (r.svgKept ? ' (hand-edited plot.svg kept — delete it to re-draw)' : ''),
    );
    if (this.pending || this.specDirty) {
      this.pending = false;
      this.queueAutosave(200); // changed while the render was in flight
    }
  }

  private queueAutosave(ms = 900): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, ms);
  }

  private markSpecEdited(): void {
    if (!this.spec) return;
    this.spec.plot = this.typeSel.value;
    this.spec.x = this.xSel.value || null;
    this.spec.y = this.ySel.value || null;
    this.spec.group = this.gSel.value || null;
    this.spec.error = this.eSel.value;
    const size = SIZES.find(([n]) => n === this.sizeSel.value);
    if (size) {
      this.spec.width = size[1];
      this.spec.height = size[2];
      this.showSizeInputs();
    }
    this.applyTypeVis(); // bar gaps / scatter dots follow the type
    this.renderCode();
    this.specDirty = true;
    this.pending = true;
    this.queueAutosave();
  }

  /** Outside edit of the csv: the columns may have changed — re-read them
   *  and redraw (the spec is untouched). */
  private async reloadData(): Promise<void> {
    if (this.busy || this.saveTimer) return;
    try {
      this.model = parseCsv(await new ServerFileLink(this.dataPath).read());
    } catch (err) {
      this.deps.status(`plot: ${String(err)}`);
      return;
    }
    void this.dataWatcher?.syncBaseline();
    this.fillSelects();
    if (!this.specDirty) void this.render({});
    this.deps.status('plot: data changed outside Ink — redrawn');
  }

  /** Outside edit of plot.json (vim, AI): adopt it into the controls. */
  private async reloadSpec(): Promise<void> {
    if (this.specDirty || this.saveTimer) return;
    try {
      this.spec = mergeSpec(JSON.parse(await new ServerFileLink(this.path).read()));
    } catch {
      return;
    }
    void this.specWatcher?.syncBaseline();
    this.fillSelects();
    void this.render({});
    this.deps.status('plot: reloaded plot.json (edited outside Ink)');
  }

  private startWatchers(): void {
    this.dataWatcher?.stop();
    this.specWatcher?.stop();
    this.dataWatcher = new FileWatcher(new ServerFileLink(this.dataPath), () => void this.reloadData(), () => {});
    this.specWatcher = new FileWatcher(new ServerFileLink(this.path), () => void this.reloadSpec(), () => {});
    this.dataWatcher.start();
    this.specWatcher.start();
  }

  // ----------------------------------------------------------------- controls

  private fillSelects(): void {
    const cols = this.model?.headers ?? [];
    for (const [el, val] of [
      [this.xSel, this.spec?.x ?? ''],
      [this.ySel, this.spec?.y ?? ''],
    ] as [HTMLSelectElement, string | null][]) {
      el.replaceChildren();
      for (const c of cols) {
        const op = document.createElement('option');
        op.value = c;
        op.textContent = c;
        el.append(op);
      }
      el.value = val ?? '';
    }
    this.gSel.replaceChildren();
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '— no group —';
    this.gSel.append(none);
    for (const c of cols) {
      const op = document.createElement('option');
      op.value = c;
      op.textContent = c;
      this.gSel.append(op);
    }
    this.gSel.value = this.spec?.group ?? '';
    if (this.spec) {
      this.typeSel.value = this.spec.plot;
      this.eSel.value = this.spec.error;
      this.sizeSel.value = this.sizePreset() ?? 'custom';
      this.showSizeInputs();
    }
    this.syncPanel();
  }

  /** push the spec into the left panel + code box (enter/reload/Apply) */
  private syncPanel(): void {
    const s = this.spec;
    const v = (el: HTMLInputElement, x: unknown) => {
      el.value = x === null || x === undefined ? '' : Array.isArray(x) ? x.join(', ') : String(x);
    };
    v(this.xValsEl, s?.xtick_vals);
    v(this.xLblsEl, s?.xtick_lbls);
    v(this.xNEl, s?.xtick_n);
    v(this.xAngEl, s?.xangle);
    v(this.yValsEl, s?.ytick_vals);
    v(this.yNEl, s?.ytick_n);
    v(this.yAngEl, s?.yangle);
    v(this.yMinEl, s?.ylim?.[0]);
    v(this.yMaxEl, s?.ylim?.[1]);
    v(this.tickFsEl, s?.tick_fs);
    v(this.gGapEl, s?.group_gap);
    v(this.bGapEl, s?.bar_gap);
    v(this.ptEl, s?.point_size);
    this.applyTypeVis();
    this.renderCode();
  }

  /** the preset name if the spec's size matches one, else undefined */
  private sizePreset(): string | undefined {
    if (!this.spec) return undefined;
    const w = toInches(this.spec.width, 0);
    const h = toInches(this.spec.height, 0);
    return SIZES.find(([, sw, sh]) => Math.abs(w - sw) < 0.01 && Math.abs(h - sh) < 0.01)?.[0];
  }

  /** W/H typed in the current unit -> inches in the spec (plot.json stays
   *  unit-free; "8.9cm" written by hand works too, plot.py reads both). */
  private sizeTyped(): void {
    if (!this.spec) return;
    const u = this.unitSel.value;
    const conv = (txt: string, cur: number): number => {
      const n = parseFloat(txt);
      if (!Number.isFinite(n) || n <= 0) return cur;
      return u === 'mm' ? n / 25.4 : u === 'cm' ? n / 2.54 : n;
    };
    this.spec.width = Math.round(conv(this.wEl.value, toInches(this.spec.width, 4)) * 1000) / 1000;
    this.spec.height = Math.round(conv(this.hEl.value, toInches(this.spec.height, 3.2)) * 1000) / 1000;
    this.sizeSel.value = this.sizePreset() ?? 'custom';
    this.showSizeInputs(); // snap the boxes to the stored value (and rounding)
    this.specDirty = true;
    this.pending = true;
    this.queueAutosave();
  }

  private showSizeInputs(): void {
    const u = this.unitSel.value;
    const f = (inch: number): string => String(Math.round((u === 'mm' ? inch * 25.4 : u === 'cm' ? inch * 2.54 : inch) * 100) / 100);
    this.wEl.value = f(toInches(this.spec?.width, 4));
    this.hEl.value = f(toInches(this.spec?.height, 3.2));
  }
}
