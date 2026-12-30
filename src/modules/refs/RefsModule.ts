/**
 * Reference manager mode: one canonical library.bib (pandoc-native,
 * git-diffable) with surgical text edits (bibEdit), keyword tags, DOI +
 * PubMed import (server-side; browser can't CORS doi.org/eutils).
 * Entry edits re-serialize only the touched entry — comments, @string
 * macros and every other entry stay byte-identical on save.
 */

import { apiActiveBib, apiUrl, apiInkwell, apiRoots, FileWatcher, ServerFileLink } from '../../core/doc/FileLink';
import { appendEntry, editEntry, removeEntry, uniqueKey } from '../cite/bibEdit';
import {
  bibDisplayAuthor,
  bibDisplayTitle,
  paperUrl,
  parseBib,
  tagList,
  type BibEntry,
} from '../cite/parseBib';

export interface RefsModuleDeps {
  host: HTMLElement; // #stage-host
  status: (t: string) => void;
  onActiveChanged: (active: boolean) => void;
  /** "Text" in the toolbar: show the library as a plain text tab instead. */
  onShowText?: () => void;
}

interface PubmedHit {
  pmid: string;
  title: string;
  authors: string[];
  journal: string;
  year: string;
  doi: string;
}

const KNOWN_FIELDS = [
  'author',
  'title',
  'journal',
  'booktitle',
  'publisher',
  'institution',
  'year',
  'volume',
  'number',
  'pages',
  'doi',
  'url',
  'keywords',
  'note',
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export class RefsModule {
  private root: HTMLDivElement;
  private pathInput: HTMLInputElement;
  private searchInput: HTMLInputElement;
  private chipsEl: HTMLDivElement;
  private listEl: HTMLDivElement;
  private countEl: HTMLDivElement;
  private detailEl: HTMLDivElement;
  private dirtyMark: HTMLSpanElement;
  private link: ServerFileLink | null = null;
  private watcher: FileWatcher | null = null;
  private text = '';
  private entries: BibEntry[] = [];
  private selected = '';
  private tagFilter = '';
  private dirty = false;
  private creating = false;

  constructor(private deps: RefsModuleDeps) {
    this.root = el('div', 'refs-view');
    this.root.style.display = 'none';

    const bar = el('div', 'refs-bar');
    this.pathInput = el('input', 'refs-path');
    this.pathInput.spellcheck = false;
    this.pathInput.title = 'library .bib path — Enter to load';
    this.pathInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void this.loadPath(this.pathInput.value.trim());
    });
    const mk = (label: string, title: string, fn: () => void) => {
      const b = el('button', '', label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', fn);
      bar.append(b);
      return b;
    };
    this.searchInput = el('input', 'refs-search');
    this.searchInput.placeholder = 'filter: author, year, title, tag…';
    this.searchInput.spellcheck = false;
    this.searchInput.addEventListener('input', () => this.renderList());
    this.searchInput.addEventListener('keydown', (e) => e.stopPropagation());
    this.chipsEl = el('div', 'refs-chips');

    mk('Open…', 'pick a .bib file', () => this.pickFile());
    mk('Import DOI', 'fetch a BibTeX entry from doi.org', () => void this.promptDoi());
    mk('PubMed', 'search PubMed and import', () => this.openPubMed());
    mk('New', 'blank entry', () => this.startCreate());
    mk('Save', 'write the library back (Ctrl+S)', () => void this.save());
    mk('Text', 'open this file as plain text (the raw .bib)', () => this.deps.onShowText?.());
    this.dirtyMark = el('span', 'doc-dirty');
    bar.append(this.dirtyMark);

    const body = el('div', 'refs-body');
    const left = el('div', 'refs-left');
    this.listEl = el('div', 'refs-list');
    this.countEl = el('div', 'refs-count');
    left.append(this.listEl, this.countEl);
    this.detailEl = el('div', 'refs-detail');
    body.append(left, this.detailEl);

    // one left-packed row: buttons, then the filter box and tag chips;
    // the library path lives in the status bar (loadPath) and the element
    // is kept unmounted just to hold the current value
    this.root.append(bar, body);
    bar.append(this.searchInput, this.chipsEl);
    deps.host.append(this.root);

    this.root.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        void this.save();
      }
    });
  }

  /** Unsaved edits exist (drives the beforeunload guard). */
  get unsaved(): boolean {
    return this.dirty;
  }

  get active(): boolean {
    return this.root.style.display !== 'none';
  }

  async toggle(): Promise<void> {
    if (this.active) this.exit();
    else await this.enter();
  }

  async enter(): Promise<void> {
    this.root.style.display = 'flex';
    this.deps.onActiveChanged(true);
    if (!this.link) await this.openDefault();
    else this.render();
  }

  exit(): void {
    this.root.style.display = 'none';
    this.deps.onActiveChanged(false);
  }

  // ---- library loading ------------------------------------------------------

  private async openDefault(): Promise<void> {
    const roots = await apiRoots().catch(() => [] as string[]);
    if (roots.length === 0) {
      this.deps.status('refs needs the ink file API (run via start.sh)');
      return;
    }
    const inkwell = await apiInkwell().catch(() => `${roots[0]}/inkwell`);
    await this.loadPath(`${inkwell}/refs/library.bib`);
  }

  /** The library on disk, if one has been loaded (session restore reads it). */
  get path(): string | null {
    return this.link?.path ?? null;
  }

  private async loadPath(path: string): Promise<void> {
    if (!/\.bib$/i.test(path)) {
      this.deps.status('library must be a .bib file');
      return;
    }
    try {
      const link = new ServerFileLink(path);
      const text = await link.read();
      this.link = link;
      this.pathInput.value = path;
      this.watcher?.stop();
      this.watcher = new FileWatcher(link, () => void this.reloadFromDisk(), () => {});
      this.watcher.start();
      this.setBuffer(text, false);
      this.selected = '';
      this.render();
      // the manager's library becomes the clipper's target too (last wins)
      apiActiveBib(path);
      this.deps.status(`${path} · ${this.entries.length} entries`);
    } catch (err) {
      this.deps.status(`cannot read ${path}: ${String(err)} — create it? [New] then Save needs a path`);
    }
  }

  private async reloadFromDisk(): Promise<void> {
    if (!this.link) return;
    if (this.dirty) {
      this.deps.status('library changed on disk, but you have unsaved edits — Save to overwrite, or reopen to discard');
      return;
    }
    try {
      this.setBuffer(await this.link.read(), false);
      this.render();
      this.deps.status(`Reloaded ${this.link.label} (changed on disk)`);
    } catch {
      /* transient; watcher retries */
    }
  }

  private setBuffer(text: string, dirty: boolean): void {
    this.text = text;
    this.entries = parseBib(text);
    this.dirty = dirty;
    this.dirtyMark.textContent = dirty ? '● unsaved' : '';
  }

  private async save(): Promise<void> {
    if (!this.link) {
      this.deps.status('no library loaded');
      return;
    }
    try {
      await this.link.write(this.text);
      this.setBuffer(this.text, false);
      await this.watcher?.syncBaseline();
      this.deps.status(`Saved → ${this.link.label} (${this.entries.length} entries)`);
    } catch (err) {
      this.deps.status(`Save failed: ${String(err)}`);
    }
  }

  private picker: (() => void) | null = null;

  private pickFile(): void {
    this.picker?.(); // FileBrowser is App-owned; App injects the opener
  }

  /** App wires its FileBrowser in (it owns the singleton). */
  setPicker(open: () => void): void {
    this.picker = open;
  }

  /** App routes FileBrowser picks ending in .bib here. */
  async openPicked(path: string): Promise<void> {
    if (!this.active) await this.enter();
    await this.loadPath(path);
  }

  /** Session restore: load the library *without* showing refs mode, so the
   *  table is ready the moment 📚 is pressed. Refused while dirty — a reload
   *  must not silently drop unsaved entry edits. */
  async openQuiet(path: string): Promise<void> {
    if (this.dirty) return;
    await this.loadPath(path);
  }

  // ---- rendering ------------------------------------------------------------

  private render(): void {
    this.renderChips();
    this.renderList();
    this.renderDetail();
  }

  private allTags(): string[] {
    const set = new Set<string>();
    for (const e of this.entries) for (const t of tagList(e)) set.add(t.toLowerCase());
    return [...set].sort();
  }

  private renderChips(): void {
    const tags = this.allTags();
    const chips: HTMLElement[] = [];
    for (const t of tags) {
      const c = el('button', `refs-chip${this.tagFilter === t ? ' on' : ''}`, t);
      c.type = 'button';
      c.addEventListener('click', () => {
        this.tagFilter = this.tagFilter === t ? '' : t;
        this.renderChips();
        this.renderList();
      });
      chips.push(c);
    }
    this.chipsEl.replaceChildren(...chips);
  }

  private visible(): BibEntry[] {
    const tokens = this.searchInput.value.toLowerCase().split(/\s+/).filter(Boolean);
    const out = this.entries.filter((e) => {
      if (this.tagFilter && !tagList(e).some((t) => t.toLowerCase() === this.tagFilter)) return false;
      if (tokens.length === 0) return true;
      const hay =
        `${bibDisplayAuthor(e)} ${bibDisplayTitle(e)} ${e.fields.year ?? ''} ${e.key} ${e.fields.keywords ?? ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    out.sort((a, b) => (b.fields.year ?? '').localeCompare(a.fields.year ?? '') || bibDisplayAuthor(a).localeCompare(bibDisplayAuthor(b)));
    return out;
  }

  private renderList(): void {
    const shown = this.visible();
    const rows: HTMLElement[] = [];
    for (const e of shown) {
      const row = el('div', `refs-row${e.key === this.selected ? ' sel' : ''}`);
      const yr = el('b', 'refs-year', e.fields.year ?? '----');
      const who = el('span', 'refs-who', bibDisplayAuthor(e) || e.key);
      const title = el('span', 'refs-title', bibDisplayTitle(e));
      row.append(yr, who, title);
      const link = paperUrl(e);
      if (link) {
        const a = el('a', 'refs-open', '↗');
        a.href = link;
        a.target = '_blank';
        a.rel = 'noopener';
        a.title = 'open the paper (DOI / PubMed / Scholar)';
        a.addEventListener('click', (ev) => ev.stopPropagation());
        row.append(a);
      }
      const tags = tagList(e);
      if (tags.length > 0) row.append(el('i', 'refs-tags', tags.join(' · ')));
      row.addEventListener('click', () => {
        this.selected = e.key;
        this.creating = false;
        this.renderList();
        this.renderDetail();
      });
      rows.push(row);
    }
    this.listEl.replaceChildren(...rows);
    this.countEl.textContent = `${shown.length} of ${this.entries.length} entries`;
  }

  private renderDetail(): void {
    const e = this.entries.find((x) => x.key === this.selected) ?? null;
    if (!e && !this.creating) {
      this.detailEl.replaceChildren(el('div', 'refs-hint', 'select an entry — or New / Import DOI / PubMed'));
      return;
    }
    const inputs = new Map<string, HTMLInputElement>();
    const mkField = (name: string, value: string) => {
      const wrap = el('label', 'refs-field');
      wrap.append(el('span', '', name));
      const i = el('input', '');
      i.value = value;
      i.spellcheck = false;
      inputs.set(name, i);
      wrap.append(i);
      return wrap;
    };

    const keyInput = el('input', '');
    keyInput.value = e?.key ?? '';
    keyInput.readOnly = !!e;
    keyInput.spellcheck = false;
    const typeInput = el('input', '');
    typeInput.value = e?.type ?? 'article';
    typeInput.spellcheck = false;
    const head = el('div', 'refs-detail-head');
    head.append(el('span', '', 'key'), keyInput, el('span', '', 'type'), typeInput);

    const fields = el('div', 'refs-fields');
    for (const f of KNOWN_FIELDS) fields.append(mkField(f, e?.fields[f] ?? ''));

    const extras = e ? Object.keys(e.fields).filter((k) => !KNOWN_FIELDS.includes(k)) : [];
    const btns = el('div', 'refs-btns');
    const mkBtn = (label: string, fn: () => void, danger = false) => {
      const b = el('button', danger ? 'danger' : '', label);
      b.type = 'button';
      b.addEventListener('click', fn);
      btns.append(b);
    };

    if (e) {
      mkBtn('Apply', () => {
        const next: Record<string, string> = { ...e.fields };
        for (const [k, i] of inputs) {
          const v = i.value.trim();
          if (v) next[k] = v;
          else delete next[k];
        }
        const newKey = keyInput.value.trim();
        if (newKey && newKey !== e.key) next.__key = newKey; // handled below via recreate
        this.applyEdit(e, next);
      });
      const link = paperUrl(e);
      if (link) mkBtn('Open paper ↗', () => window.open(link, '_blank', 'noopener'));
      mkBtn(`Copy [@${e.key}]`, () => void navigator.clipboard?.writeText(`[@${e.key}]`));
      mkBtn('Delete', () => this.removeSelected(e), true);
    } else {
      mkBtn('Create', () => {
        const key = uniqueKey(this.text, keyInput.value.trim() || 'new2026');
        const fieldsObj: Record<string, string> = {};
        for (const [k, i] of inputs) if (i.value.trim()) fieldsObj[k] = i.value.trim();
        this.setBuffer(appendEntry(this.text, typeInput.value.trim() || 'article', key, fieldsObj), true);
        this.selected = key;
        this.creating = false;
        this.render();
        this.deps.status(`Added ${key} — Save to write`);
      });
      mkBtn('Cancel', () => {
        this.creating = false;
        this.renderDetail();
      });
    }

    this.detailEl.replaceChildren(head, fields, btns);
    if (extras.length > 0) {
      this.detailEl.append(
        el('div', 'refs-hint', `other fields kept as-is: ${extras.join(', ')} (edit by hand in the file)`),
      );
    }
  }

  private applyEdit(e: BibEntry, fields: Record<string, string>): void {
    const newKey = fields.__key;
    delete fields.__key;
    let text = editEntry(this.text, e, fields);
    if (newKey && newKey !== e.key) {
      // key change: re-parse to find the (possibly re-serialized) entry, then
      // rewrite it with the new key
      const again = parseBib(text).find((x) => x.key === e.key);
      if (again) text = editEntry(text, { ...again, key: uniqueKey(text, newKey) }, fields);
      this.selected = newKey;
    }
    this.setBuffer(text, true);
    this.render();
    this.deps.status(`Edited ${this.selected || e.key} — Save to write`);
  }

  private removeSelected(e: BibEntry): void {
    if (!confirm(`Delete ${e.key} from the library?`)) return;
    this.setBuffer(removeEntry(this.text, e), true);
    this.selected = '';
    this.render();
    this.deps.status(`Deleted ${e.key} — Save to write`);
  }

  private startCreate(): void {
    this.creating = true;
    this.selected = '';
    this.renderList();
    this.renderDetail();
  }

  // ---- import ---------------------------------------------------------------

  private async promptDoi(): Promise<void> {
    const doi = prompt('DOI (e.g. 10.1038/nrc3239):');
    if (doi?.trim()) await this.importDoi(doi.trim());
  }

  /** Public: also driven by the `import doi <doi>` command. */
  async importDoi(doi: string): Promise<void> {
    if (!this.active) await this.enter();
    this.deps.status(`importing ${doi}…`);
    try {
      const r = await fetch(apiUrl('refs/doi'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ doi }),
      });
      const j = (await r.json()) as { ok: boolean; entry?: string; errors?: string };
      if (!j.ok || !j.entry) {
        this.deps.status(`DOI import failed: ${(j.errors ?? 'unknown').slice(0, 140)}`);
        return;
      }
      const key = /@\w+\{([^,]+),/.exec(j.entry)?.[1] ?? '?';
      if (this.entries.some((e) => e.key.toLowerCase() === key.toLowerCase())) {
        this.deps.status(`${key} already in the library`);
        return;
      }
      this.setBuffer(`${this.text.trimEnd()}\n\n${j.entry.trim()}\n`, true);
      this.selected = key;
      this.render();
      this.deps.status(`Imported ${key} from ${doi} — Save to write`);
    } catch (err) {
      this.deps.status(`DOI import failed: ${String(err)}`);
    }
  }

  private openPubMed(): void {
    const backdrop = el('div', 'refs-modal-backdrop');
    const modal = el('div', 'refs-modal');
    const nav = el('div', 'refs-modal-nav');
    const input = el('input', '');
    input.placeholder = 'PubMed query: IL-4 tumor mouse…';
    input.spellcheck = false;
    const go = el('button', '', 'Search');
    go.type = 'button';
    const close = el('button', '', '✕');
    close.type = 'button';
    const results = el('div', 'refs-modal-results');
    nav.append(input, go, close);
    modal.append(nav, results);
    backdrop.append(modal);
    backdrop.addEventListener('pointerdown', (ev) => {
      if (ev.target === backdrop) backdrop.remove();
    });
    close.addEventListener('click', () => backdrop.remove());
    const search = async () => {
      const q = input.value.trim();
      if (!q) return;
      results.replaceChildren(el('div', 'refs-hint', 'searching eutils…'));
      try {
        const r = await fetch(`${apiUrl('refs/pubmed')}?query=${encodeURIComponent(q)}`);
        const j = (await r.json()) as { ok: boolean; results?: PubmedHit[]; errors?: string };
        if (!j.ok) {
          results.replaceChildren(el('div', 'refs-hint', j.errors ?? 'search failed'));
          return;
        }
        const rows: HTMLElement[] = [];
        for (const h of j.results ?? []) {
          const row = el('div', 'refs-hit');
          row.append(
            el('b', '', `${h.year || '----'}`),
            el('span', '', h.authors[0]?.split(' ').slice(-1)[0] ?? '?'),
            el('span', 'refs-title', h.title),
            el('i', 'refs-tags', h.doi || `PMID:${h.pmid}`),
          );
          row.addEventListener('click', () => {
            void this.importHit(h);
            row.classList.add('done');
          });
          rows.push(row);
        }
        results.replaceChildren(...rows);
        if (rows.length === 0) results.replaceChildren(el('div', 'refs-hint', 'no results'));
      } catch (err) {
        results.replaceChildren(el('div', 'refs-hint', String(err)));
      }
    };
    go.addEventListener('click', () => void search());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void search();
      if (e.key === 'Escape') backdrop.remove();
    });
    document.body.append(backdrop);
    input.focus();
  }

  private async importHit(h: PubmedHit): Promise<void> {
    if (h.doi) {
      // prefer the publisher-quality record
      await this.importDoi(h.doi);
      if (this.entries.some((e) => e.fields.doi?.toLowerCase() === h.doi.toLowerCase())) return;
    }
    const base = `${(h.authors[0] ?? 'anon').split(' ').slice(-1)[0].replace(/[^A-Za-z]/g, '')}${h.year || 'nd'}`.toLowerCase();
    const key = uniqueKey(this.text, base);
    const fields: Record<string, string> = {
      author: h.authors.join(' and '),
      title: h.title,
      journal: h.journal,
      year: h.year,
      note: `PMID: ${h.pmid}`,
    };
    this.setBuffer(appendEntry(this.text, 'article', key, fields), true);
    this.selected = key;
    this.render();
    this.deps.status(`Imported ${key} (PMID ${h.pmid}) — Save to write`);
  }
}
