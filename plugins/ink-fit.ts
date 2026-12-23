/**
 * Fit-to-N-pages solver. Deterministic knob loop around compileDoc:
 *   1. figure widths  −5 % steps (floor 30 %)
 *   2. page margins   −0.25 cm / −0.1 in steps (floor 1.25 cm / 0.5 in)
 *   3. body font size −0.5 pt steps (floor 9 pt)
 * Each attempt rewrites the markdown buffer (pure functions below, unit
 * tested in test/fitknobs.test.ts) and compiles it — the real pipeline,
 * so page counts are real. Returns the best markdown found + a human
 * proposal; Apply on the client writes it as one ordinary edit.
 */

import { compileDoc, frontmatterValue } from './ink-compile';

export interface FitResult {
  ok: boolean;
  target: number;
  pagesBefore: number;
  pagesAfter: number;
  /** rewritten markdown when an improvement was found */
  md?: string;
  /** human-readable knob changes, e.g. "figures 42→32 %" */
  proposal: string[];
  /** honest advice when the knobs cannot reach the target */
  advice?: string;
  errors?: string;
}

/** Shrink every `width=NN%` figure attribute by stepPct (floor 30). */
export function shrinkFigureWidths(md: string, stepPct: number): string {
  return md.replace(/width=(\d+)%/g, (_, n: string) => `width=${Math.max(30, Number(n) - stepPct)}%`);
}

/** Insert or replace `name: value` in the leading frontmatter block. */
export function setFrontmatter(md: string, name: string, value: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return `---\n${name}: ${value}\n---\n\n${md}`;
  const line = new RegExp(`^[ \\t]*${name}:.*\\n?`, 'm');
  const body = line.test(m[1]) ? m[1].replace(line, `${name}: ${value}\n`) : `${m[1]}\n${name}: ${value}`;
  return `---\n${body}\n---${md.slice(m[0].length)}`;
}

/** `2cm` -> {n:2, unit:'cm'} ('' unit kept verbatim). */
function parseLen(v: string): { n: number; unit: string } | null {
  const m = /^([\d.]+)\s*(in|cm|pt|em)?$/i.exec(v.trim());
  return m ? { n: parseFloat(m[1]), unit: (m[2] ?? 'pt').toLowerCase() } : null;
}

async function tryCompile(path: string, md: string): Promise<number | null> {
  const r = await compileDoc(path, md, 'pdf');
  return r.ok ? (r.pages ?? null) : null;
}

export async function fitDoc(path: string, mdText: string, target: number): Promise<FitResult> {
  const base = await compileDoc(path, mdText, 'pdf');
  if (!base.ok) {
    return { ok: false, target, pagesBefore: 0, pagesAfter: 0, proposal: [], errors: base.errors };
  }
  const before = base.pages ?? 0;
  if (before <= target) {
    return { ok: true, target, pagesBefore: before, pagesAfter: before, proposal: [`already ${before} ≤ ${target} pages`] };
  }

  let bestMd = mdText;
  let bestPages = before;
  const proposal: string[] = [];

  const accept = async (md: string, label: string): Promise<boolean> => {
    const pages = await tryCompile(path, md);
    if (pages !== null && pages < bestPages) {
      bestMd = md;
      bestPages = pages;
      proposal.push(label);
      return bestPages <= target;
    }
    return false;
  };

  // knob 1: figure widths
  const widths = [...mdText.matchAll(/width=(\d+)%/g)].map((m) => Number(m[1]));
  if (widths.length > 0) {
    const floor = Math.max(30, Math.min(...widths) - 25); // at most −25 % off the smallest
    for (let step = 5; Math.min(...widths) - step >= floor; step += 5) {
      const md = shrinkFigureWidths(mdText, step);
      const pages = await tryCompile(path, md);
      if (pages !== null && pages < bestPages) {
        bestMd = md;
        bestPages = pages;
        const label = `figures ${widths.map((w) => `${w}→${Math.max(30, w - step)}%`).join(' ')} (${before}→${pages} pages)`;
        if (!proposal.some((p) => p.startsWith('figures'))) proposal.push(label);
        else proposal[proposal.findIndex((p) => p.startsWith('figures'))] = label;
        if (bestPages <= target) return { ok: true, target, pagesBefore: before, pagesAfter: bestPages, md: bestMd, proposal };
      }
    }
  }

  // knob 2: margins (from current frontmatter or the nature preset's 2 cm)
  {
    const cur = parseLen(frontmatterValue(bestMd, 'margins') || '2cm') ?? { n: 2, unit: 'cm' };
    const step = cur.unit === 'in' ? 0.1 : 0.25;
    const floor = cur.unit === 'in' ? 0.5 : 1.25;
    for (let v = cur.n - step; v >= floor - 1e-9; v -= step) {
      const nv = `${Math.round(v * 100) / 100}${cur.unit}`;
      const done = await accept(setFrontmatter(bestMd, 'margins', nv), `margins ${cur.n}${cur.unit}→${nv}`);
      if (done) return { ok: true, target, pagesBefore: before, pagesAfter: bestPages, md: bestMd, proposal };
    }
  }

  // knob 3: body font size
  {
    const cur = parseFloat(frontmatterValue(bestMd, 'font-size') || '10pt') || 10;
    for (let v = cur - 0.5; v >= 9 - 1e-9; v -= 0.5) {
      const nv = `${Math.round(v * 10) / 10}pt`;
      const done = await accept(setFrontmatter(bestMd, 'font-size', nv), `font ${cur}pt→${nv}`);
      if (done) return { ok: true, target, pagesBefore: before, pagesAfter: bestPages, md: bestMd, proposal };
    }
  }

  // last resort: every knob at its floor at once — a combination can cross
  // a page boundary that no single step did
  if (bestPages > target) {
    const unit = parseLen(frontmatterValue(bestMd, 'margins') || '2cm')?.unit ?? 'cm';
    const maxMd = setFrontmatter(
      setFrontmatter(shrinkFigureWidths(bestMd, 25), 'margins', unit === 'in' ? '0.5in' : '1.25cm'),
      'font-size',
      '9pt',
    );
    await accept(maxMd, 'all knobs at floors (figures 30 %, margins min, font 9 pt)');
  }

  const over = bestPages - target;
  const advice =
    bestPages <= target
      ? undefined
      : `knobs exhausted — still ${over} page${over > 1 ? 's' : ''} over: trim ~${over * 450} words or drop a figure`;
  return { ok: true, target, pagesBefore: before, pagesAfter: bestPages, md: bestPages < before ? bestMd : undefined, proposal, advice };
}
