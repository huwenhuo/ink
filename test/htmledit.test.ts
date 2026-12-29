// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { HtmlEdit, buildCss, renderInline, serializeInline, type HtmlStyle } from '../src/surface';
import { listAnchors } from '../src/modules/doc/mdAnchors';
import type { StyleResult } from '../plugins/ink-style';

// The surface declares HtmlStyle itself so the package stands alone; this is
// the drift guard — if parseStyle's result ever stops fitting it, tsc fails
// on this line with a readable message.
const _styleDrift: (r: StyleResult) => HtmlStyle = (r) => r;
void _styleDrift;

const noImg = (): string => '';

function round(s: string): string {
  const host = document.createElement('div');
  host.append(...renderInline(s, noImg));
  return serializeInline(host);
}

describe('inline render/serialize round-trip', () => {
  const cases = [
    'plain text stays plain',
    'a **bold** word',
    'a __bold__ word too',
    'an *em* word and _under_ too',
    'nested **bold with *em* inside**',
    'some `code` here',
    'see [the docs](https://x.io/a_b) ok',
    'cite [@smith2024; @lee23] inline',
    'math $E = mc^2$ inline',
    'label {#fig:x} chip',
    'snake_case_word stays literal',
    '2*3*4 math-ish',
    'unterminated ** bold stays literal',
    '![a fig](figs/a.svg){width=40%}',
    'line one\nline two',
    'a [link with **bold**](u) inside',
  ];
  for (const s of cases) {
    it(`round-trips: ${JSON.stringify(s)}`, () => {
      expect(round(s)).toBe(s);
    });
  }
});

const MD = [
  '---',
  'title: T',
  '---',
  '',
  '# Heading one',
  '',
  'A paragraph with **bold** text.',
  '',
  '![a cap](figs/a.svg){width=50%}',
  '',
  'Second paragraph here.',
  '',
].join('\n');

function makeEdit(): { he: HtmlEdit; splices: [number, number, string][] } {
  const splices: [number, number, string][] = [];
  const he = new HtmlEdit({
    spliceMd: (s, e, t) => splices.push([s, e, t]),
    imgSrc: noImg,
  });
  he.render(MD, listAnchors(MD));
  return { he, splices };
}

function commit(el: HTMLElement): void {
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
}

describe('HtmlEdit blocks', () => {
  it('renders editable blocks and a non-editable figure', () => {
    const { he } = makeEdit();
    expect(he.element.querySelectorAll('.he-edit').length).toBe(3); // heading + 2 paras
    const fig = he.element.querySelector('.he-figure');
    expect(fig).not.toBeNull();
    expect(fig?.getAttribute('contenteditable')).toBeNull();
    expect(he.element.querySelector('.he-h1')?.textContent).toBe('Heading one');
  });

  it('splices an edited paragraph back at its exact md range', () => {
    const { he, splices } = makeEdit();
    const p = he.element.querySelector('.he-para') as HTMLElement;
    p.append(document.createTextNode(' — edited'));
    commit(p);
    expect(splices.length).toBe(1);
    const [s, e, t] = splices[0] as [number, number, string];
    expect(MD.slice(s, e)).toBe('A paragraph with **bold** text.');
    expect(t).toBe('A paragraph with **bold** text. — edited');
  });

  it('keeps markup: editing text does not flatten **bold**', () => {
    const { he, splices } = makeEdit();
    const p = he.element.querySelector('.he-para') as HTMLElement;
    p.append(document.createTextNode(' end'));
    commit(p);
    const [, , t] = splices[0] as [number, number, string];
    expect(t).toContain('**bold**');
  });

  it('shifts later block offsets after a commit (second splice still exact)', () => {
    const { he, splices } = makeEdit();
    const [p1, p2] = Array.from(he.element.querySelectorAll<HTMLElement>('.he-para'));
    p1?.append(document.createTextNode('XXXXX'));
    commit(p1 as HTMLElement);
    p2?.append(document.createTextNode('!'));
    commit(p2 as HTMLElement);
    expect(splices.length).toBe(2);
    const [s2, e2, t2] = splices[1] as [number, number, string];
    // the buffer now contains the first edit; p2's stored range must still
    // cover exactly its own (unshifted-content) block
    const buf = MD.slice(0, splices[0]![0]) + splices[0]![2] + MD.slice(splices[0]![1]);
    // last block keeps the file's trailing newline
    expect(buf.slice(s2, e2)).toBe('Second paragraph here.\n');
    expect(t2).toBe('Second paragraph here.!\n');
  });

  it('serializes headings with their level and skips no-op commits', () => {
    const { he, splices } = makeEdit();
    const h = he.element.querySelector('.he-h1') as HTMLElement;
    commit(h); // unchanged → nothing
    expect(splices.length).toBe(0);
    h.textContent = 'Heading one renamed';
    commit(h);
    expect(splices.length).toBe(1);
    expect(splices[0]![2]).toBe('# Heading one renamed');
  });

  it('floats a side-placed figure (inline braces)', () => {
    const md = MD.replace('{width=50%}', '{#fig:a width=40% placement=right}');
    const he = new HtmlEdit({ spliceMd: () => {}, imgSrc: noImg });
    he.render(md, listAnchors(md));
    const fig = he.element.querySelector('.he-figure') as HTMLElement;
    expect(fig.style.float).toBe('right');
    expect(fig.style.width).toBe('40%');
  });

  it('floats per the .style figure#label rule when braces are silent', () => {
    const he = new HtmlEdit({
      spliceMd: () => {},
      imgSrc: noImg,
      style: () => ({ objectLayouts: { 'fig:a': { at: 'top-right', width: '12cm' } } }),
    });
    const md = MD.replace('{width=50%}', '{#fig:a}');
    he.render(md, listAnchors(md));
    const fig = he.element.querySelector('.he-figure') as HTMLElement;
    expect(fig.style.float).toBe('right');
    expect(fig.style.width).toBe('454px'); // 12 cm at 96 dpi
  });

  it('renders an unplaced figure at its declared width, not floated', () => {
    const { he } = makeEdit();
    const fig = he.element.querySelector('.he-figure') as HTMLElement;
    expect(fig.style.float).toBe('');
    expect(fig.style.width).toBe('50%'); // MD says {width=50%}
    expect(fig.classList.contains('he-figw')).toBe(true);
  });

  it('Enter-created divs serialize back as newlines', () => {
    const { he, splices } = makeEdit();
    const p = he.element.querySelector('.he-para') as HTMLElement;
    p.innerHTML = '';
    const d1 = document.createElement('div');
    d1.textContent = 'first line';
    const d2 = document.createElement('div');
    d2.textContent = 'second line';
    p.append(d1, d2);
    commit(p);
    expect(splices[0]![2]).toBe('first line\nsecond line');
  });
});

describe('buildCss (.style → scoped CSS)', () => {
  it('maps text size/font to the page column but ignores paper and margin', () => {
    const css = buildCss({
      styles: { text: { size: '10pt', font: 'Yale 2024' } },
      page: { size: 'a4', margin: '1in, 0.8in' },
    });
    expect(css).toContain('.he-page {');
    expect(css).toContain('font-size: 10pt');
    expect(css).toContain('font-family: "Yale 2024", Georgia, serif');
    // the edit column is compact on purpose: real margins belong to page|pdf
    expect(css).not.toContain('padding');
    expect(css).not.toContain('794px');
  });

  it('merges heading base with the level override', () => {
    const css = buildCss({
      styles: { heading: { font: 'Yale 2024' }, 'heading.level-2': { size: '13pt' } },
    });
    expect(css).toContain('.doc-edit .he-h2 { font-size: 13pt; font-family: "Yale 2024", Georgia, serif }');
  });

  it('is empty-safe with no style', () => {
    expect(buildCss({})).toContain('.he-page {');
  });
});

describe('page breaks', () => {
  it('splits blocks across page columns and stamps footers', () => {
    const he = new HtmlEdit({ spliceMd: () => {}, imgSrc: noImg });
    // heading+para on page 1, figure+para spill to page 2
    he.render(MD, listAnchors(MD), { pages: new Map([[0, 1], [1, 1], [2, 2], [3, 2]]), pageCount: 2 });
    const pages = he.element.querySelectorAll('.he-page');
    expect(pages.length).toBe(2);
    const nums = Array.from(he.element.querySelectorAll('.he-pgnum')).map((n) => n.textContent);
    expect(nums).toEqual(['page 1 / 2', 'page 2 / 2']);
  });

  it('marks footers stale when the buffer moved past the compile', () => {
    const he = new HtmlEdit({ spliceMd: () => {}, imgSrc: noImg });
    he.render(MD, listAnchors(MD), { pages: new Map([[0, 1], [1, 2]]), pageCount: 2, stale: true });
    const foot = he.element.querySelector('.he-pgnum') as HTMLElement;
    expect(foot.dataset.stale).toBe('1');
  });

  it('stays one continuous column with no page data', () => {
    const { he } = makeEdit();
    expect(he.element.querySelectorAll('.he-page').length).toBe(1);
    expect(he.element.querySelector('.he-pgnum')).toBeNull();
  });
});
