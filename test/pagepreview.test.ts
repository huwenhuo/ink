// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PagePreview, type PageAction, type ParaData } from '../src/modules/doc/PagePreview';

const PAGES = [{ path: '/p1.png', w: 612, h: 792 }];
const PARAS: ParaData[] = [
  { i: 0, kind: 'para', start: 20, end: 60, rects: [{ page: 1, x: 70, y: 100, w: 400, h: 40 }] },
  { i: 1, kind: 'figure', start: 62, end: 90, rects: [{ page: 1, x: 70, y: 200, w: 200, h: 150 }], src: 'a.png' },
];

function build(opts: { text?: string | null } = {}) {
  const picks: ParaData[] = [];
  const acts: [PageAction, ParaData][] = [];
  const commits: [ParaData, string][] = [];
  const text = opts.text === undefined ? 'Second paragraph.' : opts.text;
  const pv = new PagePreview(
    (p) => picks.push(p),
    (a, p) => acts.push([a, p]),
    (p) => (p.kind === 'figure' ? null : text),
    (p, t) => commits.push([p, t]),
  );
  pv.setData(PAGES, PARAS, 1);
  return { pv, picks, acts, commits };
}

const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const dbl = (el: Element) => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

describe('PagePreview P2a gestures', () => {
  it('clicking a paragraph rings it and shows the bar', () => {
    const { pv, picks } = build();
    const rect = pv.element.querySelector<HTMLElement>('.pv-rect[data-i="0"]');
    expect(rect).toBeTruthy();
    click(rect!);
    expect(picks).toHaveLength(1); // the P1 pick-to-source still fires
    expect(rect!.classList.contains('pv-sel')).toBe(true);
    const bar = pv.element.querySelector<HTMLElement>('.pv-bar');
    expect(bar && !bar.hidden).toBe(true);
  });

  it('bar buttons report the action for the selected block', () => {
    const { pv, acts } = build();
    click(pv.element.querySelector('.pv-rect[data-i="1"]')!);
    const del = [...pv.element.querySelectorAll('.pv-bar button')].find((b) => b.textContent === '⌫');
    click(del!);
    expect(acts).toEqual([['del', PARAS[1]]]);
  });

  it('clicking empty page space clears the ring', () => {
    const { pv } = build();
    const rect = pv.element.querySelector('.pv-rect[data-i="0"]')!;
    click(rect);
    expect(rect.classList.contains('pv-sel')).toBe(true);
    click(pv.element.querySelector('.pv-page')!);
    expect(rect.classList.contains('pv-sel')).toBe(false);
  });

  it('a re-render (setData) drops the stale selection', () => {
    const { pv } = build();
    click(pv.element.querySelector('.pv-rect[data-i="0"]')!);
    pv.setData(PAGES, PARAS, 2);
    // the bar lived inside the old page divs — replaceChildren detaches it
    expect(pv.element.querySelector('.pv-bar')).toBeNull();
    expect(pv.element.querySelectorAll('.pv-sel')).toHaveLength(0);
  });
});

describe('PagePreview P2b page editor', () => {
  it('dbl-click opens a textarea prefilled with the block md; blur commits the edit', () => {
    const { pv, commits } = build();
    dbl(pv.element.querySelector('.pv-rect[data-i="0"]')!);
    const ta = pv.element.querySelector<HTMLTextAreaElement>('.pv-edit');
    expect(ta?.value).toBe('Second paragraph.');
    ta!.value = 'Second paragraph, rewritten.';
    ta!.dispatchEvent(new FocusEvent('blur'));
    expect(commits).toHaveLength(1);
    expect(commits[0][1]).toBe('Second paragraph, rewritten.');
    expect(pv.element.querySelector('.pv-edit')).toBeNull();
  });

  it('Ctrl+Enter commits; Escape abandons; unchanged text commits nothing', () => {
    const { pv, commits } = build();
    const rect = pv.element.querySelector('.pv-rect[data-i="0"]')!;
    dbl(rect);
    let ta = pv.element.querySelector<HTMLTextAreaElement>('.pv-edit')!;
    ta.value = 'Rewritten.';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    expect(commits.pop()?.[1]).toBe('Rewritten.'); // Ctrl+Enter commits
    expect(pv.element.querySelector('.pv-edit')).toBeNull();
    dbl(rect);
    ta = pv.element.querySelector<HTMLTextAreaElement>('.pv-edit')!;
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(pv.element.querySelector('.pv-edit')).toBeNull();
    expect(commits).toHaveLength(0);
    dbl(rect);
    ta = pv.element.querySelector<HTMLTextAreaElement>('.pv-edit')!;
    ta.dispatchEvent(new FocusEvent('blur')); // untouched
    expect(commits).toHaveLength(0);
  });

  it('figures and refused guards open nothing', () => {
    const { pv } = build();
    dbl(pv.element.querySelector('.pv-rect[data-i="1"]')!);
    expect(pv.element.querySelector('.pv-edit')).toBeNull();
    const g = build({ text: null });
    dbl(g.pv.element.querySelector('.pv-rect[data-i="0"]')!);
    expect(g.pv.element.querySelector('.pv-edit')).toBeNull();
  });

  it('a re-render closes an open editor without committing', () => {
    const { pv, commits } = build();
    dbl(pv.element.querySelector('.pv-rect[data-i="0"]')!);
    const ta = pv.element.querySelector<HTMLTextAreaElement>('.pv-edit')!;
    ta.value = 'gone';
    pv.setData(PAGES, PARAS, 2);
    expect(pv.element.querySelector('.pv-edit')).toBeNull();
    expect(commits).toHaveLength(0);
  });
});
