/**
 * Gel quantification view (G2). Open a blot image, confirm/adjust the lane
 * boundaries and band windows by dragging, rerun scripts/quantify.py, read
 * the volumes. The truth lives in <stem>.regions.json next to the image —
 * this GUI edits that file through the server and nothing else: the GUI
 * confirms, the text remembers.
 */

import { apiUrl, FileWatcher, ServerFileLink } from '../../core/doc/FileLink';
import { makeSplitter } from '../../ui/splitter';

type Num2 = [number, number];
interface Band {
  y: Num2;
}
interface Lane {
  name: string;
  x: Num2;
  bands: Band[];
}
interface Regions {
  source?: string;
  crop: number[];
  params: { baseline_win?: number; threshold?: number; exclude?: number[][] };
  lanes: Lane[];
}
interface GelRow {
  lane: string;
  band: number;
  y_center_px: number;
  height_px: number;
  volume: number;
  peak: number;
  frac_of_max: number;
}

export interface GelDeps {
  host: HTMLElement;
  status: (text: string) => void;
  onActiveChanged: (active: boolean) => void;
}

type Drag =
  | { kind: 'edge'; ei: number; start: number; orig: number[] }
  | { kind: 'band'; li: number; bi: number; start: number; orig: Num2 }
  | { kind: 'top' | 'bot'; li: number; bi: number; start: number; orig: Num2 }
  | { kind: 'exclude'; ei: number; start: number; orig: Num2 };

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_LANE = 8;
const MIN_BAND = 4;

const svgEl = <T extends SVGElement>(tag: string): T => document.createElementNS(SVG_NS, tag) as T;

export class GelModule {
  active = false;
  readonly root = document.createElement('div');
  /** the blot on screen (the session records it as the active file) */
  path = '';
  private regions: Regions | null = null;
  private rows: GelRow[] = [];
  private dirty = false;
  private imgReady = false;
  private drag: Drag | null = null;
  // G3: GUI edits autosave (debounced); the regions file + image are watched
  // so outside edits (vim, a hand-run quantify.py) come back live
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private pending = false;
  private regionsWatcher: FileWatcher | null = null;
  private imageWatcher: FileWatcher | null = null;

  private zoom = 1;
  private canvasEl!: HTMLElement;
  private wrapEl!: HTMLElement;
  private scaleEl!: HTMLElement;
  private splitEl!: HTMLElement;
  private tableOff = localStorage.getItem('ink.gel.table.off') === '1';
  private img = document.createElement('img');
  private svg = svgEl<SVGSVGElement>('svg');
  private nameEl = document.createElement('b');
  private lanesEl = document.createElement('input');
  private labelsEl = document.createElement('input');
  private statusEl = document.createElement('span');
  private table = document.createElement('div');

  constructor(private deps: GelDeps) {
    this.root.className = 'gel-view';
    this.root.style.display = 'none';

    const bar = document.createElement('div');
    bar.className = 'gel-bar';
    this.nameEl.className = 'gel-name';
    this.lanesEl.type = 'number';
    this.lanesEl.min = '1';
    this.lanesEl.max = '12';
    this.lanesEl.value = '4';
    this.lanesEl.title = 'lanes for Detect';
    this.labelsEl.type = 'text';
    this.labelsEl.placeholder = 'lane labels, A,B,C,D';
    this.labelsEl.className = 'gel-labels';
    const detect = document.createElement('button');
    detect.textContent = 'Detect';
    detect.title = 're-run automatic detection (discards unsaved drags)';
    detect.addEventListener('click', () => void this.detect());
    const rerun = document.createElement('button');
    rerun.textContent = 'Save & rerun';
    rerun.className = 'gel-primary';
    rerun.title = 'write regions.json and re-measure';
    rerun.addEventListener('click', () => void this.rerun());
    const zoomBtn = (text: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    const panelBtn = document.createElement('button');
    panelBtn.textContent = '▤';
    panelBtn.addEventListener('click', () => {
      this.tableOff = !this.tableOff;
      localStorage.setItem('ink.gel.table.off', this.tableOff ? '1' : '0');
      this.applyTableOff(panelBtn);
    });
    this.statusEl.className = 'gel-status';
    bar.append(
      this.nameEl, this.lanesEl, this.labelsEl, detect, rerun,
      zoomBtn('＋', 'zoom in (Ctrl+wheel over the image)', () => this.zoomAt(1.25)),
      zoomBtn('−', 'zoom out (Ctrl+wheel over the image)', () => this.zoomAt(0.8)),
      zoomBtn('⤢', 'fit the image to the window', () => this.fitZoom()),
      panelBtn,
      this.statusEl,
    );

    const canvas = (this.canvasEl = document.createElement('div'));
    canvas.className = 'gel-canvas';
    const wrap = (this.wrapEl = document.createElement('div'));
    wrap.className = 'gel-wrap';
    // the scaled layer: transform keeps the SVG overlay glued to the pixels,
    // and the drag math reads the on-screen scale, so it stays exact at any zoom
    const scale = (this.scaleEl = document.createElement('div'));
    scale.className = 'gel-scale';
    canvas.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return; // plain wheel scrolls the image
      e.preventDefault();
      this.zoomAt(Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
    }, { passive: false });
    this.img.className = 'gel-img';
    this.img.addEventListener('load', () => {
      this.imgReady = true;
      this.fitZoom();
      this.render();
    });
    this.img.addEventListener('dragstart', (e) => e.preventDefault()); // no ghost-drag
    this.img.addEventListener('error', () =>
      this.deps.status('gel: the browser cannot display this format — convert to .png (e.g. tif → png)'),
    );
    this.svg.classList.add('gel-svg');
    this.wireDrag();
    scale.append(this.img, this.svg);
    wrap.append(scale);
    canvas.append(wrap);

    this.table.className = 'gel-table';
    // same splitter as the figure's side panels: drag left widens the numbers
    // (invert), width survives reloads
    const split = (this.splitEl = document.createElement('div'));
    makeSplitter({
      handle: split,
      target: this.table,
      prop: 'width',
      min: 150,
      storageKey: 'ink.gel.table.w',
      invert: true,
    });
    const main = document.createElement('div');
    main.className = 'gel-main';
    main.append(canvas, split, this.table);

    this.root.append(bar, main);
    deps.host.append(this.root);
    // after the assembly: applyTableOff touches splitEl/table, which the
    // constructor fills in above (calling it early killed the whole app boot)
    this.applyTableOff(panelBtn);
  }

  // ---------------------------------------------------------------- lifecycle

  async enter(path: string): Promise<void> {
    this.path = path;
    this.active = true;
    this.dirty = false;
    this.imgReady = false;
    this.root.style.display = 'flex';
    this.deps.onActiveChanged(true);
    this.nameEl.textContent = path.slice(path.lastIndexOf('/') + 1);
    this.table.replaceChildren();
    this.img.src = `${apiUrl('file')}?path=${encodeURIComponent(path)}&v=${Date.now()}`;
    this.deps.status('gel: measuring…');
    let r = await this.post({}); // rerun the regions file if one exists
    if (!r.ok) r = await this.post({ detect: { lanes: Number(this.lanesEl.value) || 4 } });
    if (!r.ok) {
      this.deps.status(`gel: ${r.error}`);
      return;
    }
    this.startWatchers();
    this.apply(r.regions, r.rows, `${r.rows?.length ?? 0} bands — drag, edit the table, double-click to add; edits autosave`);
  }

  exit(): void {
    if (!this.active) return;
    // flush a pending autosave: leaving the view must not lose the last edit
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.rerun();
    }
    this.regionsWatcher?.stop();
    this.imageWatcher?.stop();
    this.active = false;
    this.root.style.display = 'none';
    this.deps.onActiveChanged(false);
  }

  // ------------------------------------------------------------------- server

  private async post(body: object): Promise<{ ok: boolean; regions?: Regions; rows?: GelRow[]; error?: string }> {
    try {
      const res = await fetch(`${apiUrl('gel')}?path=${encodeURIComponent(this.path)}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) return { ok: false, error: String(j?.error ?? j?.errors ?? `HTTP ${res.status}`) };
      return { ok: true, regions: j.result.regions as Regions, rows: j.result.rows as GelRow[] };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  /** Save & rerun — also the autosave target. Writes regions.json beside the
   *  image and re-measures; concurrent calls re-arm instead of racing. */
  private async rerun(): Promise<void> {
    if (!this.regions) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.busy) {
      this.queueAutosave(300);
      return;
    }
    this.busy = true;
    const sent = JSON.stringify(this.regions);
    const r = await this.post({ regions: this.regions });
    this.busy = false;
    if (!r.ok) {
      this.deps.status(`gel: ${r.error}`);
      return;
    }
    void this.regionsWatcher?.syncBaseline(); // our write is not an outside edit
    if (JSON.stringify(this.regions) !== sent) {
      this.queueAutosave(200); // edited while the measurement was in flight
      return;
    }
    this.dirty = false;
    this.pending = false;
    this.apply(r.regions, r.rows, '');
    this.deps.status(`gel: saved regions.json — measured ${r.rows?.length ?? 0} bands`);
  }

  private queueAutosave(ms = 900): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.rerun();
    }, ms);
  }

  /** Outside edit of regions.json (or the image): reread and re-measure —
   *  unless the GUI holds unsaved edits, which win until they autosave. */
  private async reloadFromDisk(): Promise<void> {
    if (this.pending || this.busy || this.saveTimer) return;
    const r = await this.post({});
    if (!r.ok) {
      this.deps.status(`gel: ${r.error}`);
      return;
    }
    void this.regionsWatcher?.syncBaseline();
    this.apply(r.regions, r.rows, 'reloaded regions.json (edited outside Ink)');
  }

  private startWatchers(): void {
    this.regionsWatcher?.stop();
    this.imageWatcher?.stop();
    const stem = this.path.replace(/\.[^.]+$/, '');
    this.regionsWatcher = new FileWatcher(
      new ServerFileLink(`${stem}.regions.json`),
      () => void this.reloadFromDisk(),
      () => {},
    );
    this.imageWatcher = new FileWatcher(
      new ServerFileLink(this.path),
      () => {
        this.img.src = `${apiUrl('file')}?path=${encodeURIComponent(this.path)}&v=${Date.now()}`;
        void this.reloadFromDisk();
      },
      () => {},
    );
    this.regionsWatcher.start();
    this.imageWatcher.start();
  }

  private async detect(): Promise<void> {
    if (this.dirty && !confirm('Re-run detection? Unsaved drags will be lost.')) return;
    const keep = this.regions;
    const body: Record<string, unknown> = {
      lanes: Number(this.lanesEl.value) || 4,
      labels: this.labelsEl.value.trim(),
    };
    if (keep?.crop?.length === 4) body.crop = keep.crop.join(',');
    if (keep?.params?.exclude?.length)
      body.exclude = keep.params.exclude.map((z) => z.join(',')).join(',');
    this.deps.status('gel: detecting…');
    const r = await this.post({ detect: body });
    if (!r.ok) {
      this.deps.status(`gel: ${r.error}`);
      return;
    }
    this.dirty = false;
    this.apply(r.regions, r.rows, `detected ${r.rows?.length ?? 0} bands — adjust, then Save & rerun`);
  }

  private apply(regions: Regions | undefined, rows: GelRow[] | undefined, hint: string): void {
    if (regions) this.regions = regions;
    if (rows) this.rows = rows;
    this.render();
    this.renderTable();
    if (hint) this.deps.status(`gel: ${hint}`);
  }

  // ----------------------------------------------------------------- overlay

  private get cropW(): number {
    return this.regions ? this.regions.crop[2] - this.regions.crop[0] : 0;
  }
  private get cropH(): number {
    return this.regions ? this.regions.crop[3] - this.regions.crop[1] : 0;
  }

  private render(): void {
    const r = this.regions;
    if (!r || !this.imgReady || !this.img.naturalWidth) return;
    const W = this.img.naturalWidth;
    const H = this.img.naturalHeight;
    this.svg.setAttribute('width', String(W));
    this.svg.setAttribute('height', String(H));
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.replaceChildren();

    const g = svgEl<SVGGElement>('g');
    g.setAttribute('transform', `translate(${r.crop[0]},${r.crop[1]})`);
    this.svg.append(g);

    // hatch pattern for exclude zones
    const defs = svgEl<SVGDefsElement>('defs');
    const pat = svgEl<SVGPatternElement>('pattern');
    pat.setAttribute('id', 'gel-hatch');
    pat.setAttribute('width', '6');
    pat.setAttribute('height', '6');
    pat.setAttribute('patternUnits', 'userSpaceOnUse');
    pat.setAttribute('patternTransform', 'rotate(45)');
    const hatch = svgEl<SVGLineElement>('line');
    hatch.setAttribute('x1', '0');
    hatch.setAttribute('y1', '0');
    hatch.setAttribute('x2', '0');
    hatch.setAttribute('y2', '6');
    hatch.setAttribute('stroke', '#9aa3ad');
    hatch.setAttribute('stroke-width', '2');
    pat.append(hatch);
    defs.append(pat);
    this.svg.prepend(defs);

    for (let zi = 0; zi < (r.params.exclude ?? []).length; zi++) {
      const zone = svgEl<SVGRectElement>('rect');
      zone.dataset.kind = 'exclude';
      zone.dataset.ei = String(zi);
      g.append(zone);
    }

    const n = r.lanes.length;
    for (let ei = 0; ei <= n; ei++) {
      const line = svgEl<SVGLineElement>('line');
      line.classList.add('gel-edge');
      const hit = svgEl<SVGRectElement>('rect');
      hit.dataset.kind = 'edge';
      hit.dataset.ei = String(ei);
      g.append(line, hit);
      if (ei < n) {
        const t = svgEl<SVGTextElement>('text');
        t.classList.add('gel-lane-name');
        t.textContent = r.lanes[ei].name;
        g.append(t);
      }
      for (let bi = 0; bi < (r.lanes[ei]?.bands.length ?? 0); bi++) {
        const rect = svgEl<SVGRectElement>('rect');
        rect.classList.add('gel-band');
        rect.dataset.kind = 'band';
        rect.dataset.li = String(ei);
        rect.dataset.bi = String(bi);
        const top = svgEl<SVGRectElement>('rect');
        top.classList.add('gel-band-handle');
        top.dataset.kind = 'top';
        top.dataset.li = String(ei);
        top.dataset.bi = String(bi);
        const bot = svgEl<SVGRectElement>('rect');
        bot.classList.add('gel-band-handle');
        bot.dataset.kind = 'bot';
        bot.dataset.li = String(ei);
        bot.dataset.bi = String(bi);
        // grouped so :hover on the band reveals its grips (see app.css) —
        // always-visible strips read as two stray boxes around the band
        const bg = svgEl<SVGGElement>('g');
        bg.classList.add('gel-band-g');
        bg.append(rect, top, bot);
        g.append(bg);
      }
    }
    this.sync();
  }

  /** Position every overlay element from the regions object (single source). */
  private sync(): void {
    const r = this.regions;
    if (!r) return;
    const g = this.svg.querySelector('g');
    if (!g) return;
    const H = this.cropH;
    const n = r.lanes.length;
    const edgesX = (ei: number) => (ei < n ? r.lanes[ei].x[0] : r.lanes[n - 1].x[1]);
    for (const e of Array.from(g.querySelectorAll<SVGGraphicsElement>('[data-kind]'))) {
      const kind = e.dataset.kind;
      if (kind === 'exclude') {
        const z = r.params.exclude?.[Number(e.dataset.ei)];
        if (z) {
          e.setAttribute('x', '0');
          e.setAttribute('y', String(z[0]));
          e.setAttribute('width', String(this.cropW));
          e.setAttribute('height', String(Math.max(0, z[1] - z[0])));
          e.setAttribute('fill', 'url(#gel-hatch)');
          e.setAttribute('opacity', '0.45');
          e.style.cursor = 'ns-resize';
        }
        continue;
      }
      if (kind === 'edge') {
        const ei = Number(e.dataset.ei);
        const x = edgesX(ei);
        e.setAttribute('x', String(x - 5));
        e.setAttribute('y', '0');
        e.setAttribute('width', '10');
        e.setAttribute('height', String(H));
        e.setAttribute('fill', 'transparent');
        e.style.cursor = 'col-resize';
        const line = e.previousElementSibling as SVGGElement; // the visible line precedes its hit rect
        if (line?.tagName === 'line') {
          line.setAttribute('x1', String(x));
          line.setAttribute('y1', '0');
          line.setAttribute('x2', String(x));
          line.setAttribute('y2', String(H));
        }
        continue;
      }
      if (kind === 'band' || kind === 'top' || kind === 'bot') {
        const lane = r.lanes[Number(e.dataset.li)];
        const band = lane?.bands[Number(e.dataset.bi)];
        if (!band) continue;
        const [y0, y1] = band.y;
        if (kind === 'band') {
          e.setAttribute('x', String(lane.x[0] + 3));
          e.setAttribute('y', String(y0));
          e.setAttribute('width', String(Math.max(0, lane.x[1] - lane.x[0] - 6)));
          e.setAttribute('height', String(Math.max(0, y1 - y0)));
          e.style.cursor = 'move';
        } else {
          e.setAttribute('x', String(lane.x[0] + 3));
          e.setAttribute('y', String(kind === 'top' ? y0 : y1 - 3));
          e.setAttribute('width', String(Math.max(0, lane.x[1] - lane.x[0] - 6)));
          e.setAttribute('height', '6');
          e.style.cursor = 'ns-resize';
        }
      }
    }
    // lane name labels trail the left edges
    let ti = 0;
    for (const el of Array.from(g.children)) {
      const e = el as SVGGraphicsElement;
      if (e.tagName !== 'text') continue;
      const lane = r.lanes[ti];
      if (lane) {
        e.setAttribute('x', String(lane.x[0] + 6));
        e.setAttribute('y', '16');
      }
      ti++;
    }
  }

  // -------------------------------------------------------------------- drag

  private wireDrag(): void {
    this.svg.addEventListener('pointerdown', (e) => {
      const t = e.target as SVGGraphicsElement;
      const kind = t.dataset?.kind as Drag['kind'] | undefined;
      if (!kind || !this.regions) return;
      e.preventDefault();
      this.svg.setPointerCapture(e.pointerId);
      const start = e.clientY;
      if (kind === 'edge') {
        const ei = Number(t.dataset.ei);
        const n = this.regions.lanes.length;
        const orig = ei === 0 ? [this.regions.lanes[0].x[0]] : ei === n ? [this.regions.lanes[n - 1].x[1]] : [this.regions.lanes[ei - 1].x[1]];
        this.drag = { kind, ei, start, orig };
      } else if (kind === 'exclude') {
        const ei = Number(t.dataset.ei);
        this.drag = { kind, ei, start, orig: [...(this.regions.params.exclude?.[ei] ?? [0, 0])] as Num2 };
      } else {
        const li = Number(t.dataset.li);
        const bi = Number(t.dataset.bi);
        this.drag = { kind, li, bi, start, orig: [...this.regions.lanes[li].bands[bi].y] as Num2 };
      }
    });
    this.svg.addEventListener('pointermove', (e) => {
      const d = this.drag;
      const r = this.regions;
      if (!d || !r) return;
      const scale = this.img.getBoundingClientRect().width / (this.img.naturalWidth || 1) || 1;
      const dy = Math.round((e.clientY - d.start) / scale);
      const dx = Math.round((e.clientX - d.start) / scale);
      if (d.kind === 'edge') {
        const n = r.lanes.length;
        if (d.ei === 0) r.lanes[0].x[0] = Math.min(d.orig[0] + dx, r.lanes[0].x[1] - MIN_LANE);
        else if (d.ei === n) {
          const last = r.lanes[n - 1];
          last.x[1] = Math.max(d.orig[0] + dx, last.x[0] + MIN_LANE);
        } else {
          const lo = r.lanes[d.ei - 1].x[0] + MIN_LANE;
          const hi = r.lanes[d.ei].x[1] - MIN_LANE;
          const x = Math.max(lo, Math.min(hi, d.orig[0] + dx));
          r.lanes[d.ei - 1].x[1] = x;
          r.lanes[d.ei].x[0] = x;
        }
      } else if (d.kind === 'exclude') {
        const h = d.orig[1] - d.orig[0];
        const y0 = Math.max(0, Math.min(this.cropH - h, d.orig[0] + dy));
        const z = r.params.exclude?.[d.ei];
        if (z) {
          z[0] = y0;
          z[1] = y0 + h;
        }
      } else {
        const band = r.lanes[d.li]?.bands[d.bi];
        if (!band) return;
        const [oy0, oy1] = d.orig;
        if (d.kind === 'band') {
          const h = oy1 - oy0;
          const y0 = Math.max(0, Math.min(this.cropH - h, oy0 + dy));
          band.y = [y0, y0 + h];
        } else if (d.kind === 'top') {
          band.y = [Math.max(0, Math.min(oy1 - MIN_BAND, oy0 + dy)), oy1];
        } else {
          band.y = [oy0, Math.min(this.cropH, Math.max(oy0 + MIN_BAND, oy1 + dy))];
        }
      }
      this.sync();
    });
    const end = () => {
      if (!this.drag) return;
      this.drag = null;
      this.markEdited();
    };
    this.svg.addEventListener('pointerup', end);
    this.svg.addEventListener('pointercancel', end);

    // double-click inside a lane: a new band window centered on the click
    // (skipped when it would overlap an existing one — double-clicking a
    // band must not duplicate it)
    this.svg.addEventListener('dblclick', (e) => {
      const r = this.regions;
      if (!r || !this.imgReady) return;
      const rect = this.img.getBoundingClientRect();
      const scale = rect.width / (this.img.naturalWidth || 1) || 1;
      const x = (e.clientX - rect.left) / scale - r.crop[0];
      const y = (e.clientY - rect.top) / scale - r.crop[1];
      const lane = r.lanes.find((l) => x >= l.x[0] && x <= l.x[1]);
      if (!lane) return;
      const h = 40;
      const y0 = Math.max(0, Math.min(this.cropH - h, Math.round(y - h / 2)));
      if (lane.bands.some((b) => y0 < b.y[1] && b.y[0] < y0 + h)) return;
      lane.bands.push({ y: [y0, y0 + h] });
      lane.bands.sort((a, b) => a.y[0] - b.y[0]);
      this.render();
      this.markEdited();
    });
  }

  // -------------------------------------------------------------------- zoom

  /** scale the image layer; with an anchor point (client coords) that point
   *  stays under the cursor — same contract as the figure's zoom-at-cursor */
  private zoomAt(factor: number, cx?: number, cy?: number): void {
    const W = this.img.naturalWidth;
    const H = this.img.naturalHeight;
    if (!W || !H) return;
    const old = this.zoom;
    const z = Math.min(8, Math.max(0.05, old * factor));
    if (z === old) return;
    const rect = this.canvasEl.getBoundingClientRect();
    if (cx !== undefined && cy !== undefined) {
      const px = this.canvasEl.scrollLeft + cx - rect.left;
      const py = this.canvasEl.scrollTop + cy - rect.top;
      this.zoom = z;
      this.applyZoom();
      this.canvasEl.scrollLeft = (px / old) * z - (cx - rect.left);
      this.canvasEl.scrollTop = (py / old) * z - (cy - rect.top);
    } else {
      this.zoom = z;
      this.applyZoom();
    }
  }

  /** fit the window, never upscale past 1:1 */
  private fitZoom(): void {
    const W = this.img.naturalWidth;
    const H = this.img.naturalHeight;
    if (!W || !H) return;
    const r = this.canvasEl.getBoundingClientRect();
    this.zoom = Math.min(1, Math.max(0.05, Math.min((r.width - 28) / W, (r.height - 28) / H)));
    this.applyZoom();
  }

  private applyZoom(): void {
    const W = this.img.naturalWidth;
    const H = this.img.naturalHeight;
    if (!W || !H) return;
    this.scaleEl.style.transform = `scale(${this.zoom})`;
    // the wrap carries the scaled size so the canvas scrolls the real extent
    this.wrapEl.style.width = `${Math.round(W * this.zoom)}px`;
    this.wrapEl.style.height = `${Math.round(H * this.zoom)}px`;
  }

  // ------------------------------------------------------------------- table

  /** ▤: the image gets the whole width; the choice survives reloads */
  private applyTableOff(btn?: HTMLElement): void {
    this.table.style.display = this.tableOff ? 'none' : '';
    this.splitEl.style.display = this.tableOff ? 'none' : '';
    if (btn) btn.title = this.tableOff ? 'show the numbers panel' : 'hide the numbers panel';
  }

  /**
   * The table edits the regions: lane names and band windows are input cells,
   * ✕ deletes a band, and volume/frac trail the last run (they come from the
   * pixels, so they are read-only — Save & rerun refreshes them). Rows follow
   * the regions order; `rows` joins in by index, hence the em-dash cells
   * while the table is ahead of the last measurement.
   */
  private renderTable(): void {
    this.table.replaceChildren();
    const head = document.createElement('div');
    head.className = 'gel-row gel-head';
    for (const h of ['lane', 'y₀–y₁', 'volume', 'frac', '']) {
      const s = document.createElement('span');
      s.textContent = h;
      head.append(s);
    }
    this.table.append(head);
    if (!this.regions) return;
    let i = 0; // flat band index into this.rows
    this.regions.lanes.forEach((lane) => {
      lane.bands.forEach((band, bi) => {
        const row = this.rows[i];
        const d = document.createElement('div');
        d.className = 'gel-row';
        const name = document.createElement('input');
        name.className = 'gel-cell';
        name.value = lane.name;
        name.addEventListener('change', () => {
          lane.name = name.value.trim() || lane.name;
          this.markEdited();
        });
        d.append(name);
        const y = document.createElement('input');
        y.className = 'gel-cell';
        y.value = `${band.y[0]}–${band.y[1]}`;
        y.addEventListener('change', () => {
          const m = y.value.match(/(\d+)\D+(\d+)/);
          if (m) {
            const lo = Number(m[1]);
            const hi = Number(m[2]);
            if (hi > lo && lo >= 0 && hi <= this.cropH) band.y = [lo, hi];
          }
          // re-render snaps invalid input back to the stored window
          this.markEdited();
        });
        d.append(y);
        const vol = document.createElement('span');
        vol.className = 'gel-vol';
        vol.textContent = row ? row.volume.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—';
        d.append(vol);
        const frac = document.createElement('span');
        frac.className = 'gel-frac';
        frac.textContent = row ? row.frac_of_max.toFixed(3) : '—';
        d.append(frac);
        const del = document.createElement('button');
        del.className = 'gel-del';
        del.textContent = '✕';
        del.title = 'delete this band';
        del.addEventListener('click', () => {
          lane.bands.splice(bi, 1);
          this.render();
          this.markEdited();
        });
        d.append(del);
        this.table.append(d);
        i++;
      });
    });
    const hint = document.createElement('div');
    hint.className = 'gel-hint';
    hint.textContent = 'double-click a lane on the image to add a band';
    this.table.append(hint);
  }

  /** any GUI edit: live overlay now, autosave (and re-measure) when quiet */
  private markEdited(rerenderTable = true): void {
    this.dirty = true;
    this.pending = true;
    this.rows = []; // stale: hide numbers that no longer match the windows
    this.sync();
    if (rerenderTable) this.renderTable();
    this.deps.status('gel: measuring…');
    this.queueAutosave();
  }
}
