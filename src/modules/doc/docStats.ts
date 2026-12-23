/**
 * Word count + submission checklist for doc mode (pure, unit-tested).
 * The checklist mirrors the sanity pass you'd do before uploading to a
 * journal: frontmatter completeness, citations resolved, figure files
 * present, page/word budgets from frontmatter (`pages-max`, `words-max`).
 */

import { frontmatterField } from '../cite/parseBib';

/** Prose word count: frontmatter, code, images, include lines and inline
 *  citations are dropped (journals exclude references from limits). */
export function wordCount(md: string): number {
  const t = md
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^!INCLUDE\[.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[@[^\]]+\]/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]/g, ' ');
  return t.match(/\S+/g)?.length ?? 0;
}

/** `words-max: N` in frontmatter, else 0 (no budget). */
export function wordsMax(md: string): number {
  return Number(frontmatterField(md, 'words-max')) || 0;
}

/** Image targets (paths only, anchors/titles stripped), in order. */
export function imagePaths(md: string): string[] {
  return [...md.matchAll(/!\[[^\]]*\]\(\s*([^)\s#]+)/g)].map((m) => m[1]);
}

export interface CheckRow {
  state: 'ok' | 'warn' | 'bad';
  text: string;
}

export interface ChecklistCtx {
  words: number;
  wordsMax: number;
  pages?: number; // last compiled page count, undefined before first render
  pagesMax: number;
  bibField: string;
  bibLoaded: boolean;
  unknownKeys: string[];
  /** image paths that do not exist on the server (resolved by the caller) */
  missingFigures: string[];
  figureCount: number;
}

export function buildChecklist(md: string, ctx: ChecklistCtx): CheckRow[] {
  const rows: CheckRow[] = [];
  const field = (name: string) => frontmatterField(md, name);

  rows.push(field('title')
    ? { state: 'ok', text: `title: ${field('title')}` }
    : { state: 'bad', text: 'frontmatter `title:` missing' });

  rows.push(field('author')
    ? { state: 'ok', text: 'author present' }
    : { state: 'warn', text: 'frontmatter `author:` missing' });

  rows.push(/^#{1,3}\s+abstract\b/im.test(md)
    ? { state: 'ok', text: 'abstract section present' }
    : { state: 'warn', text: 'no `# Abstract` heading' });

  rows.push(field('keywords')
    ? { state: 'ok', text: 'keywords present' }
    : { state: 'warn', text: 'frontmatter `keywords:` missing' });

  if (!ctx.bibField) {
    rows.push({ state: 'bad', text: 'frontmatter `bibliography:` missing — no references' });
  } else if (!ctx.bibLoaded) {
    rows.push({ state: 'bad', text: `bibliography "${ctx.bibField}" did not load` });
  } else if (ctx.unknownKeys.length) {
    rows.push({ state: 'bad', text: `citations not in library: ${ctx.unknownKeys.join(', ')}` });
  } else {
    rows.push({ state: 'ok', text: 'all citations resolve in the library' });
  }

  const budget = ctx.wordsMax > 0 ? ` / ${ctx.wordsMax.toLocaleString()}` : '';
  rows.push(ctx.wordsMax > 0 && ctx.words > ctx.wordsMax
    ? { state: 'bad', text: `${ctx.words.toLocaleString()}${budget} words — over budget` }
    : { state: 'ok', text: `${ctx.words.toLocaleString()}${budget} words` });

  if (ctx.pages !== undefined && ctx.pagesMax > 0) {
    rows.push(ctx.pages > ctx.pagesMax
      ? { state: 'bad', text: `${ctx.pages} / ${ctx.pagesMax} pages — over budget (try Fit)` }
      : { state: 'ok', text: `${ctx.pages} / ${ctx.pagesMax} pages` });
  } else if (ctx.pages !== undefined) {
    rows.push({ state: 'ok', text: `${ctx.pages} pages (no "pages-max" budget set)` });
  } else {
    rows.push({ state: 'warn', text: 'page count unknown — press Render first' });
  }

  rows.push(ctx.missingFigures.length
    ? { state: 'bad', text: `figure files missing: ${ctx.missingFigures.join(', ')}` }
    : { state: 'ok', text: `${ctx.figureCount} figure${ctx.figureCount === 1 ? '' : 's'}, all files found` });

  return rows;
}
