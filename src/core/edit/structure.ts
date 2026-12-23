import type { History } from '../history/History';
import { snapshotTransaction } from '../history/snapshots';
import type { Selection } from './Selection';
import { prependTokens } from './transforms';

/**
 * Structural edits: delete / duplicate / z-order / group / ungroup.
 * All DOM surgery is wrapped in one snapshot history entry and reported
 * through onDocChanged so the bbox index, tree, and overlay refresh.
 */

export interface StructureCtx {
  svg: SVGSVGElement;
  selection: Selection;
  history: History;
  onDocChanged: () => void;
}

function edit(ctx: StructureCtx, label: string, fn: () => void): void {
  const commit = snapshotTransaction(ctx.history, ctx.svg, label);
  fn();
  commit();
  ctx.selection.prune((el) => el.isConnected);
  ctx.onDocChanged();
}

export function deleteSelection(ctx: StructureCtx): void {
  if (ctx.selection.size === 0) return;
  edit(ctx, 'delete', () => {
    for (const el of ctx.selection.elements) el.remove();
  });
}

export function duplicateSelection(ctx: StructureCtx): void {
  if (ctx.selection.size === 0) return;
  edit(ctx, 'duplicate', () => {
    const clones: Element[] = [];
    for (const el of ctx.selection.elements) {
      const clone = el.cloneNode(true) as Element;
      prependTokens(clone, 'translate(8 8)');
      el.parentElement?.insertBefore(clone, el.nextSibling);
      clones.push(clone);
    }
    ctx.selection.set(clones);
  });
}

export function raiseSelection(ctx: StructureCtx): void {
  edit(ctx, 'raise', () => {
    for (const el of [...ctx.selection.elements].reverse()) {
      const parent = el.parentElement;
      if (!parent || !el.nextSibling) continue;
      parent.insertBefore(el, el.nextSibling.nextSibling);
    }
  });
}

export function lowerSelection(ctx: StructureCtx): void {
  edit(ctx, 'lower', () => {
    for (const el of ctx.selection.elements) {
      const parent = el.parentElement;
      if (!parent) continue;
      const prev = el.previousElementSibling;
      if (!prev) continue;
      parent.insertBefore(el, prev);
    }
  });
}

/** Wrap selection in a new <g> inside the primary element's parent. */
export function groupSelection(ctx: StructureCtx): void {
  const els = [...ctx.selection.elements];
  if (els.length === 0) return;
  edit(ctx, 'group', () => {
    const parent = els[0].parentElement ?? ctx.svg;
    const g = ctx.svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
    const first = els.reduce(
      (best, el) => (el.parentElement === parent && (best === null || indexIn(el) < indexIn(best)) ? el : best),
      null as Element | null,
    );
    if (first?.parentElement === parent) parent.insertBefore(g, first);
    else parent.append(g);
    for (const el of els) g.append(el);
    ctx.selection.set([g]);
  });
}

export function ungroupSelection(ctx: StructureCtx): void {
  const groups = ctx.selection.elements.filter((el) => el.tagName === 'g');
  if (groups.length === 0) return;
  edit(ctx, 'ungroup', () => {
    const children: Element[] = [];
    for (const g of groups) {
      for (const child of Array.from(g.children)) {
        children.push(child);
        g.parentElement?.insertBefore(child, g);
      }
      g.remove();
    }
    ctx.selection.set(children);
  });
}

function indexIn(el: Element): number {
  return Array.from(el.parentElement?.children ?? []).indexOf(el);
}
