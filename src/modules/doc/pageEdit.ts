/**
 * P2a: the page view's structural gestures as md byte splices. The page is
 * a rendering — every add/delete/move must land as one text edit on the
 * source buffer (which then autosaves nothing: the caller decides), so the
 * math lives here, pure and tested, and the DOM parts stay in PagePreview.
 *
 * Blocks arrive as {start, end} byte ranges into the exact md text passed
 * in — the caller must only splice against the text the rects were probed
 * from (the same guard pickPara enforces).
 */

export interface Splice {
  from: number;
  to: number;
  insert: string;
  /** where the caret goes after the edit */
  sel: number;
}

interface Block {
  start: number;
  end: number;
}

/** Delete a block: the block plus the separator run after it, so the
 *  neighbors close up. Deleting the last block also takes the separator
 *  before it, leaving the file ending in a single newline. */
export function deleteSplice(text: string, b: Block): Splice {
  let to = b.end;
  while (to < text.length && /\s/.test(text[to])) to++;
  if (to >= text.length) {
    let from = b.start;
    while (from > 0 && /\s/.test(text[from - 1])) from--;
    return { from, to, insert: from === 0 ? '' : '\n', sel: from };
  }
  return { from: b.start, to, insert: '', sel: b.start };
}

/** "New paragraph after this block": open a blank line and park the caret
 *  there. An empty paragraph is invisible in md (and in the render), so
 *  this deliberately does NOT save or re-render — the box appears when the
 *  typing lands. */
export function addAfterSplice(b: Block): Splice {
  return { from: b.end, to: b.end, insert: '\n\n', sel: b.end + 2 };
}

/** P3: move a block (a figure's `![]()` line, usually) to sit before or
 *  after `target`. Two splices — delete + insert — in ORIGINAL coordinates;
 *  CodeMirror's ChangeSet maps them past each other, so order and overlap
 *  are the caller's dispatch's problem (applySplices sorts). Dropping a
 *  block adjacent to where it already sits comes out a byte-identical
 *  no-op, which is exactly right. */
export function relocateSplices(
  text: string,
  block: Block,
  target: Block,
  side: 'before' | 'after',
): Splice[] {
  const blockText = text.slice(block.start, block.end);
  const del = deleteSplice(text, block);
  const ins: Splice =
    side === 'before'
      ? { from: target.start, to: target.start, insert: blockText + '\n\n', sel: target.start }
      : { from: target.end, to: target.end, insert: '\n\n' + blockText, sel: target.end };
  return [del, ins];
}

/** Swap two adjacent blocks — the honest primitive behind "move up x lines"
 *  (page lines ≠ source lines; the paragraph is the unit). Returns null
 *  when the pair isn't really adjacent block/separator/block text. */
export function moveSplice(
  text: string,
  cur: Block,
  nb: Block,
  dir: -1 | 1,
): Splice | null {
  const [top, bottom] = dir === -1 ? [nb, cur] : [cur, nb];
  if (top.end > bottom.start) return null;
  const sep = text.slice(top.end, bottom.start);
  if (!/^\s+$/.test(sep)) return null; // blocks must sit on a whitespace run
  const topText = text.slice(top.start, top.end);
  const bottomText = text.slice(bottom.start, bottom.end);
  const sel = dir === -1 ? top.start : top.start + bottomText.length + sep.length;
  return { from: top.start, to: bottom.end, insert: bottomText + sep + topText, sel };
}
