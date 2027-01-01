// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addAfterSplice,
  deleteSplice,
  moveSplice,
  relocateSplices,
  type Splice,
} from '../src/modules/doc/pageEdit';

const apply = (text: string, sp: Splice): string =>
  text.slice(0, sp.from) + sp.insert + text.slice(sp.to);

const FM = '---\ntitle: T\n---\n\n';
const MD = `${FM}First paragraph.\n\nSecond paragraph.\n\n![fig](a.png)\n\nLast paragraph.\n`;

// byte ranges of the four body blocks (frontmatter excluded — listAnchors'
// contract is body blocks only, same as the compile's paras[])
const B = [
  { start: FM.length, end: FM.length + 16 }, // First paragraph. (16)
  { start: FM.length + 18, end: FM.length + 35 }, // Second paragraph. (17)
  { start: FM.length + 37, end: FM.length + 50 }, // ![fig](a.png) (13)
  { start: FM.length + 52, end: FM.length + 67 }, // Last paragraph. (15)
];
for (const [i, want] of ['First paragraph.', 'Second paragraph.', '![fig](a.png)', 'Last paragraph.'].entries()) {
  if (MD.slice(B[i].start, B[i].end) !== want) throw new Error(`fixture block ${i} misaligned`);
}

describe('deleteSplice', () => {
  it('closes up a middle block with its separator', () => {
    const out = apply(MD, deleteSplice(MD, B[1]));
    expect(out).toBe(`${FM}First paragraph.\n\n![fig](a.png)\n\nLast paragraph.\n`);
  });
  it('deletes the first body block without touching frontmatter', () => {
    const out = apply(MD, deleteSplice(MD, B[0]));
    expect(out).toBe(`${FM}Second paragraph.\n\n![fig](a.png)\n\nLast paragraph.\n`);
  });
  it('deletes the last block and leaves one trailing newline', () => {
    const out = apply(MD, deleteSplice(MD, B[3]));
    expect(out).toBe(`${FM}First paragraph.\n\nSecond paragraph.\n\n![fig](a.png)\n`);
  });
  it('leaves a bare frontmatter when the only block goes', () => {
    const one = `${FM}Only block.\n`;
    const out = apply(one, deleteSplice(one, { start: FM.length, end: FM.length + 11 }));
    expect(out).toBe('---\ntitle: T\n---\n');
  });
});

describe('addAfterSplice', () => {
  it('opens a blank paragraph after the block and parks the caret', () => {
    const sp = addAfterSplice(B[0]);
    const out = apply(MD, sp);
    expect(out).toBe(`${FM}First paragraph.\n\n\n\nSecond paragraph.\n\n![fig](a.png)\n\nLast paragraph.\n`);
    expect(sp.sel).toBe(B[0].end + 2);
    // typing at the caret yields a real paragraph between the two
    const typed = out.slice(0, sp.sel) + 'Typed.' + out.slice(sp.sel);
    expect(typed).toBe(`${FM}First paragraph.\n\nTyped.\n\nSecond paragraph.\n\n![fig](a.png)\n\nLast paragraph.\n`);
  });
});

describe('relocateSplices', () => {
  // apply both splices the way CodeMirror's ChangeSet does: sort by from,
  // map later positions through earlier changes
  const applyAll = (text: string, sps: Splice[]) => {
    const sorted = [...sps].sort((a, b) => a.from - b.from);
    let out = '';
    let last = 0;
    for (const sp of sorted) {
      out += text.slice(last, sp.from) + sp.insert;
      last = sp.to;
    }
    return out + text.slice(last);
  };

  it('moves a figure up before an earlier paragraph', () => {
    const out = applyAll(MD, relocateSplices(MD, B[2], B[0], 'before'));
    expect(out).toBe(`${FM}![fig](a.png)\n\nFirst paragraph.\n\nSecond paragraph.\n\nLast paragraph.\n`);
  });
  it('moves a figure after the last paragraph', () => {
    const out = applyAll(MD, relocateSplices(MD, B[2], B[3], 'after'));
    expect(out).toBe(`${FM}First paragraph.\n\nSecond paragraph.\n\nLast paragraph.\n\n![fig](a.png)\n`);
  });
  it('dropping right where it sits is a byte-identical no-op', () => {
    const out = applyAll(MD, relocateSplices(MD, B[2], B[1], 'after'));
    expect(out).toBe(MD);
  });
  it('moving the last block before an early one keeps one trailing newline', () => {
    const out = applyAll(MD, relocateSplices(MD, B[3], B[0], 'before'));
    expect(out).toBe(`${FM}Last paragraph.\n\nFirst paragraph.\n\nSecond paragraph.\n\n![fig](a.png)\n`);
  });
});

describe('moveSplice', () => {
  it('moves a paragraph up across its neighbor', () => {
    const sp = moveSplice(MD, B[1], B[0], -1);
    expect(sp).not.toBeNull();
    expect(apply(MD, sp!)).toBe(`${FM}Second paragraph.\n\nFirst paragraph.\n\n![fig](a.png)\n\nLast paragraph.\n`);
    expect(sp!.sel).toBe(B[0].start); // caret follows the moved block
  });
  it('moves a figure down past a paragraph', () => {
    const sp = moveSplice(MD, B[2], B[3], 1);
    expect(sp).not.toBeNull();
    expect(apply(MD, sp!)).toBe(`${FM}First paragraph.\n\nSecond paragraph.\n\nLast paragraph.\n\n![fig](a.png)\n`);
    expect(sp!.sel).toBe(B[2].start + 'Last paragraph.'.length + 2);
  });
  it('refuses a miswired pair (the "above" neighbor is actually below)', () => {
    expect(moveSplice(MD, B[0], B[1], -1)).toBeNull();
  });
  it('refuses when non-whitespace sits between the pair', () => {
    const withList = `${FM}Alpha.\n\n- item\n\nBeta.\n`;
    const alpha = { start: FM.length, end: FM.length + 6 };
    const beta = { start: FM.length + 16, end: FM.length + 21 };
    expect(moveSplice(withList, beta, alpha, -1)).toBeNull();
  });
});
