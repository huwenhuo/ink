/**
 * Paragraph anchors for layout mode (L3 companion): a figure's PAGE is a
 * compile-time accident (float deferral), but its ANCHOR paragraph is a
 * stable, human-meaningful target — LaTeX float semantics. The Place panel
 * lists the doc's blocks and moves the figure's `![…](…){#label}` line to
 * sit after the chosen one; the float then lands on the page that paragraph
 * reaches. Moving the anchor is a plain markdown edit — native format,
 * diffable, AI-controllable.
 */

export interface AnchorBlock {
  index: number;
  start: number;
  end: number;
  snippet: string;
  /** nearest heading above the block ('' before the first one) */
  heading: string;
  kind: 'para' | 'heading' | 'figure' | 'other';
}

const FRONTMATTER = /^---\n[\s\S]*?\n---\n+/;

function snippet(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 56 ? `${t.slice(0, 56)}…` : t;
}

/** Block-level split (blank-line separated) after the frontmatter, with
 *  offsets into `md` and the heading each block sits under. */
export function listAnchors(md: string): AnchorBlock[] {
  const fm = FRONTMATTER.exec(md);
  const base = fm ? fm[0].length : 0;
  const body = md.slice(base);
  const out: AnchorBlock[] = [];
  let heading = '';
  let pos = 0;
  const chunks = body.split(/\n[ \t]*\n/);
  for (const chunk of chunks) {
    const start = base + pos;
    const end = start + chunk.length;
    const trimmed = chunk.trim();
    if (trimmed) {
      const kind: AnchorBlock['kind'] = /^#{1,6}\s/.test(trimmed)
        ? 'heading'
        : /^!\[[^\]]*\]\([^)]*\)/.test(trimmed)
          ? 'figure'
          : trimmed.length > 2
            ? 'para'
            : 'other';
      const text = kind === 'heading' ? trimmed.replace(/^#+\s*/, '') : trimmed;
      if (kind === 'heading') heading = snippet(text);
      out.push({ index: out.length, start, end, snippet: snippet(text), heading, kind });
    }
    // re-derive pos exactly: split() lost the separator's real size
    const sep = /\n[ \t]*\n/.exec(md.slice(end));
    pos = sep ? end - base + sep.index + sep[0].length : end - base;
  }
  return out;
}

/** Line index of the figure line carrying `{#label}` (or -1). */
export function findFigureLine(lines: string[], label: string): number {
  return lines.findIndex((l) => l.includes('![') && l.includes(`#${label}`));
}

/** The block a figure is currently anchored to: the last non-figure block
 *  before its line. */
export function anchorOf(md: string, label: string, anchors: AnchorBlock[]): AnchorBlock | null {
  const lines = md.split('\n');
  const fi = findFigureLine(lines, label);
  if (fi < 0) return null;
  let figStart = 0;
  for (let i = 0; i < fi; i++) figStart += lines[i].length + 1;
  let best: AnchorBlock | null = null;
  for (const a of anchors) {
    if (a.kind === 'figure') continue;
    if (a.end <= figStart) best = a;
    else break;
  }
  return best;
}

/**
 * Remove `placement=…` / `pos=…` from the figure's braces (keeping `width`
 * and the id). The Place panel calls this when a slot is clicked: inline
 * braces outrank the stylesheet's `at:`, so leaving a stale `placement=right`
 * would silently veto the corner the user just picked.
 */
export function stripPlacement(md: string, label: string): string | null {
  const lines = md.split('\n');
  const i = findFigureLine(lines, label);
  if (i < 0) return null;
  const braceStart = lines[i].lastIndexOf('{');
  if (braceStart < 0) return null;
  const head = lines[i].slice(0, braceStart);
  const attrs = lines[i].slice(braceStart);
  const cleaned = attrs.replace(/\s+(placement|position|pos)=[\w-]+/g, '');
  if (cleaned === attrs) return null;
  lines[i] = head + cleaned;
  return lines.join('\n');
}

/**
 * Move the figure's line to sit (blank-line separated) after the block
 * ending at `afterEnd`. Returns the new markdown, or null when the label
 * has no figure line. Never touches the target paragraph's text.
 */
export function reanchorFigure(md: string, label: string, afterEnd: number): string | null {
  const lines = md.split('\n');
  const fi = findFigureLine(lines, label);
  if (fi < 0) return null;
  // line index containing the block's last character
  let off = 0;
  let target = 0;
  for (let i = 0; i < lines.length; i++) {
    if (off <= afterEnd - 1 && afterEnd - 1 < off + lines[i].length + 1) {
      target = i;
      break;
    }
    off += lines[i].length + 1;
    target = i;
  }
  const [figText] = lines.splice(fi, 1);
  if (target > fi) target--;
  // collapse a doubled blank left behind
  if (fi > 0 && fi < lines.length && lines[fi - 1].trim() === '' && lines[fi]?.trim() === '') {
    lines.splice(fi, 1);
    if (target >= fi) target--;
  }
  let ins = target + 1;
  while (ins < lines.length && lines[ins].trim() === '') ins++;
  lines.splice(ins, 0, figText);
  if (ins > 0 && lines[ins - 1].trim() !== '') lines.splice(ins, 0, '');
  if (ins + 1 < lines.length && lines[ins + 1] !== undefined && lines[ins + 1].trim() !== '') {
    lines.splice(ins + 1, 0, '');
  }
  return lines.join('\n');
}
