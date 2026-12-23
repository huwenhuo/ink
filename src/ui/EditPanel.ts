import { apiFontFamilies } from '../core/doc/FileLink';
import type { DocumentModel } from '../core/doc/DocumentModel';
import type { Selection } from '../core/edit/Selection';
import type { History } from '../core/history/History';
import { snapshotTransaction } from '../core/history/snapshots';
import { effective, setStyle, type StyleProp } from '../core/style/styleModel';

/**
 * Right-hand edit panel: read-only identity/geometry of the selection plus
 * editable style controls. Style edits write inline styles (which override
 * ggplot's class-based styling) inside one undo entry each.
 */

const FONT_CHOICES = [
  '', 'sans', 'serif', 'Arial', 'Helvetica', 'Georgia', 'Times New Roman',
  'Courier New', 'DejaVu Sans', 'Verdana',
];

export interface EditPanelDeps {
  doc: DocumentModel;
  history: History;
  onDocChanged: () => void;
}

export class EditPanel {
  private body: HTMLDivElement;
  private customFonts: string[] = [];

  constructor(panel: HTMLElement, private selection: Selection, private deps: EditPanelDeps) {
    const title = document.createElement('div');
    title.className = 'panel-title';
    title.textContent = 'Edit';
    this.body = document.createElement('div');
    panel.append(title, this.body);
    selection.on('change', () => this.render());
    void apiFontFamilies().then((fs) => {
      this.customFonts = fs;
      this.render();
    });
    this.render();
  }

  private render(): void {
    this.body.replaceChildren();
    const els = this.selection.elements;
    if (els.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty';
      empty.textContent = 'Nothing selected';
      this.body.append(empty);
      return;
    }

    this.body.append(this.infoRow('selected', String(els.length)));
    const el = els[0];
    this.body.append(this.infoRow('tag', el.tagName));
    const id = el.getAttribute('id');
    if (id) this.body.append(this.infoRow('id', id));
    const tf = el.getAttribute('transform');
    if (tf) this.body.append(this.infoRow('transform', tf));

    const hr = document.createElement('hr');
    hr.style.border = 'none';
    hr.style.borderTop = '1px solid #3a3e45';
    hr.style.margin = '8px 0';
    this.body.append(hr);

    this.colorRow('fill', 'fill');
    this.colorRow('stroke', 'stroke');
    this.numberRow('stroke-width', 'width', 0.25, 0.1, 200);
    this.textRow('stroke-dasharray', 'dash');
    this.rangeRow('opacity', 'opacity', 0, 1, 0.05);

    const hasText = els.some((e) => e.tagName === 'text' || e.tagName === 'tspan');
    if (hasText) {
      this.fontRow();
      this.numberRow('font-size', 'size', 1, 0.5, 200);
      this.toggleRow('font-weight', 'bold', '700', 'normal');
      this.toggleRow('font-style', 'italic', 'italic', 'normal');
      this.toggleRow('text-decoration', 'underline', 'underline', 'none');
    }
  }

  private apply(prop: StyleProp, value: string | null, label: string): void {
    const svg = this.deps.doc.svg;
    if (!svg) return;
    const done = snapshotTransaction(this.deps.history, svg, label);
    setStyle(this.selection.elements, prop, value);
    done();
    this.deps.onDocChanged();
  }

  private colorRow(prop: 'fill' | 'stroke', label: string): void {
    const row = this.rowShell(label);
    const color = document.createElement('input');
    color.type = 'color';
    color.className = 'ctl';
    color.value = toHex(effective(this.selection.elements, prop));
    color.addEventListener('change', () => this.apply(prop, color.value, `set ${label}`));
    const none = smallButton('none', () => this.apply(prop, 'none', `set ${label}`));
    const clear = smallButton('auto', () => this.apply(prop, null, `clear ${label}`));
    row.append(color, none, clear);
  }

  private numberRow(prop: StyleProp, label: string, step: number, min: number, max: number): void {
    const row = this.rowShell(label);
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'ctl ctl-num';
    input.step = String(step);
    input.min = String(min);
    input.max = String(max);
    const cur = parseFloat(effective(this.selection.elements, prop));
    if (Number.isFinite(cur)) input.value = String(cur);
    input.addEventListener('change', () => {
      if (input.value !== '') this.apply(prop, input.value, `set ${label}`);
    });
    row.append(input);
  }

  private textRow(prop: StyleProp, label: string): void {
    const row = this.rowShell(label);
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ctl';
    input.placeholder = 'e.g. 4 2';
    const cur = effective(this.selection.elements, prop);
    if (cur && cur !== 'none') input.value = cur;
    input.addEventListener('change', () =>
      this.apply(prop, input.value.trim() === '' ? null : input.value.trim(), `set ${label}`),
    );
    row.append(input);
  }

  private rangeRow(prop: StyleProp, label: string, min: number, max: number, step: number): void {
    const row = this.rowShell(label);
    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'ctl';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    const cur = parseFloat(effective(this.selection.elements, prop));
    input.value = String(Number.isFinite(cur) ? cur : 1);
    input.addEventListener('change', () => this.apply(prop, input.value, `set ${label}`));
    row.append(input);
  }

  private fontRow(): void {
    const row = this.rowShell('font');
    const select = document.createElement('select');
    select.className = 'ctl';
    const current = effective(this.selection.elements, 'font-family').replace(/["']/g, '');
    const choices = [...FONT_CHOICES, ...this.customFonts.filter((f) => !FONT_CHOICES.includes(f))];
    for (const f of choices) {
      const opt = document.createElement('option');
      opt.value = f;
      opt.textContent = f === '' ? '(document)' : f;
      if (current.toLowerCase().startsWith(f.toLowerCase()) && f !== '') opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () =>
      this.apply('font-family', select.value || null, 'set font'),
    );
    row.append(select);
  }

  private toggleRow(prop: StyleProp, label: string, on: string, off: string): void {
    const row = this.rowShell(label);
    const cur = effective(this.selection.elements, prop);
    const isOn =
      (prop === 'font-weight' && (cur === 'bold' || Number(cur) >= 600)) ||
      (prop !== 'font-weight' && cur.includes(on));
    const btn = smallButton(isOn ? `${label}: on` : `${label}: off`, () => {
      const now = effective(this.selection.elements, prop);
      const currentlyOn =
        (prop === 'font-weight' && (now === 'bold' || Number(now) >= 600)) ||
        (prop !== 'font-weight' && now.includes(on));
      this.apply(prop, currentlyOn ? off : on, `toggle ${label}`);
    });
    row.append(btn);
  }

  private rowShell(label: string): HTMLElement {
    const div = document.createElement('div');
    div.className = 'prop-row';
    const k = document.createElement('span');
    k.className = 'prop-key';
    k.textContent = label;
    const v = document.createElement('span');
    v.className = 'ctl-group';
    div.append(k, v);
    this.body.append(div);
    return v;
  }

  private infoRow(key: string, value: string): HTMLElement {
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
}

function smallButton(text: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ctl ctl-btn';
  btn.textContent = text;
  btn.addEventListener('click', onClick);
  return btn;
}

/** #rgb / rgb() / named -> #rrggbb for <input type=color>. */
function toHex(value: string): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  if (/^#[0-9a-f]{3}$/i.test(value)) {
    return '#' + value.slice(1).split('').map((c) => c + c).join('');
  }
  const m = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(value);
  if (m) {
    return (
      '#' +
      [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join('')
    );
  }
  return '#000000';
}
