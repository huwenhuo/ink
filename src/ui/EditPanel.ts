import type { Selection } from '../core/edit/Selection';

/**
 * Right-hand edit panel: shows properties of the current selection now;
 * becomes the dock for module panels (style controls M2, text M3,
 * images, refs) as they arrive.
 */

export class EditPanel {
  private root: HTMLElement;
  private body: HTMLDivElement;

  constructor(panel: HTMLElement, selection: Selection) {
    this.root = panel;
    const title = document.createElement('div');
    title.className = 'panel-title';
    title.textContent = 'Edit';
    this.body = document.createElement('div');
    this.root.append(title, this.body);
    selection.on('change', () => this.render(selection));
    this.render(selection);
  }

  private render(selection: Selection): void {
    this.body.replaceChildren();
    const els = selection.elements;
    if (els.length === 0) {
      this.body.append(this.empty('Nothing selected'));
      return;
    }
    if (els.length > 1) {
      this.body.append(this.row('selected', `${els.length} elements`));
      const tags = new Map<string, number>();
      for (const el of els) tags.set(el.tagName, (tags.get(el.tagName) ?? 0) + 1);
      for (const [tag, n] of tags) this.body.append(this.row(tag, String(n)));
      return;
    }
    const el = els[0];
    this.body.append(this.row('tag', el.tagName));
    const id = el.getAttribute('id');
    if (id) this.body.append(this.row('id', id));
    const tf = el.getAttribute('transform');
    if (tf) this.body.append(this.row('transform', tf));

    const cs = getComputedStyle(el);
    const shown: [string, string | null][] = [
      ['fill', cs.getPropertyValue('fill')],
      ['stroke', cs.getPropertyValue('stroke')],
      ['stroke-width', cs.getPropertyValue('stroke-width')],
      ['opacity', cs.getPropertyValue('opacity')],
    ];
    if (el.tagName === 'text' || el.tagName === 'tspan') {
      shown.push(['font', `${cs.fontFamily} ${cs.fontSize}`]);
      shown.push(['weight', cs.fontWeight]);
    }
    for (const [key, value] of shown) {
      if (value && value !== 'none' && value !== '') this.body.append(this.row(key, value));
    }
  }

  private row(key: string, value: string): HTMLElement {
    const div = document.createElement('div');
    div.className = 'prop-row';
    const k = document.createElement('span');
    k.className = 'prop-key';
    k.textContent = key;
    const v = document.createElement('span');
    v.className = 'prop-val';
    v.textContent = value;
    v.title = value;
    div.append(k, v);
    return div;
  }

  private empty(text: string): HTMLElement {
    const div = document.createElement('div');
    div.className = 'panel-empty';
    div.textContent = text;
    return div;
  }
}
