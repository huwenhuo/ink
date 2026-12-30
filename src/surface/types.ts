/**
 * The surface contract — layer 3 of `2026-12-28_content-vocabulary.md`.
 *
 * A surface is a pluggable editing UI over Ink's two files: content (.md)
 * and presentation (.style). It owns **no** document state and touches no
 * file: every read comes from `render`'s inputs, every write goes out
 * through `SurfaceDeps`, so the host stays the single owner of both buffers
 * and their dirty flags. That is what makes the folder copyable — nothing
 * here imports Ink, and `test/surface-boundary.test.ts` keeps it that way.
 */

/** text-ish `.style` properties as written in the stylesheet */
export interface TextStyleProps {
  size?: string;
  font?: string;
  color?: string;
  bold?: boolean;
  style?: string;
  align?: string;
}

/**
 * The slice of a parsed `.style` the HTML view uses. Declared here rather
 * than imported from the host's stylesheet compiler so the package stands
 * alone; the host's parsed-style result must stay assignable to it, which
 * `SurfaceDeps.style` enforces at its call site (rename a field upstream
 * and tsc fails there, not here).
 */
export interface HtmlStyle {
  /** validated text props per selector (`text`, `heading`, `heading.level-2`,
   *  `caption`, `strong`, `em`, …) */
  styles?: Record<string, TextStyleProps>;
  /** page geometry (margin normalized to "x, y"; paper name) */
  page?: { margin?: string; size?: string };
  /** the bare `figure` rule's defaults */
  figureDefaults?: { width?: string; placement?: string };
  /** per-figure placement keyed by label (`figure#fig:x`) */
  objectLayouts?: Record<string, { at?: string; width?: string; wrap?: boolean }>;
}

/**
 * One block of markdown and its range in the buffer. The host computes
 * these (it owns the buffer and its block scanner) and hands them to
 * `render` — so the surface needs no markdown parser of its own.
 */
export interface SurfaceBlock {
  index: number;
  start: number;
  end: number;
  kind: 'para' | 'heading' | 'figure' | 'other';
}

export interface RenderOpts {
  /** block index → 1-based page it starts on, from the last compile */
  pages?: Map<number, number>;
  pageCount?: number;
  /** the page boundaries predate the current buffer (edits since compile) */
  stale?: boolean;
}

export interface SurfaceDeps {
  /** replace md[start,end) with newMd — a *content* edit, routed to the .md */
  spliceMd: (start: number, end: number, newMd: string) => void;
  /** md-relative image path → loadable URL ('' when unresolvable) */
  imgSrc: (rel: string) => string;
  /** the document's parsed stylesheet, re-read each render (fonts, sizes,
   *  page geometry, figure placement); inline braces still win over it */
  style?: () => HtmlStyle;
  /** a block took the caret (index into the last render's blocks) — the host
   *  scrolls its md buffer to that block, like clicking a paragraph in Page */
  onBlockFocus?: (index: number) => void;
  /** the caret entered/left a block: the host may lock its own editor while
   *  true, so an in-page edit is committed before source editing resumes */
  onEditLock?: (locked: boolean) => void;
  // Reserved for the drag rung, deliberately absent until something calls
  // them: `setStyleRule` (a *presentation* edit → the .style) and
  // `canDiscard` (host gate before an action would drop unsaved .md).
}

/** what any editing surface must offer the host */
export interface Surface {
  readonly element: HTMLElement;
  /** render content + its blocks + the resolved style into an editable subtree */
  render(md: string, blocks: readonly SurfaceBlock[], opts?: RenderOpts): void;
  /** which block covers this md offset (-1 = none) — editor↔surface sync */
  blockIndexAt(mdOffset: number): number;
  scrollToBlock(i: number): void;
}
