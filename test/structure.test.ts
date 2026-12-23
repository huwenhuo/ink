// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { Selection } from '../src/core/edit/Selection';
import {
  deleteSelection,
  duplicateSelection,
  groupSelection,
  ungroupSelection,
  type StructureCtx,
} from '../src/core/edit/structure';
import { History } from '../src/core/history/History';
import { snapshotTransaction } from '../src/core/history/snapshots';

const SVG_NS = 'http://www.w3.org/2000/svg';

let svg: SVGSVGElement;
let selection: Selection;
let history: History;
let ctx: StructureCtx;

beforeEach(() => {
  document.body.innerHTML = '';
  svg = document.createElementNS(SVG_NS, 'svg');
  svg.innerHTML =
    '<g id="layer"><rect id="a" x="0"/><rect id="b" x="10"/><rect id="c" x="20"/></g>';
  document.body.append(svg);
  selection = new Selection();
  history = new History(25);
  ctx = { svg, selection, history, onDocChanged: () => {} };
});

const byId = (id: string) => svg.querySelector(`#${id}`)!;

describe('snapshot undo', () => {
  it('undo restores innerHTML and redo re-applies', () => {
    const commit = snapshotTransaction(history, svg, 'test');
    byId('b').remove();
    commit();
    expect(svg.querySelector('#b')).toBeNull();
    history.undo();
    expect(byId('b')).not.toBeNull();
    history.redo();
    expect(svg.querySelector('#b')).toBeNull();
  });

  it('no entry when nothing changed', () => {
    const commit = snapshotTransaction(history, svg, 'noop');
    commit();
    expect(history.canUndo).toBe(false);
  });

  it('caps at maxEntries', () => {
    const small = new History(3);
    for (let i = 0; i < 10; i++) {
      const commit = snapshotTransaction(small, svg, `op${i}`);
      byId('a').setAttribute('x', String(i)); // innerHTML changes -> entry recorded
      commit();
    }
    let count = 0;
    while (small.undo() !== null) count++;
    expect(count).toBe(3);
  });
});

describe('structure edits', () => {
  it('delete removes and undo restores', () => {
    selection.set([byId('b')]);
    deleteSelection(ctx);
    expect(svg.querySelector('#b')).toBeNull();
    history.undo();
    expect(byId('b')).not.toBeNull();
  });

  it('duplicate clones with offset and selects clones', () => {
    selection.set([byId('a')]);
    duplicateSelection(ctx);
    expect(svg.querySelectorAll('rect').length).toBe(4);
    expect(selection.primary!.getAttribute('transform')).toBe('translate(8 8)');
    expect(selection.primary!.getAttribute('id')).toBe('a'); // cloneNode preserves attributes
  });

  it('group wraps selection in a new g; ungroup unwraps', () => {
    selection.set([byId('a'), byId('b')]);
    groupSelection(ctx);
    const g = selection.primary!;
    expect(g.tagName).toBe('g');
    expect(g.children.length).toBe(2);
    expect(byId('layer').contains(g)).toBe(true);
    ungroupSelection(ctx);
    expect(byId('a').parentElement!.id).toBe('layer');
    expect(byId('b').parentElement!.id).toBe('layer');
  });

  it('undo of group restores original structure', () => {
    selection.set([byId('a'), byId('b')]);
    groupSelection(ctx);
    history.undo();
    expect(byId('a').parentElement!.id).toBe('layer');
  });
});
