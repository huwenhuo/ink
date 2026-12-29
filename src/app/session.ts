/**
 * Session restore: what a reload should bring back. Pure on purpose — `App`
 * reads and writes `localStorage` and does the opening, this decides what is
 * worth remembering and in what order to put it back.
 *
 * One entry per *set*, not per open: the old `ink.lastFile` held a single path,
 * so the strip came back with only whatever was opened last — and refs mode
 * counted as an open, so pressing 📚 was enough to lose the figure.
 */

/** Only real work files get restored — not app chrome like index.html or
 *  package.json, which the file panel happily lists. */
export const RESTORABLE = /\.(md|markdown|svg|bib|style)$/i;

export const SESSION_KEY = 'ink.session';
/** The single-path entry written before this module existed: still read, once. */
export const LEGACY_KEY = 'ink.lastFile';

export interface Session {
  /** Every open work file, in the order they were opened. */
  open: string[];
  /** Which of them was on screen. */
  active: string | null;
}

const isDoc = (p: string): boolean => /\.(md|markdown)$/i.test(p);
const isFigure = (p: string): boolean => /\.svg$/i.test(p);
const isText = (p: string): boolean => /\.(style|bib)$/i.test(p);

/** What the strip holds, minus anything a reload cannot make sense of. */
export function serializeSession(s: Session): string {
  const open = [...new Set(s.open)].filter((p) => RESTORABLE.test(p));
  return JSON.stringify({ open, active: s.active && open.includes(s.active) ? s.active : null });
}

/** `raw` is `ink.session`, `legacy` the old `ink.lastFile` (read for one
 *  release so an upgrade does not lose the open file). */
export function parseSession(raw: string | null, legacy: string | null): Session | null {
  let saved: Partial<Session> | null = null;
  if (raw) {
    try {
      saved = JSON.parse(raw) as Partial<Session>;
    } catch {
      saved = null; // a corrupt entry is no better than none: fall back to legacy
    }
  }
  const listed = saved && Array.isArray(saved.open) ? saved.open : [];
  let open = (saved ? listed : legacy ? [legacy] : []).filter(
    (p): p is string => typeof p === 'string',
  );
  const active = saved ? (typeof saved.active === 'string' ? saved.active : null) : legacy;
  open = [...new Set(open)].filter((p) => RESTORABLE.test(p));
  if (open.length === 0) return null;
  // an active that is not in the set (closed, deleted, hand-edited) would open
  // a second copy of it, so fall back to the most recent one
  return { open, active: active && open.includes(active) ? active : open[open.length - 1] };
}

/**
 * The order to put the files back. Markdown goes in as tabs *without being
 * entered*: entering compiles, and a typst compile per doc at startup is the
 * slowest possible way to say "open". The figure is parsed (cheap, and only one
 * can be open at a time anyway). The active file opens last, so the app ends in
 * the mode the user left it in. A `.bib`/`.style` that was not on screen comes
 * back too, but loaded *behind* the screen: there is one text pane, so showing
 * it would cover the figure it was only visiting, and its tab is one click away.
 * Last one wins — one pane cannot hold two.
 */
export function restorePlan(s: Session): {
  tabs: string[];
  figure: string | null;
  text: string | null;
  active: string;
} {
  const active = s.active ?? s.open[s.open.length - 1];
  return {
    tabs: s.open.filter((p) => isDoc(p) && p !== active),
    figure: [...s.open].reverse().find((p) => isFigure(p) && p !== active) ?? null,
    text: [...s.open].reverse().find((p) => isText(p) && p !== active) ?? null,
    active,
  };
}
