import type { DocumentModel } from '../../core/doc/DocumentModel';
import type { History } from '../../core/history/History';
import { snapshotTransaction } from '../../core/history/snapshots';
import type { Selection } from '../../core/edit/Selection';
import type { Stage } from '../../core/view/Stage';
import type { Viewport } from '../../core/view/Viewport';
import { stageToUser } from '../../core/view/coords';

/**
 * Text module: double-click a <text> to retype it in place (HTML overlay
 * editor — no foreignObject, nothing ever written into the doc except the
 * text itself), and a "T" mode to drop new text (panel letters). Multi-line
 * edits become one <tspan> per line; per-tspan rich styling is collapsed
 * (svglite titles share styling; documented v1 shortcut).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface TextModuleDeps {
  doc: DocumentModel;
  stage: Stage;
  viewport: Viewport;
  selection: Selection;
  history: History;
  onDocChanged: () => void;
  status: (text: string) => void;
}

export class TextModule {
  private editor: HTMLTextAreaElement | null = null;
  private editTarget: SVGTextElement | null = null;
  private editOriginal = '';
  private addMode = false;
  private pendingCommit: ((commit?: boolean) => void) | null = null;

  constructor(private deps: TextModuleDeps) {
    deps.viewport.on('change', () => this.positionEditor());
  }

  /** dblclick handler: open the inline editor when a <text> was hit. */
  handleDblClick(e: MouseEvent): boolean {
    const textEl = this.resolveText(e.target as Element | null);
    if (!textEl) return false;
    e.preventDefault();
    this.beginEdit(textEl, 'edit text');
    return true;
  }

  /** "T" toolbar / `text` command: next canvas click places new text. */
  enterAddMode(): void {
    this.addMode = true;
    this.deps.stage.root.style.cursor = 'crosshair';
    this.deps.status('Click where the text should start (Esc cancels)');
  }

  /** App routes pointerdown here first while in add mode. */
  tryPlaceText(e: PointerEvent): boolean {
    if (!this.addMode || !this.deps.doc.svg) return false;
    e.preventDefault(); // stop the click's default focus from stealing it back
    this.addMode = false;
    this.deps.stage.root.style.cursor = '';
    const svg = this.deps.doc.svg;
    const p = stageToUser(
      this.deps.stage.stagePointFrom(e.clientX, e.clientY),
      this.deps.viewport.state,
      this.deps.doc.viewBox!,
      this.deps.doc.sizePx!,
    );
    const commit = snapshotTransaction(this.deps.history, svg, 'add text');
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(+p.x.toFixed(2)));
    text.setAttribute('y', String(+p.y.toFixed(2)));
    text.setAttribute('font-size', '14');
    text.setAttribute('fill', '#000000');
    text.textContent = 'T';
    svg.append(text);
    this.deps.selection.set([text]);
    this.deps.onDocChanged();
    this.pendingCommit = commit;
    this.beginEdit(text, '', true);
    return true;
  }

  cancelAddMode(): void {
    this.addMode = false;
    this.deps.stage.root.style.cursor = '';
  }

  private resolveText(el: Element | null): SVGTextElement | null {
    let cur: Element | null = el;
    while (cur && cur.tagName !== 'text') cur = cur.parentElement;
    return (cur as SVGTextElement | null) ?? null;
  }

  private beginEdit(target: SVGTextElement, label: string, isNew = false): void {
    this.closeEditor(false);
    this.editTarget = target;
    this.editOriginal = readText(target);
    if (!isNew && label) {
      this.pendingCommit = snapshotTransaction(this.deps.history, this.deps.doc.svg!, label);
    }

    const editor = document.createElement('textarea');
    editor.className = 'text-editor';
    editor.rows = Math.max(1, this.editOriginal.split('\n').length);
    editor.value = this.editOriginal;
    editor.spellcheck = false;
    this.editor = editor;
    // inside the content box, not the scroll port: positionEditor() places it
    // with stage coordinates, which are box-relative
    this.deps.stage.root.append(editor);
    this.positionEditor();

    // Focus after the browser finishes the click's default actions, or the
    // canvas steals focus straight back and blur closes the editor instantly.
    const openedAt = performance.now();
    requestAnimationFrame(() => {
      if (this.editor === editor) {
        editor.focus();
        editor.select();
      }
    });
    editor.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keys here must not reach editor shortcuts
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.closeEditor(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeEditor(false);
      }
    });
    editor.addEventListener('blur', () => {
      if (performance.now() - openedAt < 250) {
        editor.focus(); // focus-steal bounce right after opening: hold on
        return;
      }
      this.closeEditor(true);
    });
  }

  private positionEditor(): void {
    if (!this.editor || !this.editTarget) return;
    const el = this.editTarget;
    const stageRect = this.deps.stage.root.getBoundingClientRect();
    let box: DOMRect;
    try {
      const b = el.getBBox();
      const ctm = el.getScreenCTM();
      if (!ctm) return;
      const pts = [
        new DOMPoint(b.x, b.y),
        new DOMPoint(b.x + b.width, b.y),
        new DOMPoint(b.x + b.width, b.y + b.height),
        new DOMPoint(b.x, b.y + b.height),
      ].map((p) => p.matrixTransform(ctm));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      box = new DOMRect(
        Math.min(...xs) - stageRect.left,
        Math.min(...ys) - stageRect.top,
        Math.max(...xs) - Math.min(...xs),
        Math.max(...ys) - Math.min(...ys),
      );
    } catch {
      return;
    }
    const cs = getComputedStyle(el);
    const scale = this.deps.viewport.state.scale;
    const ed = this.editor;
    ed.style.left = `${box.left - 4}px`;
    ed.style.top = `${box.top - 3}px`;
    ed.style.width = `${Math.max(box.width + 24, 140)}px`;
    ed.style.minHeight = `${Math.max(box.height + 6, 24)}px`;
    ed.style.fontFamily = cs.fontFamily;
    ed.style.fontSize = `${parseFloat(cs.fontSize) * scale}px`;
    ed.style.fontWeight = cs.fontWeight;
    ed.style.fontStyle = cs.fontStyle;
    ed.style.color = cs.fill;
    const anchor = el.getAttribute('text-anchor') ?? 'start';
    ed.style.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
  }

  private closeEditor(commit: boolean): void {
    if (!this.editor) return;
    const editor = this.editor;
    const target = this.editTarget;
    const original = this.editOriginal;
    const pending = this.pendingCommit;
    this.editor = null;
    this.editTarget = null;
    this.pendingCommit = null;
    editor.remove();
    if (!target || !target.isConnected) {
      pending?.(false);
      return;
    }
    const value = editor.value.replace(/\n$/, '');
    if (!commit || value === original) {
      pending?.(false);
      if (!commit) this.deps.onDocChanged();
      return;
    }
    writeText(target, value);
    pending?.(true);
    this.deps.onDocChanged();
  }
}

/** Flatten a <text> to editable lines (tspans -> lines). */
export function readText(textEl: SVGTextElement): string {
  const tspans = Array.from(textEl.children).filter((c) => c.tagName === 'tspan');
  if (tspans.length === 0) return textEl.textContent ?? '';
  return tspans.map((t) => t.textContent ?? '').join('\n');
}

/** Write lines back; multi-line becomes tspans sharing x with dy steps. */
export function writeText(textEl: SVGTextElement, value: string): void {
  const lines = value.split('\n');
  const tspans = Array.from(textEl.children).filter((c) => c.tagName === 'tspan');

  if (lines.length === 1 && tspans.length <= 1) {
    if (tspans.length === 1) tspans[0].textContent = lines[0];
    else textEl.textContent = lines[0];
    return;
  }

  const first = tspans[0] as SVGTSpanElement | undefined;
  const x = first?.getAttribute('x') ?? textEl.getAttribute('x') ?? '0';
  const y = first?.getAttribute('y') ?? textEl.getAttribute('y') ?? '0';
  const dy = medianDy(tspans);
  const firstAttrs = first
    ? Array.from(first.attributes).filter((a) => a.name !== 'x' && a.name !== 'y' && a.name !== 'dy')
    : [];

  textEl.replaceChildren();
  lines.forEach((line, i) => {
    const ts = document.createElementNS(SVG_NS, 'tspan');
    ts.setAttribute('x', x);
    if (i === 0) {
      ts.setAttribute('y', y);
      for (const a of firstAttrs) ts.setAttribute(a.name, a.value);
    } else {
      ts.setAttribute('dy', dy);
    }
    ts.textContent = line;
    textEl.append(ts);
  });
}

function medianDy(tspans: Element[]): string {
  const values = tspans
    .map((t) => t.getAttribute('dy'))
    .filter((d): d is string => !!d && !d.endsWith('%'))
    .map((d) => parseFloat(d))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (values.length === 0) return '1.2em';
  const mid = values[Math.floor(values.length / 2)];
  return String(+mid.toFixed(3));
}
