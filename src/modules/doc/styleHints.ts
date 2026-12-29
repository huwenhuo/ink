/**
 * Editor hints for `.style` files, kept in sync with plugins/ink-style.ts
 * (the compiler of record): completion for selectors, per-selector
 * properties, and values; plus a linter that turns parseStyle's messages
 * into inline red squiggles, and the cheat sheet the pane's `?` shows.
 */

import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { linter, type Diagnostic } from '@codemirror/lint';
import { parseStyle } from '../../../plugins/ink-style';

const SELECTOR_HINTS = [
  { label: 'page', detail: 'margin, size' },
  { label: 'text', detail: 'size, font, color, bold, style' },
  { label: 'heading', detail: 'all levels — size, font, color, bold, style' },
  { label: 'heading.level-1', detail: 'one level — size, font, color, bold, style' },
  { label: 'caption', detail: 'figure captions — size, font, color, bold, style' },
  { label: 'quote', detail: 'blockquotes — size, font, color, bold, style' },
  { label: 'strong', detail: 'bold text — size, font, color, style' },
  { label: 'em', detail: 'italic text — size, font, color, style' },
  { label: 'figure', detail: 'defaults for every figure — width, placement' },
  { label: 'figure#fig:', detail: 'one figure ({#fig:x} id in the md) — at, width, wrap' },
];

/** properties offered inside a block, by (normalized) selector */
function propsFor(selector: string): { label: string; detail: string }[] {
  const base = selector.startsWith('figure') ? 'figure' : selector.replace(/\.level-\d$/, '');
  if (base === 'page') {
    return [
      { label: 'margin', detail: '2cm, 2.5cm — one size or x, y' },
      { label: 'size', detail: 'letter · a4 · a5 · legal · tabloid' },
    ];
  }
  if (base === 'figure') {
    const props = [
      { label: 'width', detail: '50% — percentage of the text column' },
      { label: 'placement', detail: 'left · right · none (bare figure only)' },
    ];
    if (selector.includes('#')) {
      props.push(
        { label: 'at', detail: 'top-left · middle-right · bottom-center · …' },
        { label: 'wrap', detail: 'true — text beside a corner figure' },
      );
    }
    return props;
  }
  return [
    { label: 'size', detail: '10pt · 1.2em' },
    { label: 'font', detail: '"Yale 2024"' },
    { label: 'color', detail: '#222222 or a name' },
    { label: 'bold', detail: 'true' },
    { label: 'style', detail: 'italic · normal · upright' },
  ];
}

/** values offered right after `prop: ` */
function valuesFor(prop: string, selector: string): string[] {
  switch (prop) {
    case 'margin':
      return ['2cm, 2.5cm', '1in', '2.5cm', 'auto'];
    case 'size':
      return selector.startsWith('page')
        ? ['letter', 'a4', 'a5', 'legal', 'tabloid']
        : ['10pt', '9pt', '11pt', '12pt', '8pt', '1.2em'];
    case 'font':
      return ['"Yale 2024"'];
    case 'color':
      return ['#222222', '#d97c34', 'black', 'navy', 'crimson'];
    case 'bold':
    case 'wrap':
      return ['true', 'false'];
    case 'style':
      return ['italic', 'normal', 'upright'];
    case 'width':
      return ['50%', '42%', '35%', '60%', '100%'];
    case 'placement':
      return ['left', 'right', 'none'];
    case 'at':
      return [
        'top-left', 'top-center', 'top-right',
        'middle-left', 'middle-right',
        'bottom-left', 'bottom-center', 'bottom-right',
        'left', 'right', 'center', 'top', 'bottom', 'middle',
      ];
    default:
      return [];
  }
}

/** The selector whose block the position sits in, or '' outside any. */
export function enclosingSelector(text: string, pos: number): string {
  const before = text.slice(0, pos);
  const brace = before.lastIndexOf('{');
  if (brace <= before.lastIndexOf('}')) return '';
  const m = /([^\s{};]+)\s*$/.exec(before.slice(0, brace));
  return (m?.[1] ?? '').toLowerCase();
}

/** `prop` when the caret sits at `prop: <here>`, else ''. */
function propUnderCaret(before: string): string {
  const m = /(\w+)\s*:\s*([\w.#"%-]*)$/.exec(before);
  return m ? m[1].toLowerCase() : '';
}

export function styleComplete(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[\w#.:_-]*/);
  if (!word && !context.explicit) return null;
  const text = context.state.doc.toString();
  const before = text.slice(0, context.pos);
  const selector = enclosingSelector(text, context.pos);
  let options: { label: string; detail?: string }[];
  if (selector) {
    const prop = propUnderCaret(before);
    options = prop
      ? valuesFor(prop, selector).map((v) => ({ label: v }))
      : propsFor(selector);
  } else {
    options = SELECTOR_HINTS;
  }
  if (options.length === 0) return null;
  return { from: word?.from ?? context.pos, options, validFor: /^[\w#.:_-]*$/ };
}

/** parseStyle errors ("line N: …") become line-start diagnostics. */
export const styleLinter = linter((view) => {
  const doc = view.state.doc;
  const out: Diagnostic[] = [];
  for (const err of parseStyle(doc.toString()).errors) {
    const m = /^line (\d+): (.*)$/.exec(err);
    if (!m) continue;
    const line = doc.line(Math.min(Math.max(1, Number(m[1])), doc.lines));
    out.push({ from: line.from, to: line.to, severity: 'error', message: m[2] });
  }
  return out;
});

/** The `?` cheat sheet — one line per selector family. */
export const CHEATSHEET = `page    { margin: 2cm, 2.5cm · size: a4 }
text    { size: 10pt · font: "Yale 2024" · color: #222 · bold: true · style: italic }
heading { … }  heading.level-2 { … }   caption · quote · strong · em — same props as text
figure  { width: 50% · placement: right }              defaults for every figure
figure#fig:x { at: top-right · width: 45% · wrap: true }   one figure ({#fig:x} in the md)

// comments · Ctrl-S saves + recompiles · Ctrl-Space completes
inline {width=… placement=…} braces in the md win over this file`;
