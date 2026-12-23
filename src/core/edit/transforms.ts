/**
 * Transform-list editing. v1 policy: prepend raw tokens, never collapse —
 * keeps ggplot/matplotlib translate(...) readable and is trivially correct.
 * Leftmost token applies last in parent space, which is where our edits
 * (bbox in parent/user space) belong.
 */

const TRANSFORM_RE = /^\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)\s*$/i;

export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** Invert an affine 2D matrix; null when singular (zero determinant). */
export function invert(m: Matrix): Matrix | null {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

/** Scale about an anchor point, as a matrix in the same space. */
export function scaleAbout(sx: number, sy: number, ax: number, ay: number): Matrix {
  return multiply(
    multiply({ a: 1, b: 0, c: 0, d: 1, e: ax, f: ay }, { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 }),
    { a: 1, b: 0, c: 0, d: 1, e: -ax, f: -ay },
  );
}

/** Conjugate a root-space edit into a parent space: P^-1 * M * P. */
export function intoParentSpace(rootMatrix: Matrix, parentCtm: Matrix): Matrix | null {
  const inv = invert(parentCtm);
  if (!inv) return null;
  return multiply(multiply(inv, rootMatrix), parentCtm);
}

export function multiply(m1: Matrix, m2: Matrix): Matrix {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

function nums(arg: string): number[] {
  return arg.trim().split(/[\s,]+/).map(Number);
}

/** Parse one transform token ("translate(3,4)", "rotate(90)") to a matrix. */
export function tokenToMatrix(token: string): Matrix | null {
  const m = TRANSFORM_RE.exec(token);
  if (!m) return null;
  const v = nums(m[2]);
  switch (m[1].toLowerCase()) {
    case 'matrix':
      if (v.length !== 6) return null;
      return { a: v[0], b: v[1], c: v[2], d: v[3], e: v[4], f: v[5] };
    case 'translate':
      return { a: 1, b: 0, c: 0, d: 1, e: v[0] ?? 0, f: v[1] ?? 0 };
    case 'scale': {
      const sx = v[0] ?? 1;
      const sy = v.length >= 2 ? v[1] : sx;
      return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
    }
    case 'rotate': {
      const rad = ((v[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rot: Matrix = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      if (v.length >= 3) {
        const [cx, cy] = [v[1], v[2]];
        return multiply(
          multiply({ a: 1, b: 0, c: 0, d: 1, e: cx, f: cy }, rot),
          { a: 1, b: 0, c: 0, d: 1, e: -cx, f: -cy },
        );
      }
      return rot;
    }
    case 'skewx': {
      const t = Math.tan(((v[0] ?? 0) * Math.PI) / 180);
      return { a: 1, b: 0, c: t, d: 1, e: 0, f: 0 };
    }
    case 'skewy': {
      const t = Math.tan(((v[0] ?? 0) * Math.PI) / 180);
      return { a: 1, b: t, c: 0, d: 1, e: 0, f: 0 };
    }
    default:
      return null;
  }
}

/** Split a transform-list attribute into tokens (handles comma/space mix). */
export function parseTransformList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(/\)(?=\s*(?:[a-z]|$))/gi)
    .map((part) => {
      const t = part.trim();
      return t.endsWith(')') ? t : `${t})`;
    })
    .filter((t) => TRANSFORM_RE.test(t));
}

export function matrixToToken(m: Matrix): string {
  const f = (n: number) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(6)));
  return `matrix(${f(m.a)} ${f(m.b)} ${f(m.c)} ${f(m.d)} ${f(m.e)} ${f(m.f)})`;
}

/** Prepend raw tokens to an element's transform attribute. */
export function prependTokens(el: Element, ...tokens: string[]): void {
  const existing = el.getAttribute('transform');
  const next = existing ? `${tokens.join(' ')} ${existing}` : tokens.join(' ');
  el.setAttribute('transform', next);
}

export function prependTranslate(el: Element, dx: number, dy: number): void {
  prependTokens(el, `translate(${+dx.toFixed(4)} ${+dy.toFixed(4)})`);
}

/**
 * Replace the element's transform with `outer` composed onto its current
 * list, keeping the result as a single matrix only when the original list
 * was not empty-and-readable... v1: always prepend the token.
 */
export function prependMatrix(el: Element, m: Matrix): void {
  prependTokens(el, matrixToToken(m));
}
