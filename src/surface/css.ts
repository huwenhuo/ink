/**
 * The package's two CSS outputs: `CHROME_CSS` (its own fixed look — paper,
 * outlines, figure/cite/math chips) and `buildCss` (the document's `.style`
 * compiled to scoped CSS, the HTML twin of the typst rules the host's
 * compiler emits — one source, two renderers).
 *
 * Order matters: chrome first, then the compiled `.style`, so a stylesheet
 * `page { margin }` wins over the default padding at equal specificity.
 */

import type { HtmlStyle, TextStyleProps } from './types';

/**
 * Class the surface puts on its root element — part of the package's output
 * contract, since `buildCss` scopes document-type rules under it. A host that
 * renames it silently loses every `.style` heading rule.
 */
export const ROOT_CLASS = 'doc-edit';

/** md/style widths (42%, 12cm, 3.5in…) → CSS px/% the page column honors */
export function cssWidth(w: string | undefined): string | undefined {
  if (!w) return undefined;
  if (/%$/.test(w)) return w;
  const n = parseFloat(w);
  if (!Number.isFinite(n)) return undefined;
  const perPx: Record<string, number> = { cm: 1 / 0.026458, mm: 1 / 0.0026458, in: 96, pt: 96 / 72, px: 1 };
  const unit = w.slice(String(n).length);
  const f = perPx[unit || 'px'];
  return f ? `${Math.round(n * f)}px` : undefined;
}

/** paper sizes at 96 dpi: [width, height] px */
const PAPERS: Record<string, [number, number]> = {
  letter: [816, 1056],
  a4: [794, 1123],
  a5: [550, 777],
  legal: [816, 1344],
  tabloid: [1224, 1584],
};

function lenPx(v: string | undefined): string | undefined {
  if (!v) return undefined;
  if (/%$/.test(v) || v === 'auto') return v;
  return cssWidth(v);
}

function textCss(p: TextStyleProps | undefined): string {
  if (!p) return '';
  const d: string[] = [];
  if (p.size) d.push(`font-size: ${p.size}`);
  if (p.font) d.push(`font-family: "${p.font}", Georgia, serif`);
  if (p.color) d.push(`color: ${p.color}`);
  if (p.bold) d.push('font-weight: 700');
  if (p.style === 'italic') d.push('font-style: italic');
  return d.join('; ');
}

/** `.style` rules → scoped CSS for the page column */
export function buildCss(st: HtmlStyle): string {
  const out: string[] = [];
  const page: string[] = ['box-sizing: border-box'];
  const m = st.page?.margin;
  if (m) {
    const parts = m.split(',').map((s) => s.trim());
    const y = lenPx(parts[0]);
    const x = lenPx(parts[1] ?? parts[0]);
    if (x && y) page.push(`padding: ${y} ${x}`);
  }
  const paper = st.page?.size ? PAPERS[st.page.size] : undefined;
  if (paper) page.push(`width: min(100%, ${paper[0]}px)`, `min-height: ${paper[1]}px`);
  const t = textCss(st.styles?.text);
  if (t) page.push(t);
  out.push(`.he-page { ${page.join('; ')} }`);
  for (let lv = 1; lv <= 6; lv++) {
    const h = { ...(st.styles?.heading ?? {}), ...(st.styles?.[`heading.level-${lv}`] ?? {}) };
    const d = textCss(h);
    if (d) out.push(`.${ROOT_CLASS} .he-h${lv} { ${d} }`);
  }
  const cap = textCss(st.styles?.caption);
  if (cap) out.push(`.he-figure figcaption { ${cap} }`);
  for (const sel of ['strong', 'em'] as const) {
    const d = textCss(st.styles?.[sel]);
    if (d) out.push(`.he-page ${sel} { ${d} }`);
  }
  return out.join('\n');
}

/** The surface's own look — ships with the package so a copy of the folder
 *  renders correctly without the host's stylesheet. The host keeps only the
 *  `.doc-edit` layout glue that says where the surface sits in its pane. */
export const CHROME_CSS = `.he-page { width: min(100%, 760px); margin: 0 auto; background: #fff; color: #16181d;
  padding: 56px 60px 72px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
  font: 11pt/1.55 Georgia, 'Yale 2024', serif; }
.he-page::after { content: ''; display: table; clear: both; } /* contain floated figures */
.he-page + .he-page { margin-top: 16px; }
.he-pgnum { clear: both; margin-top: 14px; text-align: center; color: #b9c0ca;
  font: 10px ui-monospace, monospace; letter-spacing: 0.04em; }
.he-pgnum[data-stale="1"] { color: #d8a24a; }
.he-pgnum[data-stale="1"]::after { content: " · stale — Render to refresh"; }
.he-fm { width: min(100%, 760px); margin: 0 auto 10px; padding: 0 8px; color: #b9c0ca;
  font: 11px/1.5 ui-monospace, monospace; white-space: pre-wrap; }
.he-block { margin: 0 0 0.75em; border-radius: 3px; outline: 1px solid transparent; }
.he-block:hover { outline-color: rgba(122, 162, 247, 0.45); }
.he-block:focus { outline: 2px solid rgba(90, 140, 240, 0.8); }
.he-h1 { font-size: 1.55em; font-weight: 700; margin-top: 1.1em; }
.he-h2 { font-size: 1.25em; font-weight: 700; margin-top: 1em; }
.he-h3 { font-size: 1.08em; font-weight: 700; }
.he-h4, .he-h5, .he-h6 { font-weight: 700; }
.he-figure { margin: 0.5em 0; text-align: left; } /* figure + caption hug the left margin */
.he-figure figure { margin: 0; } /* kill the UA default 1em 40px inner indent */
.he-figure img { max-width: 100%; height: auto; }
/* sized figure (braces or .style width): the image fills its box, like typst */
.he-figure.he-figw img { width: 100%; }
.he-figure figcaption { font-size: 0.82em; color: #3a3f46; margin-top: 4px; text-align: left; }
.he-cite, .he-math { background: #eef2fb; border-radius: 3px; padding: 0 2px; }
.he-attr { color: #9aa3af; font: 0.75em ui-monospace, monospace; }
.he-raw { font: 0.8em/1.5 ui-monospace, monospace; background: #f2f3f5; color: #454b54;
  white-space: pre-wrap; padding: 6px 8px; }`;
