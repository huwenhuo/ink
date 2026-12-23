/** Pure unit/viewBox parsing for SVG root attributes. No DOM access — unit-testable. */

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DocSize {
  widthPx: number;
  heightPx: number;
}

/** CSS px per absolute unit (96 px/in CSS reference). */
const UNIT_TO_PX: Record<string, number> = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  pt: 96 / 72,
  pc: 96 / 6,
};

/**
 * Parse an absolute SVG length ("6in", "576", "28.5pt", "12cm") to CSS px.
 * Returns null for anything we cannot resolve exactly (percentages, em/ex,
 * garbage) — callers fall back to the viewBox.
 */
export function parseLengthPx(value: string | null | undefined): number | null {
  if (value == null) return null;
  const m = /^(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)(px|in|cm|mm|pt|pc)?$/i.exec(value.trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] ?? 'px').toLowerCase();
  return n * UNIT_TO_PX[unit];
}

/** Parse the viewBox attribute ("minx miny w h", comma or space separated). */
export function parseViewBox(value: string | null | undefined): ViewBox | null {
  if (!value) return null;
  const nums = value.trim().split(/[\s,]+/).map(Number);
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) return null;
  const [x, y, width, height] = nums as [number, number, number, number];
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * Resolve the document's intrinsic CSS size. Explicit width+height win;
 * otherwise the viewBox is used at 1 px per user unit. Null = unresolvable.
 */
export function resolveDocSize(
  widthAttr: string | null | undefined,
  heightAttr: string | null | undefined,
  vb: ViewBox | null,
): DocSize | null {
  const w = parseLengthPx(widthAttr);
  const h = parseLengthPx(heightAttr);
  if (w !== null && h !== null && w > 0 && h > 0) return { widthPx: w, heightPx: h };
  if (vb) return { widthPx: vb.width, heightPx: vb.height };
  return null;
}
