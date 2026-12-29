// @vitest-environment node
// End-to-end glyph OCR on the real fixture (tm/figure/002_spider.svg, an Inkscape PDF import):
// the whole text-recovery chain must keep reading its tick labels and titles.
// tm/ is the private demo project (git-ignored) — the suite skips on public clones.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import opentype from 'opentype.js';
import { contoursFromPath, glyphBitmap, groupGlyphs, matchGlyph } from '../src/modules/textrecover/glyphMatch.ts';
import { INKWELL } from './inkwell';

const CHARS = [' ', ...Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)), ...'αβγμ–—…'.split('')];

function fontTable(file: string) {
  const font = opentype.parse(readFileSync(file).buffer as ArrayBuffer);
  const glyphs = new Map<string, bigint>();
  for (const ch of CHARS) {
    const g = font.charToGlyph(ch);
    if (!g || g.index === 0) continue;
    const cs = contoursFromCommands(g.getPath(0, 0, 100).commands);
    if (!cs.length) continue;
    const b = glyphBitmap(cs);
    if (b) glyphs.set(ch, b);
  }
  return { name: file, glyphs };
}
function contoursFromCommands(cmds: any[]) {
  const out: any[][] = []; let cur: any[] = []; let x = 0, y = 0;
  const close = () => { if (cur.length > 2) { cur.push({ ...cur[0] }); out.push(cur); } cur = []; };
  for (const c of cmds) {
    if (c.type === 'M') { close(); x = c.x; y = c.y; cur = [{ x, y }]; }
    else if (c.type === 'L') { x = c.x; y = c.y; cur.push({ x, y }); }
    else if (c.type === 'C') {
      for (let i = 1; i <= 8; i++) { const t = i / 8, m = 1 - t;
        cur.push({ x: m**3*x + 3*m*m*t*c.x1 + 3*m*t*t*c.x2 + t**3*c.x, y: m**3*y + 3*m*m*t*c.y1 + 3*m*t*t*c.y2 + t**3*c.y }); }
      x = c.x; y = c.y;
    } else if (c.type === 'Q') {
      for (let i = 1; i <= 8; i++) { const t = i / 8, m = 1 - t;
        cur.push({ x: m*m*x + 2*m*t*c.x1 + t*t*c.x, y: m*m*y + 2*m*t*c.y1 + t*t*c.y }); }
      x = c.x; y = c.y;
    } else if (c.type === 'Z') close();
  }
  close(); return out;
}

const FIXTURE = join(INKWELL, 'figure/002_spider.svg');

describe.skipIf(!existsSync(FIXTURE))('fixture text recovery (TS pipeline)', () => {
  const xml = readFileSync(FIXTURE, 'utf8');
  const ds = [...xml.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  const fonts = [
    fontTable('public/fonts/NimbusSans-Regular.otf'),
    fontTable('public/fonts/NimbusSans-Bold.otf'),
    fontTable('public/fonts/DejaVuSans.ttf'),
    fontTable('public/fonts/DejaVuSans-Bold.ttf'),
    fontTable('public/fonts/Yale2024-Regular.otf'),
    fontTable('public/fonts/Yale2024-Bold.otf'),
  ];
  const read = (i: number) => {
    const groups = groupGlyphs(contoursFromPath(ds[i]));
    let s = '';
    for (const g of groups) {
      const b = glyphBitmap(g); if (!b) continue;
      const m = matchGlyph(b, fonts, 1)[0];
      s += m && m.score > 0.45 ? m.ch : '?';
    }
    return s;
  };
  it('reads tick labels 10/15/20/25', () => {
    expect([read(90), read(91), read(92), read(93)]).toEqual(['10', '15', '20', '25']);
  });
  it('reads panel titles approximately', () => {
    const t76 = read(76); const t77 = read(77);
    console.log('T76:', t76, '| T77:', t77);
    expect(t76).toContain('4');
    expect(t76).toContain('n');
    expect(t77).toContain('+');
  });
});
