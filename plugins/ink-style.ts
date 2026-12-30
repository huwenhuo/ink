/**
 * Ink document stylesheets: a CSS-ish file per document (`stylesheet:` in
 * frontmatter) that separates formatting from markdown content. The dialect
 * is deliberately tiny — `selector { prop: value; … }` blocks over pandoc's
 * fixed element vocabulary — and compiles to typst `#set`/`#show` rules that
 * ink-compile prepends after the style preset (so the document wins over the
 * preset, and inline `{width=…}` braces still win over the file).
 *
 * `figure` properties do not become typst: they are returned as defaults for
 * the ink-figures.lua filter (via INK_FIG_* env), which applies them to
 * figures that carry no explicit width/placement braces.
 *
 * `figure#label` blocks (L1 layout mode) declare per-object placement —
 * `at: top-left` etc. — keyed by the figure's `{#fig:x}` identifier and
 * passed to the filter/docx post-processor the same way. Precedence:
 * inline braces > figure#label > figure defaults.
 */

/** One parsed `selector { … }` block, with its source span (L4 reveal). */
export interface StyleRule {
  /** normalized selector: lowercased, `figure#label` keeps the raw label */
  selector: string;
  start: number;
  /** end of the closing brace */
  end: number;
}

/** text-ish properties as written (for the HTML edit view's CSS) */
export interface TextStyleProps {
  size?: string;
  font?: string;
  color?: string;
  bold?: boolean;
  style?: string;
  align?: string;
}

export interface StyleResult {
  ok: boolean;
  /** typst rules to prepend to the compiled document (set before show) */
  typst: string;
  figureDefaults: { width?: string; placement?: string };
  /** L1 layout mode: per-figure placement keyed by label (case kept) */
  objectLayouts: Record<string, { at?: string; width?: string; wrap?: boolean }>;
  /** validated text props per normalized selector (`text`, `heading`,
   *  `heading.level-2`, `caption`, `strong`, `em`, …) — HTML preview side */
  styles: Record<string, TextStyleProps>;
  /** validated `page` props (margin normalized to "x, y"; paper name) */
  page: { margin?: string; size?: string };
  /** source spans per block, for editor highlighting */
  rules: StyleRule[];
  errors: string[];
}

const SIZE_RE = /^\d+(\.\d+)?(pt|em|%)$/;
const MARGIN_RE = /^(\d+(\.\d+)?(in|cm|mm|pt|%)|auto)(\s*,\s*(\d+(\.\d+)?(in|cm|mm|pt|%)|auto))?$/;
const PAPER_RE = /^(letter|a4|a5|legal|tabloid)$/i;
const COLOR_RE = (/^(#[0-9a-fA-F]{6}|[a-z]+)$/);
const SELECTORS = ['page', 'text', 'heading', 'figure', 'caption', 'quote', 'strong', 'em'] as const;
/** `at:` values: a side, a corner, or a vertical anchor alone */
const AT_RE = /^(top|middle|bottom)(-(left|right|center))?$|^(left|right|center)$/;

/** props shared by the text-ish selectors, mapped to typst set-text args */
const TEXT_PROPS = ['size', 'font', 'color', 'bold', 'style'] as const;

function lineOf(src: string, idx: number): number {
  let n = 1;
  for (let i = 0; i < idx && i < src.length; i++) if (src[i] === '\n') n++;
  return n;
}

/** blank out comments but keep newlines so line numbers survive */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

function unquote(v: string): string {
  v = v.trim();
  return v.replace(/^["']|["']$/g, '').trim();
}

export function parseStyle(src: string): StyleResult {
  const errors: string[] = [];
  const sets: string[] = [];
  const shows: string[] = [];
  const figureDefaults: { width?: string; placement?: string } = {};
  const objectLayouts: Record<string, { at?: string; width?: string; wrap?: boolean }> = {};
  const styles: Record<string, TextStyleProps> = {};
  const pageProps: { margin?: string; size?: string } = {};
  const rules: StyleRule[] = [];
  const clean = stripComments(src);

  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // skip the match's leading whitespace so the line points at the selector
    const lead = m[0].match(/^\s*/)![0].length;
    const line = lineOf(src, (m.index ?? 0) + lead);
    // figure#label: the label is case-sensitive (typst labels are), keep raw
    const rawSel = m[1].trim();
    const labelM = rawSel.match(/^figure#(.+)$/i);
    const objLabel = labelM ? labelM[1].trim() : '';
    const selector = (labelM ? 'figure' : rawSel).toLowerCase();
    rules.push({
      selector: objLabel ? `figure#${objLabel}` : selector,
      start: (m.index ?? 0) + lead,
      end: (m.index ?? 0) + m[0].length,
    });
    const props = m[2]
      .split(/[;\n]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    // heading / heading.level-N
    const hLevel = selector.match(/^heading(?:\.level-(\d))?$/);
    const base = hLevel ? 'heading' : selector;
    if (!SELECTORS.includes(base as (typeof SELECTORS)[number]) && base !== 'heading') {
      errors.push(`line ${line}: unknown selector "${rawSel}" — known: ${SELECTORS.join(', ')}, heading.level-1..3, figure#label`);
      rules.pop(); // don't offer highlighting for a block that failed to parse
      continue;
    }

    const textArgs: string[] = [];
    const pageArgs: string[] = [];
    let alignVal = '';
    for (const p of props) {
      const [rawKey, ...rest] = p.split(':');
      const key = rawKey.trim().toLowerCase();
      const value = unquote(rest.join(':'));
      const bad = (why: string) => errors.push(`line ${line}: ${selector} { ${key} } — ${why}`);

      if (base === 'figure') {
        // figure#label blocks target one figure; bare figure sets defaults
        const target: { at?: string; width?: string; placement?: string; wrap?: boolean } = objLabel
          ? (objectLayouts[objLabel] ??= {})
          : figureDefaults;
        if (key === 'width') {
          if (!SIZE_RE.test(value) || !value.endsWith('%')) bad(`want a percentage like 50%`);
          else target.width = value;
        } else if (key === 'placement' || key === 'at') {
          if (objLabel) {
            if (!AT_RE.test(value)) bad('want left, right, center, top-left, bottom-right, …');
            else target.at = value;
          } else if (!/^(left|right|none)$/.test(value)) bad('want left, right or none');
          else if (value !== 'none') figureDefaults.placement = value;
        } else if (key === 'wrap') {
          // L2b: text beside a corner figure (solver in ink-compile); only
          // a per-figure rule can opt in — a document-wide default would
          // make every corner figure depend on the multi-pass solver
          if (!objLabel) bad('wrap needs a figure#label selector');
          else if (!/^(true|false)$/.test(value)) bad('want true or false');
          else target.wrap = value === 'true';
        } else bad('figure takes width, placement/at, and (figure#label) wrap');
        continue;
      }

      if (base === 'page') {
        if (key === 'margin') {
          if (!MARGIN_RE.test(value)) bad(`want a size like 1in / 2.5cm or "1in, 0.8in"`);
          else {
            const parts = value.split(',').map((s) => s.trim());
            // typst: bare length for one value; the pair is the (x, y) dict
            pageArgs.push(parts.length > 1 ? `margin: (x: ${parts[0]}, y: ${parts[1]})` : `margin: ${parts[0]}`);
            pageProps.margin = parts.length > 1 ? `${parts[0]}, ${parts[1]}` : parts[0]!;
          }
        } else if (key === 'size' || key === 'paper') {
          if (!PAPER_RE.test(value)) bad('want letter, a4, a5, legal or tabloid');
          // typst spells the US papers "us-letter" / "us-legal" / "us-tabloid"
          else {
            const v = value.toLowerCase();
            const paper = /^(letter|legal|tabloid)$/.test(v) ? `us-${v}` : v;
            pageArgs.push(`paper: "${paper}"`);
            pageProps.size = v;
          }
        } else bad('page takes margin and size only');
        continue;
      }

      // text-ish selectors
      if (key !== 'align' && !TEXT_PROPS.includes(key as (typeof TEXT_PROPS)[number])) {
        bad(`want one of: ${TEXT_PROPS.join(', ')}, align`);
        continue;
      }
      const styleProps: TextStyleProps = (styles[selector] ??= {});
      if (key === 'align') {
        if (!/^(left|center|right)$/.test(value)) bad('want left, center or right');
        else {
          alignVal = value;
          styleProps.align = value;
        }
        continue;
      }
      if (key === 'size') {
        if (!SIZE_RE.test(value) || value.endsWith('%')) bad('want a size like 10pt');
        else {
          textArgs.push(`size: ${value}`);
          styleProps.size = value;
        }
      } else if (key === 'font') {
        if (!value) bad('want a font name like "Yale 2024"');
        else {
          textArgs.push(`font: "${value}"`);
          styleProps.font = value;
        }
      } else if (key === 'color') {
        if (!COLOR_RE.test(value)) bad('want a name or #rrggbb');
        else {
          textArgs.push(value.startsWith('#') ? `fill: rgb("${value}")` : `fill: ${value}`);
          styleProps.color = value;
        }
      } else if (key === 'bold') {
        textArgs.push('weight: "bold"');
        styleProps.bold = true;
      } else if (key === 'style') {
        if (!/^(italic|normal|upright)$/.test(value)) bad('want italic or normal');
        else {
          textArgs.push(`style: "${value === 'upright' ? 'normal' : value}"`);
          styleProps.style = value === 'upright' ? 'normal' : value;
        }
      }
    }

    if (base === 'page' && pageArgs.length) sets.push(`#set page(${pageArgs.join(', ')})`);
    if (base === 'text' && textArgs.length) sets.push(`#set text(${textArgs.join(', ')})`);
    if (base === 'text' && alignVal) sets.push(`#set align(${alignVal})`);
    if ((textArgs.length || alignVal) && base !== 'page' && base !== 'text') {
      const target = hLevel
        ? hLevel[1]
          ? `heading.where(level: ${hLevel[1]})`
          : 'heading'
        : base === 'caption'
          ? 'figure.caption'
          : base;
      if (textArgs.length) shows.push(`#show ${target}: set text(${textArgs.join(', ')})`);
      // align is a paragraph property, not a text property: its own set rule
      if (alignVal) shows.push(`#show ${target}: set align(${alignVal})`);
    }
  }

  // unclosed block?
  if ((clean.match(/\{/g) ?? []).length !== (clean.match(/\}/g) ?? []).length) {
    errors.push('unbalanced { } — every selector block needs a closing brace');
  }

  const typst = [...sets, ...shows].map((r) => r + '\n').join('');
  return { ok: errors.length === 0, typst, figureDefaults, objectLayouts, styles, page: pageProps, rules, errors };
}

/**
 * Set (or with an empty value, remove) `prop: value` inside the rule block
 * for `selector`, appending the block if it does not exist yet. Everything
 * outside the touched block stays byte-identical — this is the writer that
 * L3 visual placement uses, so the GUI always edits the native sheet text.
 */
export function upsertRule(src: string, selector: string, prop: string, value: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blockRe = new RegExp(`${esc}(?![\\w.\\-])\\s*\\{[^{}]*\\}`);
  const m = blockRe.exec(src);
  if (!m) {
    if (!value) return src;
    const sep = src && !src.endsWith('\n') ? '\n' : '';
    return `${src}${sep}${selector} { ${prop}: ${value} }\n`;
  }
  const block = m[0];
  const open = block.indexOf('{');
  const body = block.slice(open + 1, -1);
  const propRe = new RegExp(`(^|[;\\s])${prop}\\s*:[^;}]*`);
  const pm = propRe.exec(body);
  let nb: string;
  if (pm) {
    const before = body.slice(0, pm.index + pm[1].length);
    const after = body.slice(pm.index + pm[0].length);
    nb = value
      ? `${before}${prop}: ${value}${after}`
      : (before + after)
          .replace(/\s{2,}/g, ' ')
          .replace(/;{2,}/g, ';')
          .replace(/^\s*;/, '')
          .replace(/;\s*$/, '');
  } else if (value) {
    nb = body.trim() ? `${body.replace(/\s+$/, '')}; ${prop}: ${value} ` : ` ${prop}: ${value} `;
  } else {
    nb = body;
  }
  if (!nb.startsWith(' ')) nb = ' ' + nb;
  if (!nb.endsWith(' ')) nb += ' ';
  return src.slice(0, m.index) + block.slice(0, open + 1) + nb + '}' + src.slice(m.index + block.length);
}
