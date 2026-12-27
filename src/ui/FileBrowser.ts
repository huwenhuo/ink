/**
 * Modal file browser for server-side SVGs (paths under INK_FILE_ROOTS).
 * Replaces window.prompt, which browsers block inside OOD/Jupyter iframes.
 * Pure DOM chrome — never touches the document svg.
 */

import { apiRoots, listDir } from '../core/doc/FileLink';

export class FileBrowser {
  private backdrop: HTMLDivElement | null = null;
  private pathInput: HTMLInputElement | null = null;
  private listEl: HTMLDivElement | null = null;
  private current = '';
  private roots: string[] = [];

  constructor(private onPick: (path: string) => void) {}

  async open(initial?: string): Promise<void> {
    this.build();
    try {
      this.roots = await apiRoots();
    } catch {
      this.roots = [];
    }
    const start = initial ?? this.roots[0] ?? '';
    if (start) await this.show(start);
  }

  close(): void {
    this.backdrop?.remove();
    this.backdrop = null;
    this.pathInput = null;
    this.listEl = null;
  }

  private build(): void {
    this.close();
    const backdrop = document.createElement('div');
    backdrop.className = 'fb-backdrop';
    const panel = document.createElement('div');
    panel.className = 'fb-panel';

    const head = document.createElement('div');
    head.className = 'fb-head';
    const title = document.createElement('span');
    title.className = 'panel-title';
    title.textContent = 'Open from server — .svg / .md / .bib';
    title.style.margin = '0';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'ctl ctl-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());
    head.append(title, closeBtn);

    const nav = document.createElement('div');
    nav.className = 'fb-nav';
    const input = document.createElement('input');
    input.className = 'ctl fb-path';
    input.spellcheck = false;
    input.placeholder = '/path/to/dir or fig.svg / doc.md / library.bib';
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void this.navigate(input.value.trim());
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    });
    const go = document.createElement('button');
    go.className = 'ctl ctl-btn';
    go.textContent = 'Go';
    go.addEventListener('click', () => void this.navigate(input.value.trim()));
    nav.append(input, go);

    const list = document.createElement('div');
    list.className = 'fb-list';

    panel.append(head, nav, list);
    backdrop.append(panel);
    backdrop.addEventListener('pointerdown', (e) => {
      if (e.target === backdrop) this.close();
    });
    document.body.append(backdrop);
    this.backdrop = backdrop;
    this.pathInput = input;
    this.listEl = list;
    input.focus();
  }

  /** Accept a dir (list it) or a .svg/.md/.bib file (open it). */
  private async navigate(target: string): Promise<void> {
    if (!target) return;
    if (/\.(svg|md|markdown|bib)$/i.test(target)) {
      this.close();
      this.onPick(target);
      return;
    }
    await this.show(target);
  }

  private async show(dir: string): Promise<void> {
    if (!this.listEl || !this.pathInput) return;
    try {
      const listing = await listDir(dir);
      this.current = listing.path;
      this.pathInput.value = listing.path;
      this.render(listing);
    } catch (err) {
      // Not a listable dir: if it looks like a file, try opening it.
      if (/\.(svg|md|markdown|bib)$/i.test(dir)) {
        this.close();
        this.onPick(dir);
        return;
      }
      this.renderError(dir, String(err));
    }
  }

  private renderError(dir: string, message: string): void {
    const list = this.listEl;
    if (!list) return;
    this.current = dir;
    if (this.pathInput) this.pathInput.value = dir;
    list.replaceChildren();
    const note = document.createElement('div');
    note.className = 'fb-empty';
    note.textContent = message;
    list.append(note);
    this.renderRootsFooter();
  }

  private render(listing: { path: string; dirs: string[]; files: { name: string; size: number; mtimeMs: number }[] }): void {
    const list = this.listEl;
    if (!list) return;
    list.replaceChildren();

    const parent = listing.path.replace(/\/[^/]*\/?$/, '') || '/';
    if (listing.path !== parent) this.addRow(list, '⬑', '..', () => void this.show(parent));
    for (const d of listing.dirs) {
      this.addRow(list, '📁', `${d}/`, () => void this.show(`${listing.path}/${d}`));
    }
    for (const f of listing.files) {
      const row = this.addRow(list, '▤', f.name, () => {
        this.close();
        this.onPick(`${listing.path}/${f.name}`);
      });
      row.classList.add('fb-file');
      const meta = document.createElement('span');
      meta.className = 'fb-meta';
      meta.textContent = `${(f.size / 1024).toFixed(0)} KB · ${new Date(f.mtimeMs).toLocaleString()}`;
      row.append(meta);
    }
    if (listing.dirs.length === 0 && listing.files.length === 0) {
      const note = document.createElement('div');
      note.className = 'fb-empty';
      note.textContent = 'no SVG files here';
      list.append(note);
    }
    this.renderRootsFooter();
  }

  private renderRootsFooter(): void {
    const list = this.listEl;
    if (!list || this.roots.length === 0) return;
    const foot = document.createElement('div');
    foot.className = 'fb-roots';
    for (const root of this.roots) {
      if (root === this.current) continue;
      const btn = document.createElement('button');
      btn.className = 'ctl ctl-btn fb-root-btn';
      btn.textContent = root;
      btn.title = 'jump to allowed root';
      btn.addEventListener('click', () => void this.show(root));
      foot.append(btn);
    }
    if (foot.children.length > 0) list.append(foot);
  }

  private addRow(list: HTMLElement, icon: string, label: string, onClick: () => void): HTMLElement {
    const row = document.createElement('div');
    row.className = 'fb-row';
    const ic = document.createElement('span');
    ic.className = 'fb-icon';
    ic.textContent = icon;
    const name = document.createElement('span');
    name.className = 'fb-name';
    name.textContent = label;
    row.append(ic, name);
    row.addEventListener('click', onClick);
    list.append(row);
    return row;
  }
}
