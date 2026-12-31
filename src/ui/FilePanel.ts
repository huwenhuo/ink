/**
 * Persistent left file explorer: allowed roots (from the file API), lazy
 * directory tree, .svg/.md/.bib clickable, everything else hidden.
 * Defaults to the first root, remembers the last folder across reloads.
 * ＋ creates a new file in the shown folder (a .md brings its .style).
 * The modal FileBrowser stays for "Open path…"; this is the always-there
 * companion.
 */

import { apiExists, apiInkwell, apiMkdir, apiMove, apiRemove, apiRoots, apiWriteFile, listDir, relpath, type DirListing } from '../core/doc/FileLink';
import { SVG_TEMPLATE, styleTemplate } from '../core/doc/templates';
import { makeSplitter } from './splitter';

const LS_KEY = 'ink.filePanel.dir.v2'; // v2: default changed from <root>/tm to repo root

const NAME_RE = /\.(md|markdown|svg|bib|style)$/i;

/** Frontmatter follows the house conventions (il4.md, report.md). */
async function mdTemplate(stem: string, styleName: string, dir: string): Promise<string> {
  const title = stem.replace(/[-_]/g, ' ');
  let bib = '';
  try {
    bib = `bibliography: ${relpath(dir, `${await apiInkwell()}/refs/library.bib`)}\n`;
  } catch {
    // no server inkwell (file API off) — a doc without a library is still a doc
  }
  return `---\ntitle: ${title}\nstyle: nature\nstylesheet: ${styleName}\n${bib}---\n\n# ${title}\n\n`;
}

export class FilePanel {
  private root: HTMLElement;
  private treeEl: HTMLDivElement;
  private selectEl: HTMLSelectElement;
  private roots: string[] = [];
  private base = ''; // tree root (a root or root/tm)
  private expanded = new Set<string>();
  private cache = new Map<string, DirListing | Error>();
  private active = '';
  /** the folder clicked in the tree — what ＋/🗀/✂ work on; '' = the top one */
  private focus = '';

  constructor(private onPick: (path: string) => void) {
    this.root = document.getElementById('file-panel') as HTMLElement;
    const head = document.createElement('div');
    head.className = 'fp-head';
    this.selectEl = document.createElement('select');
    this.selectEl.title = 'start folder';
    this.selectEl.addEventListener('change', () => void this.setBase(this.selectEl.value));
    const mkBtn = (label: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    // two rows: the folder on its own (long paths need the width), then the tools
    const pathRow = document.createElement('div');
    pathRow.className = 'fp-head-row';
    pathRow.append(this.selectEl);
    const btnRow = document.createElement('div');
    btnRow.className = 'fp-head-row';
    btnRow.append(
      mkBtn('↑', 'up one level', () => {
        const parent = this.base.replace(/\/[^/]*\/?$/, '') || '/';
        if (parent !== this.base) void this.setBase(parent);
      }),
      mkBtn('⟳', 'reload folder', () => {
        this.cache.clear();
        this.render();
      }),
      mkBtn('＋', 'new file in the picked folder (click one in the tree; default: the top one) — .md also gets its .style companion', () => void this.newFile()),
      mkBtn('🗀', 'new folder in the picked folder (default: the top one)', () => void this.newFolder()),
      mkBtn('⌂', 'root at the open file’s folder', () => this.rootAtActive()),
    );
    head.append(pathRow, btnRow);
    this.treeEl = document.createElement('div');
    this.treeEl.className = 'fp-tree';
    this.root.append(head, this.treeEl);
    const handle = document.createElement('div');
    this.root.insertAdjacentElement('afterend', handle);
    makeSplitter({ handle, target: this.root, prop: 'width', min: 140, storageKey: 'ink.fp.w' });
    document.addEventListener('pointerdown', (e) => {
      if (this.menu && !(e.target as HTMLElement).closest('.fp-menu')) this.closeMenu();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeMenu();
    });
    void this.init();
  }

  private async init(): Promise<void> {
    this.roots = await apiRoots().catch(() => [] as string[]);
    if (this.roots.length === 0) {
      this.treeEl.textContent = 'file API off — run via start.sh';
      return;
    }
    // default to the repo root (roots[0]); last-used folder wins if still readable
    const saved = localStorage.getItem(LS_KEY) ?? '';
    const candidates = [saved, this.roots[0]].filter(Boolean);
    let base = candidates[candidates.length - 1];
    for (const c of candidates) {
      try {
        await listDir(c);
        base = c;
        break;
      } catch {
        /* try next */
      }
    }
    await this.setBase(base);
  }

  private async setBase(dir: string): Promise<void> {
    this.base = dir;
    localStorage.setItem(LS_KEY, dir);
    if (![...this.selectEl.options].some((o) => o.value === dir)) {
      const o = document.createElement('option');
      o.value = dir;
      o.textContent = dir;
      this.selectEl.append(o);
    }
    this.selectEl.value = dir;
    this.expanded = new Set([dir]);
    this.focus = ''; // a new top folder invalidates the picked one
    await this.ensure(dir);
    this.render();
  }

  /** Where the tools act: the picked folder, else the shown (top) folder. */
  private targetDir(): string {
    return this.focus || this.base;
  }

  setActive(path: string): void {
    this.active = path;
    this.render();
  }

  private rootAtActive(): void {
    if (!this.active) return;
    void this.setBase(this.active.slice(0, this.active.lastIndexOf('/')) || '/');
  }

  /**
   * ＋ button: create a file in the shown folder and open it. A `.md` gets
   * the full start the docs here use — frontmatter pointing at a companion
   * `.style` (created alongside, unless one is already there) and at the
   * inkwell's library by relative path. Nothing is ever overwritten: an
   * existing name just stops the flow.
   */
  private async newFile(): Promise<void> {
    const base = this.targetDir();
    if (!base) return;
    const asked = prompt(`New file in ${base} — name.md / .svg / .style / .bib:`, 'untitled.md');
    if (!asked || !asked.trim()) return;
    const askedTrim = asked.trim();
    const name = NAME_RE.test(askedTrim) ? askedTrim : `${askedTrim}.md`;
    const path = `${base}/${name}`;
    const stem = name.replace(/\.[^.]+$/, '');
    if (await apiExists(path)) {
      alert(`${name} already exists — pick another name.`);
      return;
    }
    try {
      if (/\.(md|markdown)$/i.test(name)) {
        const stylePath = `${base}/${stem}.style`;
        if (!(await apiExists(stylePath))) await apiWriteFile(stylePath, styleTemplate(stem));
        await apiWriteFile(path, await mdTemplate(stem, `${stem}.style`, base));
      } else if (/\.svg$/i.test(name)) {
        await apiWriteFile(path, SVG_TEMPLATE);
      } else if (/\.style$/i.test(name)) {
        await apiWriteFile(path, styleTemplate(stem));
      } else {
        await apiWriteFile(path, `% ${name} — Ink reference library\n`);
      }
    } catch (err) {
      alert(`create failed: ${String(err)}`);
      return;
    }
    this.cache.delete(base);
    await this.ensure(base);
    this.render();
    this.onPick(path);
  }

  /**
   * 🗀 button: make a folder inside the shown folder. Nested names work
   * (`2027/study` — the API creates parents recursively), and an existing
   * folder is not an error, so this doubles as "refresh after mkdir in a
   * terminal".
   */
  private async newFolder(): Promise<void> {
    await this.makeFolder(this.targetDir());
  }

  private async makeFolder(dir: string): Promise<void> {
    if (!dir) return;
    const asked = prompt(`New folder in ${dir}:`, 'new-folder');
    if (!asked || !asked.trim()) return;
    const path = `${dir}/${asked.trim().replace(/^\/+|\/+$/g, '')}`;
    try {
      await apiMkdir(path);
    } catch (err) {
      alert(`create failed: ${String(err)}`);
      return;
    }
    // re-read the parent so the row appears, and open the new folder
    this.cache.delete(dir);
    await this.ensure(dir);
    this.expanded.add(dir);
    this.expanded.add(path);
    this.cache.delete(path);
    void this.ensure(path).then(() => this.render());
    this.render();
  }

  /**
   * 🗑 menu item: delete a server-side file or folder. Permanent — a file
   * API has no trash — so the confirm names what goes (a folder says how
   * many items ride along when we have its listing), and root folders are
   * refused by the server regardless.
   */
  private async removeEntry(path: string, isDir: boolean): Promise<void> {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const listing = isDir ? this.cache.get(path) : undefined;
    const n = listing instanceof Error || !listing ? -1 : listing.dirs.length + listing.files.length;
    const what = isDir ? `folder ${name}${n > 0 ? ` and its ${n} items` : ''}` : `file ${name}`;
    if (!confirm(`Delete ${what}?\nThis is permanent — there is no trash.`)) return;
    const parent = path.slice(0, path.lastIndexOf('/')) || '/';
    try {
      await apiRemove(path);
    } catch (err) {
      alert(`delete failed: ${String(err)}`);
      return;
    }
    if (this.active === path) this.active = '';
    this.expanded.delete(path);
    // deleting the shown folder (or an ancestor of it): move up instead
    if (this.base === path || this.base.startsWith(path + '/')) {
      await this.setBase(parent);
      return;
    }
    this.cache.delete(parent);
    await this.ensure(parent);
    this.render();
  }

  /**
   * Move/rename: `to` is the full destination path. Relative references
   * inside a moved .md/.style (`![](fig.svg)`, `bibliography: …`) are
   * written against the OLD folder, so the confirm says so — same caveat
   * as `mv` in a shell.
   */
  private async moveEntry(from: string, to: string): Promise<void> {
    const name = from.slice(from.lastIndexOf('/') + 1);
    if (to === from) return;
    const warn = /\.(md|markdown|style)$/i.test(name)
      ? '\nRelative links inside it (figures, bibliography) may need fixing.'
      : '';
    if (!confirm(`Move ${name} to\n  ${to}?${warn}`)) return;
    try {
      await apiMove(from, to);
    } catch (err) {
      alert(`move failed: ${String(err)}`);
      return;
    }
    if (this.active === from) this.active = to; // the ★ follows the file
    const oldParent = from.slice(0, from.lastIndexOf('/')) || '/';
    const newParent = to.slice(0, to.lastIndexOf('/')) || '/';
    this.cache.delete(oldParent);
    this.cache.delete(newParent);
    await this.ensure(oldParent);
    if (this.expanded.has(newParent)) await this.ensure(newParent);
    this.render();
  }

  /** ✂ menu item: destination folder, name kept. */
  private async moveDialog(path: string, label: string): Promise<void> {
    const asked = prompt(`Move ${label} into folder:`, this.targetDir());
    if (!asked || !asked.trim()) return;
    const folder = asked.trim().replace(/\/+$/, '');
    void this.moveEntry(path, `${folder}/${label}`);
  }

  /** ✏ menu item: new name in the same folder. */
  private async renameDialog(path: string, label: string): Promise<void> {
    const asked = prompt(`Rename ${label}:`, label);
    if (!asked || !asked.trim() || asked.trim() === label) return;
    const parent = path.slice(0, path.lastIndexOf('/')) || '';
    void this.moveEntry(path, `${parent}/${asked.trim()}`);
  }

  // right-click menu: make any folder the tree root (no more whole-tree view)
  private menu: HTMLDivElement | null = null;

  private closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
  }

  private showMenu(x: number, y: number, dir: string, label: string, isDir = false): void {
    this.closeMenu();
    const menu = document.createElement('div');
    menu.className = 'fp-menu';
    const item = (text: string, fn: () => void) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.addEventListener('click', () => {
        this.closeMenu();
        fn();
      });
      menu.append(b);
    };
    if (dir !== this.base) item(`⌂ root here — ${label}`, () => void this.setBase(dir));
    if (isDir) item('🗀 new folder inside', () => void this.makeFolder(dir));
    item('✂ move to folder…', () => void this.moveDialog(dir, label));
    item('✏ rename…', () => void this.renameDialog(dir, label));
    item(`🗑 delete ${label}`, () => void this.removeEntry(dir, isDir));
    item('copy path', () => void navigator.clipboard?.writeText(dir).catch(() => {}));
    menu.style.left = `${Math.min(x, window.innerWidth - 220)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - 80)}px`;
    document.body.append(menu);
    this.menu = menu;
  }

  private async ensure(dir: string): Promise<void> {
    this.cache.set(dir, new Error('loading…'));
    try {
      this.cache.set(dir, await listDir(dir));
    } catch (err) {
      this.cache.set(dir, err instanceof Error ? err : new Error(String(err)));
    }
  }

  private toggleDir(dir: string): void {
    if (this.expanded.has(dir)) {
      this.expanded.delete(dir);
      this.render();
      return;
    }
    this.openDir(dir);
  }

  /** Expand (and fetch if needed) — single click. */
  private openDir(dir: string): void {
    this.expanded.add(dir);
    const cached = this.cache.get(dir);
    if (!cached || cached instanceof Error) {
      void this.ensure(dir).then(() => this.render());
    }
    this.render();
  }

  private render(): void {
    this.closeMenu();
    const frag = document.createDocumentFragment();
    this.renderDir(frag, this.base, 0);
    this.treeEl.replaceChildren(frag);
  }

  private renderDir(into: HTMLElement | DocumentFragment, dir: string, depth: number): void {
    const listing = this.cache.get(dir);
    if (listing instanceof Error) {
      if (depth === 0) {
        const e = document.createElement('div');
        e.className = 'fp-err';
        e.textContent = listing.message === 'loading…' ? '…' : listing.message.slice(0, 60);
        into.append(e);
      }
      return;
    }
    if (!listing) return;
    for (const d of listing.dirs) {
      const full = `${listing.path}/${d}`;
      const open = this.expanded.has(full);
      const focused = full === this.focus;
      const row = this.row(`fp-row dir${focused ? ' fp-focus' : ''}`, depth, `${open ? '▾' : '▸'} ${d}`);
      row.title = 'click: open/close + pick for ＋/🗀 · double-click: enter (make root) · right-click: menu';
      row.addEventListener('click', () => {
        this.focus = focused ? '' : full; // click again to un-pick
        this.toggleDir(full);
      });
      row.addEventListener('dblclick', () => void this.setBase(full));
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.showMenu(e.clientX, e.clientY, full, d, true);
      });
      // drop target: a dragged file row lands here (move = reversible, no confirm)
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('fp-drop');
      });
      row.addEventListener('dragleave', () => row.classList.remove('fp-drop'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('fp-drop');
        const src = e.dataTransfer?.getData('text/plain');
        if (!src || src === full || src.startsWith(`${full}/`)) return;
        const srcName = src.slice(src.lastIndexOf('/') + 1);
        void this.moveEntry(src, `${full}/${srcName}`);
      });
      into.append(row);
      if (open) this.renderDir(into, full, depth + 1);
    }
    for (const f of listing.files) {
      const full = `${listing.path}/${f.name}`;
      const active = full === this.active;
      const row = this.row(`fp-row file${active ? ' active' : ''}`, depth, f.name);
      // files hang two chars under their folder (folder rows carry the
      // "▸ " twisty, so without this the names sit LEFT of the folder's)
      row.style.paddingLeft = `${6 + depth * 12 + 14}px`;
      if (active) {
        // ★ marks the file currently open in the editor
        const star = document.createElement('span');
        star.className = 'fp-star';
        star.textContent = '★';
        row.append(star);
      }
      row.title = full;
      row.addEventListener('click', () => {
        this.setActive(full);
        this.onPick(full);
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.showMenu(e.clientX, e.clientY, full, f.name);
      });
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', full);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });
      into.append(row);
    }
  }

  private row(cls: string, depth: number, label: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = cls;
    row.style.paddingLeft = `${6 + depth * 12}px`;
    const lbl = document.createElement('span');
    lbl.className = 'fp-label';
    lbl.textContent = label;
    row.append(lbl);
    return row;
  }
}
