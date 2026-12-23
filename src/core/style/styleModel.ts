/**
 * Style edits write INLINE style properties, which beat both presentation
 * attributes and the <style>-block classes ggplot emits (class="stroke1").
 * Clearing a property removes the inline entry and falls back to whatever
 * the document's own styling says — a natural "reset".
 */

export const STYLE_PROPS = [
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration',
  'letter-spacing',
] as const;

export type StyleProp = (typeof STYLE_PROPS)[number];

export function setStyle(els: readonly Element[], prop: StyleProp, value: string | null): void {
  for (const el of els) {
    const style = (el as SVGElement).style; // SVG + HTML elements both carry style
    if (value === null || value === '') style.removeProperty(prop);
    else style.setProperty(prop, value);
  }
}

export function effective(els: readonly Element[], prop: StyleProp): string {
  if (els.length === 0) return '';
  return getComputedStyle(els[0]).getPropertyValue(prop).trim();
}

/** True when all selected elements share the same effective value. */
export function uniformValue(els: readonly Element[], prop: StyleProp): string | null {
  if (els.length === 0) return null;
  const first = effective(els, prop);
  for (const el of els.slice(1)) {
    if (effective([el], prop) !== first) return null;
  }
  return first;
}
