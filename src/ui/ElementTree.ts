import type { Selection } from '../core/edit/Selection';

/**
 * Lazy element tree: rows render only for expanded ancestors, so a 20k
 * element document costs nothing until a layer is opened. Two-way synced
 * with Selection.
 */

export class ElementTree {
  private root: HTMLDivElement;
  private list: HTMLUListElement;
  private svg: SVGSVGElement | null = null;
  private expanded = new WeakMap<Element, boolean>();
  private rowByEl = new WeakMap<Element, HTMLLIElement>();

  constructor(panel: HTMLElement, private selection: Selection) {
    this.root = document.createElement('div');
    this.root.className = 'tree-panel';
    const title = document.createElement('div');
    title.className = 'tree-title';
    title.textContent = 'Elements';
    this.list = document.createElement('ul');
    this.root.append(title, this.list);
    panel.append(this.root);

    selection.on('change', () => this.highlight());
  }

  setDocument(svg: SVGSVGElement | null): void {
    this.svg = svg;
    this.list.replaceChildren();
    if (!svg) return;
    this.expanded.set(svg, true);
    this.render();
    this.highlight();
  }

  refresh(): void {
    this.render();
    this.highlight();
  }

  private render(): void {
    if (!this.svg || !this.svg.isConnected) {
      this.list.replaceChildren();
      return;
    }
    this.rowByEl = new WeakMap();
    this.list.replaceChildren(...this.buildLevel(this.svg));
  }

  private buildLevel(el: Element): HTMLLIElement[] {
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'tree-row';
    const kids = Array.from(el.children).filter((c) => c.tagName !== 'defs' && c.tagName !== 'style');
    const expandable = kids.length > 0;
    const isOpen = this.expanded.get(el) ?? false;

    const twisty = document.createElement('span');
    twisty.className = 'tree-twisty';
    twisty.textContent = expandable ? (isOpen ? '▾' : '▸') : '·';
    const label = document.createElement('span');
    label.className = 'tree-label';
    label.textContent = describe(el);
    row.append(twisty, label);
    li.append(row);
    this.rowByEl.set(el, li);

    row.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === twisty && expandable) {
        this.expanded.set(el, !isOpen);
        this.render();
        return;
      }
      if (el.tagName === 'svg') return;
      if ((e as MouseEvent).ctrlKey || (e as MouseEvent).metaKey) this.selection.toggle(el);
      else this.selection.set([el]);
    });

    if (expandable && isOpen) {
      const ul = document.createElement('ul');
      for (const kid of kids) ul.append(...this.buildLevel(kid));
      li.append(ul);
    }
    return [li];
  }

  private highlight(): void {
    this.list.querySelectorAll('.tree-row.selected').forEach((n) => n.classList.remove('selected'));
    for (const el of this.selection.elements) {
      this.rowByEl.get(el)?.querySelector('.tree-row')?.classList.add('selected');
    }
  }
}

function describe(el: Element): string {
  const id = el.getAttribute('id');
  const cls = el.getAttribute('class');
  let text = el.tagName;
  if (id) text += `#${id}`;
  else if (cls) text += `.${cls.split(/\s+/)[0]}`;
  if (el.tagName === 'text') {
    const t = el.textContent?.trim().slice(0, 24);
    if (t) text += ` “${t}”`;
  }
  return text;
}
