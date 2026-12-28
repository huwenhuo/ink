// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { HtmlEdit, renderInline, serializeInline } from '../src/modules/doc/HtmlEdit';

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
    onSplice: (s, e, t) => splices.push([s, e, t]),
    imgSrc: noImg,
  });
  he.render(MD);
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
    const he = new HtmlEdit({ onSplice: () => {}, imgSrc: noImg });
    he.render(md);
    const fig = he.element.querySelector('.he-figure') as HTMLElement;
    expect(fig.style.float).toBe('right');
    expect(fig.style.width).toBe('40%');
  });

  it('floats per the .style resolver when braces are silent', () => {
    const he = new HtmlEdit({
      onSplice: () => {},
      imgSrc: noImg,
      figStyle: (label) => (label === 'fig:a' ? { at: 'top-right', width: '12cm' } : {}),
    });
    he.render(MD.replace('{width=50%}', '{#fig:a}'));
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
