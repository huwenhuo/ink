/**
 * Floating citation-search panel for the doc editor: type to filter the
 * parsed bib (author / title / year / key / keywords), click or Enter to
 * insert `[@key]` at the caret. The entry list comes from DocModule
 * (frontmatter `bibliography:` file fetched + parseBib'd); this is pure
 * view code. The M6 refs service will replace the fetch behind the same
 * setEntries() contract, not this panel.
 */

import { bibDisplayAuthor, bibDisplayTitle, paperUrl, type BibEntry } from './parseBib';

export class CitePanel {
  private root: HTMLDivElement;
  private input: HTMLInputElement;
  private note: HTMLDivElement;
  private list: HTMLDivElement;
  private entries: BibEntry[] = [];

  constructor(host: HTMLElement, private onPick: (key: string) => void) {
    this.root = document.createElement('div');
    this.root.className = 'cite-panel';
    this.root.hidden = true;

    this.input = document.createElement('input');
    this.input.className = 'cite-input';
    this.input.spellcheck = false;
    this.input.placeholder = 'search library: author, year, title…';
    this.input.addEventListener('input', () => this.render());
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // don't reach the app's global shortcuts
      if (e.key === 'Escape') this.hide();
      if (e.key === 'Enter') {
        const first = this.match(this.input.value)[0];
        if (first) this.pick(first.key);
      }
    });

    this.note = document.createElement('div');
    this.note.className = 'cite-note';
    this.list = document.createElement('div');
    this.list.className = 'cite-list';

    this.root.append(this.input, this.note, this.list);
    host.append(this.root);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  toggle(): void {
    if (this.visible) this.hide();
    else this.show();
  }

  /** Open with a prefilled query (command bar: `cite <query>`). */
  search(query: string): void {
    this.show();
    this.input.value = query;
    this.render();
  }

  show(): void {
    this.root.hidden = false;
    this.render();
    this.input.focus();
    this.input.select();
  }

  hide(): void {
    this.root.hidden = true;
  }

  setEntries(entries: BibEntry[]): void {
    this.entries = entries;
    if (this.visible) this.render();
  }

  private pick(key: string): void {
    this.onPick(key);
    this.hide();
  }

  /** All query tokens must appear (substring, case-insensitive). */
  private match(q: string): BibEntry[] {
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits: BibEntry[] = [];
    for (const e of this.entries) {
      if (tokens.length === 0) {
        hits.push(e);
        continue;
      }
      const hay =
        `${bibDisplayAuthor(e)} ${bibDisplayTitle(e)} ${e.fields.year ?? ''} ${e.key} ${e.fields.keywords ?? ''}`.toLowerCase();
      if (tokens.every((t) => hay.includes(t))) hits.push(e);
    }
    return hits.slice(0, 60);
  }

  private render(): void {
    const shown = this.match(this.input.value);
    this.note.textContent =
      this.entries.length === 0
        ? 'no library — set bibliography: in the frontmatter'
        : `${shown.length} of ${this.entries.length} — click to insert`;
    const rows: HTMLElement[] = [];
    for (const e of shown) {
      const row = document.createElement('div');
      row.className = 'cite-row';
      const who = document.createElement('b');
      who.textContent = `${bibDisplayAuthor(e) || e.key}${e.fields.year ? ` ${e.fields.year}` : ''}`;
      const title = document.createElement('span');
      title.textContent = bibDisplayTitle(e);
      const key = document.createElement('i');
      key.textContent = `@${e.key}`;
      row.append(who, title, key);
      const link = paperUrl(e);
      if (link) {
        const a = document.createElement('a');
        a.className = 'cite-open';
        a.textContent = '↗';
        a.href = link;
        a.target = '_blank';
        a.rel = 'noopener';
        a.title = 'open the paper (DOI / PubMed / Scholar)';
        a.addEventListener('mousedown', (ev) => ev.stopPropagation());
        a.addEventListener('click', (ev) => ev.stopPropagation());
        row.append(a);
      }
      // mousedown+preventDefault: the textarea must not blur-eaten the click
      row.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        this.pick(e.key);
      });
      rows.push(row);
    }
    this.list.replaceChildren(...rows);
  }
}
