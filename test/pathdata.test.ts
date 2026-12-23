import { describe, expect, it } from 'vitest';
import { listHandles, loadPath, parsePath, serializePath, setHandle, toAbsolute } from '../src/core/edit/pathdata';

describe('parsePath', () => {
  it('tokenizes commands, numbers, commas, and tight negatives', () => {
    expect(parsePath('M10 20L30,40-10-5')).toEqual([
      { cmd: 'M', args: [10, 20] },
      { cmd: 'L', args: [30, 40, -10, -5] }, // implicit repeat stays raw here
    ]);
  });

  it('handles decimals and exponents', () => {
    expect(parsePath('M.5 1e2')).toEqual([{ cmd: 'M', args: [0.5, 100] }]);
  });
});

describe('toAbsolute', () => {
  it('converts relative commands', () => {
    const out = toAbsolute(parsePath('M10 20 l20 20 h10 v-5'));
    expect(out).toEqual([
      { cmd: 'M', args: [10, 20] },
      { cmd: 'L', args: [30, 40] },
      { cmd: 'H', args: [40] },
      { cmd: 'V', args: [35] },
    ]);
  });

  it('expands implicit repeats (M with many pairs becomes Ls)', () => {
    const out = toAbsolute(parsePath('M0 0 5 5 9 9'));
    expect(out.map((c) => c.cmd)).toEqual(['M', 'L', 'L']);
  });

  it('reflects the S control point from the previous C', () => {
    const out = toAbsolute(parsePath('M0 0 C1 1 2 2 3 3 S5 5 7 7'));
    expect(out.length).toBe(3); // M, C, S→C
    // second C: c1 = 2*(3,3) - (2,2) = (4,4)
    expect(out[2].args).toEqual([4, 4, 5, 5, 7, 7]);
  });

  it('reflects the T control point from the previous Q', () => {
    const out = toAbsolute(parsePath('M0 0 Q2 2 4 4 T8 8'));
    expect(out[2].args).toEqual([6, 6, 8, 8]); // T→Q with reflected control
  });

  it('Z restores the subpath start for following relatives', () => {
    const out = toAbsolute(parsePath('M10 10 l5 0 z l3 3'));
    expect(out.at(-1)).toEqual({ cmd: 'L', args: [13, 13] });
  });

  it('absolute arcs pass through, relative arcs shift endpoints', () => {
    const out = toAbsolute(parsePath('M2 2 a5 5 0 0 1 10 10'));
    expect(out[1]).toEqual({ cmd: 'A', args: [5, 5, 0, 0, 1, 12, 12] });
  });

  // Each implicit repeat of a RELATIVE command is relative to the current
  // point at the start of that tuple (PDF-import glyph paths are long
  // relative c-chains — getting this wrong skews every glyph after the first).
  it('relative l repeats chain from the updated point', () => {
    const out = toAbsolute(parsePath('M10 10 l5 0 0 5'));
    expect(out.slice(1)).toEqual([
      { cmd: 'L', args: [15, 10] },
      { cmd: 'L', args: [15, 15] },
    ]);
  });

  it('relative c repeats chain from the updated point', () => {
    const out = toAbsolute(parsePath('M0 0 c1 1 2 2 3 3 1 1 2 2 3 3'));
    expect(out.slice(1)).toEqual([
      { cmd: 'C', args: [1, 1, 2, 2, 3, 3] },
      { cmd: 'C', args: [4, 4, 5, 5, 6, 6] }, // offset from (3,3), not (0,0)
    ]);
  });

  it('relative h/v repeats accumulate', () => {
    const out = toAbsolute(parsePath('M0 0 h2 3 v1 4'));
    expect(out.slice(1)).toEqual([
      { cmd: 'H', args: [2] },
      { cmd: 'H', args: [5] },
      { cmd: 'V', args: [1] },
      { cmd: 'V', args: [5] },
    ]);
  });

  it('relative q/s/t/a repeats chain from the updated point', () => {
    expect(toAbsolute(parsePath('M0 0 q1 1 2 2 1 1 2 2')).slice(1)).toEqual([
      { cmd: 'Q', args: [1, 1, 2, 2] },
      { cmd: 'Q', args: [3, 3, 4, 4] },
    ]);
    // repeats also reflect off the curve just emitted: (1,1) about (2,2) → (3,3)
    expect(toAbsolute(parsePath('M0 0 s1 1 2 2 1 1 2 2')).slice(1)).toEqual([
      { cmd: 'C', args: [0, 0, 1, 1, 2, 2] },
      { cmd: 'C', args: [3, 3, 3, 3, 4, 4] },
    ]);
    // (0,0) about (2,2) → (4,4)
    expect(toAbsolute(parsePath('M0 0 t2 2 2 2')).slice(1)).toEqual([
      { cmd: 'Q', args: [0, 0, 2, 2] },
      { cmd: 'Q', args: [4, 4, 4, 4] },
    ]);
    expect(toAbsolute(parsePath('M0 0 a5 5 0 0 1 10 10 5 5 0 0 1 10 10')).slice(1)).toEqual([
      { cmd: 'A', args: [5, 5, 0, 0, 1, 10, 10] },
      { cmd: 'A', args: [5, 5, 0, 0, 1, 20, 20] },
    ]);
  });
});

describe('serializePath', () => {
  it('round-trips a normalized path', () => {
    const d = 'M 10 20 L 30 40 C 1 2 3 4 5 6 Z';
    expect(serializePath(loadPath(d))).toBe(d);
  });
});

describe('handles', () => {
  it('lists anchors and control points with positions', () => {
    const cmds = loadPath('M0 0 L10 0 H20 V10 C20 20 30 20 30 10 Z');
    const hs = listHandles(cmds);
    const kinds = hs.map((h) => `${h.kind}@${h.x},${h.y}`);
    expect(kinds).toEqual([
      'anchor@0,0',
      'anchor@10,0',
      'anchor@20,0', // H keeps current y
      'anchor@20,10', // V keeps current x
      'ctrl@20,20',
      'ctrl@30,20',
      'anchor@30,10',
    ]);
  });

  it('setHandle writes back and serializes the edit', () => {
    const cmds = loadPath('M0 0 L10 0');
    const hs = listHandles(cmds);
    setHandle(cmds, hs[1], 15, 8);
    expect(serializePath(cmds)).toBe('M 0 0 L 15 8');
  });

  it('H/V handles move on one axis only', () => {
    const cmds = loadPath('M0 0 H10');
    const hs = listHandles(cmds);
    setHandle(cmds, hs[1], 42, 99); // mode 'x' — y ignored
    expect(serializePath(cmds)).toBe('M 0 0 H 42');
  });

  it('ctrl handles point at their anchor', () => {
    const cmds = loadPath('M0 0 C1 1 2 2 3 3');
    const hs = listHandles(cmds); // [M anchor, C ctrl, C ctrl, C anchor]
    expect(hs[1].anchorA).toBe(4);
    expect(hs[2].anchorA).toBe(4);
    expect(hs[3].kind).toBe('anchor');
  });
});
