/**
 * Minimal SVG path-data model for the node editor: parse `d`, normalize to
 * absolute single-parameter commands, enumerate draggable handles, write a
 * handle back, serialize. Editing `d` is the deliberate exception to the
 * transform-only rule — node editing IS geometry, like Inkscape.
 *
 * Shorthand S/T control points are reflected during normalization (so the
 * shape is preserved) but stay implicit: their anchors are draggable, the
 * implied control points are not listed as handles.
 */

export interface PathCmd {
  cmd: string;
  args: number[];
}

const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)/g;

export function parsePath(d: string): PathCmd[] {
  const cmds: PathCmd[] = [];
  let cur: PathCmd | null = null;
  for (const m of d.matchAll(TOKEN)) {
    if (m[1]) {
      cur = { cmd: m[1], args: [] };
      cmds.push(cur);
    } else if (cur) {
      cur.args.push(parseFloat(m[2]));
    }
  }
  return cmds;
}

/** Expand implicit repeats, convert relative→absolute, resolve S/T sugar. */
export function toAbsolute(cmds: PathCmd[]): PathCmd[] {
  const out: PathCmd[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prev = '';
  for (const { cmd, args } of cmds) {
    const rel = cmd === cmd.toLowerCase();
    const c = cmd.toUpperCase();
    // Per-tuple offsets: each implicit repeat of a relative command is
    // relative to the current point at the START of that tuple, not of the
    // whole command — so these must read the live cx/cy inside the loops.
    const dx = () => (rel ? cx : 0);
    const dy = () => (rel ? cy : 0);
    switch (c) {
      case 'M':
      case 'L': {
        const n = Math.floor(args.length / 2);
        for (let i = 0; i < n; i++) {
          const x = args[2 * i] + dx();
          const y = args[2 * i + 1] + dy();
          out.push({ cmd: i === 0 ? c : 'L', args: [x, y] });
          cx = x;
          cy = y;
          if (c === 'M' && i === 0) {
            sx = x;
            sy = y;
          }
        }
        prev = c;
        break;
      }
      case 'H':
        for (const a of args) {
          cx = a + dx();
          out.push({ cmd: 'H', args: [cx] });
        }
        prev = c;
        break;
      case 'V':
        for (const a of args) {
          cy = a + dy();
          out.push({ cmd: 'V', args: [cy] });
        }
        prev = c;
        break;
      case 'C': {
        const n = Math.floor(args.length / 6);
        for (let i = 0; i < n; i++) {
          const a = args;
          const x1 = a[6 * i] + dx();
          const y1 = a[6 * i + 1] + dy();
          const x2 = a[6 * i + 2] + dx();
          const y2 = a[6 * i + 3] + dy();
          const x = a[6 * i + 4] + dx();
          const y = a[6 * i + 5] + dy();
          out.push({ cmd: 'C', args: [x1, y1, x2, y2, x, y] });
          cx = x;
          cy = y;
        }
        prev = c;
        break;
      }
      case 'S': {
        const n = Math.floor(args.length / 4);
        for (let i = 0; i < n; i++) {
          const a = args;
          const [x1, y1] = prev === 'C' || prev === 'S' ? [2 * cx - out.at(-1)!.args.at(-4)!, 2 * cy - out.at(-1)!.args.at(-3)!] : [cx, cy];
          const x2 = a[4 * i] + dx();
          const y2 = a[4 * i + 1] + dy();
          const x = a[4 * i + 2] + dx();
          const y = a[4 * i + 3] + dy();
          out.push({ cmd: 'C', args: [x1, y1, x2, y2, x, y] });
          cx = x;
          cy = y;
          prev = 'C'; // later repeats in this same command reflect off it
        }
        break;
      }
      case 'Q': {
        const n = Math.floor(args.length / 4);
        for (let i = 0; i < n; i++) {
          const a = args;
          const x1 = a[4 * i] + dx();
          const y1 = a[4 * i + 1] + dy();
          const x = a[4 * i + 2] + dx();
          const y = a[4 * i + 3] + dy();
          out.push({ cmd: 'Q', args: [x1, y1, x, y] });
          cx = x;
          cy = y;
        }
        prev = c;
        break;
      }
      case 'T': {
        const n = Math.floor(args.length / 2);
        for (let i = 0; i < n; i++) {
          const [x1, y1] = prev === 'Q' || prev === 'T' ? [2 * cx - out.at(-1)!.args[0], 2 * cy - out.at(-1)!.args[1]] : [cx, cy];
          const x = args[2 * i] + dx();
          const y = args[2 * i + 1] + dy();
          out.push({ cmd: 'Q', args: [x1, y1, x, y] });
          cx = x;
          cy = y;
          prev = 'Q'; // later repeats in this same command reflect off it
        }
        break;
      }
      case 'A': {
        const n = Math.floor(args.length / 7);
        for (let i = 0; i < n; i++) {
          const a = args;
          const x = a[7 * i + 5] + dx();
          const y = a[7 * i + 6] + dy();
          out.push({
            cmd: 'A',
            args: [a[7 * i], a[7 * i + 1], a[7 * i + 2], a[7 * i + 3], a[7 * i + 4], x, y],
          });
          cx = x;
          cy = y;
        }
        prev = c;
        break;
      }
      case 'Z':
        out.push({ cmd: 'Z', args: [] });
        cx = sx;
        cy = sy;
        prev = c;
        break;
    }
  }
  return out;
}

export function loadPath(d: string): PathCmd[] {
  return toAbsolute(parsePath(d));
}

const fmt = (v: number) => String(+v.toFixed(3));

export function serializePath(cmds: PathCmd[]): string {
  return cmds.map((c) => (c.args.length ? `${c.cmd} ${c.args.map(fmt).join(' ')}` : c.cmd)).join(' ');
}

/** A draggable point in the path's own user space. */
export interface NodeHandle {
  kind: 'anchor' | 'ctrl';
  x: number;
  y: number;
  /** index into the command list / args of this handle's coordinates */
  cmd: number;
  a: number;
  mode: 'xy' | 'x' | 'y';
  /** for ctrl handles: args index of the anchor this handle belongs to */
  anchorA?: number;
}

export function listHandles(cmds: PathCmd[]): NodeHandle[] {
  const hs: NodeHandle[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  cmds.forEach((c, ci) => {
    const { cmd, args } = c;
    switch (cmd) {
      case 'M':
      case 'L':
        for (let i = 0; i + 1 < args.length; i += 2) {
          hs.push({ kind: 'anchor', x: args[i], y: args[i + 1], cmd: ci, a: i, mode: 'xy' });
          cx = args[i];
          cy = args[i + 1];
          if (cmd === 'M' && i === 0) {
            sx = cx;
            sy = cy;
          }
        }
        break;
      case 'H':
        hs.push({ kind: 'anchor', x: args[0], y: cy, cmd: ci, a: 0, mode: 'x' });
        cx = args[0];
        break;
      case 'V':
        hs.push({ kind: 'anchor', x: cx, y: args[0], cmd: ci, a: 0, mode: 'y' });
        cy = args[0];
        break;
      case 'C':
        hs.push(
          { kind: 'ctrl', x: args[0], y: args[1], cmd: ci, a: 0, mode: 'xy', anchorA: 4 },
          { kind: 'ctrl', x: args[2], y: args[3], cmd: ci, a: 2, mode: 'xy', anchorA: 4 },
          { kind: 'anchor', x: args[4], y: args[5], cmd: ci, a: 4, mode: 'xy' },
        );
        cx = args[4];
        cy = args[5];
        break;
      case 'Q':
        hs.push(
          { kind: 'ctrl', x: args[0], y: args[1], cmd: ci, a: 0, mode: 'xy', anchorA: 2 },
          { kind: 'anchor', x: args[2], y: args[3], cmd: ci, a: 2, mode: 'xy' },
        );
        cx = args[2];
        cy = args[3];
        break;
      case 'A':
        hs.push({ kind: 'anchor', x: args[5], y: args[6], cmd: ci, a: 5, mode: 'xy' });
        cx = args[5];
        cy = args[6];
        break;
      case 'Z':
        cx = sx;
        cy = sy;
        break;
    }
  });
  return hs;
}

export function setHandle(cmds: PathCmd[], h: NodeHandle, x: number, y: number): void {
  const args = cmds[h.cmd].args;
  if (h.mode === 'xy') {
    args[h.a] = x;
    args[h.a + 1] = y;
  } else if (h.mode === 'x') {
    args[h.a] = x;
  } else {
    args[h.a] = y;
  }
}
