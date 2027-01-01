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
 *  package.json, which the file panel happily lists. Images count: the gel
 *  view restores through the same active-file path (openByPath routes it). */
export const RESTORABLE = /\.(md|markdown|svg|bib|style|png|jpe?g|webp|csv|tsv|tab|plot\.json)$/i;

export const SESSION_KEY = 'ink.session';
/** The single-path entry written before this module existed: still read, once. */
export const LEGACY_KEY = 'ink.lastFile';

export interface Session {
  /** Every open work file, in the order they were opened. */
  open: string[];
  /** Which of them was on screen. */
  active: string | null;
  /** The .bib the refs table holds. A text tab and the manager table are two
   *  views of the same file, and `open` alone cannot tell them apart. */
  library?: string | null;
  /** True when the table (refs mode) was on screen — `active` cannot say it,
   *  because the same .bib can sit in the table and in a text tab at once. */
  tableShown?: boolean;
}

const isDoc = (p: string): boolean => /\.(md|markdown)$/i.test(p);
const isFigure = (p: string): boolean => /\.svg$/i.test(p);
const isText = (p: string): boolean => /\.(style|bib)$/i.test(p);

/** What the strip holds, minus anything a reload cannot make sense of. */
export function serializeSession(s: Session): string {
  const open = [...new Set(s.open)].filter((p) => RESTORABLE.test(p));
  const active = s.active && open.includes(s.active) ? s.active : null;
  // omit the key when there is no library: sessions written before it existed
  // and ones without a bib stay byte-identical to the old shape
  const library = s.library && open.includes(s.library) && /\.bib$/i.test(s.library) ? s.library : null;
  if (!library) return JSON.stringify({ open, active });
  return s.tableShown && active === library
    ? JSON.stringify({ open, active, library, tableShown: true })
    : JSON.stringify({ open, active, library });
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
  const lib = saved && typeof saved.library === 'string' ? saved.library : null;
  open = [...new Set(open)].filter((p) => RESTORABLE.test(p));
  if (open.length === 0) return null;
  // an active that is not in the set (closed, deleted, hand-edited) would open
  // a second copy of it, so fall back to the most recent one
  const kept = active && open.includes(active) ? active : open[open.length - 1];
  const library = lib && open.includes(lib) && /\.bib$/i.test(lib) ? lib : null;
  // omit the new keys when absent so old sessions compare equal to the old shape
  if (!library) return { open, active: kept };
  const tableShown = saved?.tableShown === true && kept === library;
  return tableShown ? { open, active: kept, library, tableShown } : { open, active: kept, library };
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
  /** every `.style`/`.bib` in the set, in open order — the strip holds one
   *  tab each (the pane shows only the active one) */
  texts: string[];
  library: string | null;
  /** the table (not a text tab of the same file) was on screen */
  libraryShown: boolean;
  active: string;
} {
  const active = s.active ?? s.open[s.open.length - 1];
  // the library is the refs view of its .bib: it still counts as `text` for
  // the tab strip, and App decides whether to show the table or the text
  const library = s.library && s.open.includes(s.library) && /\.bib$/i.test(s.library) ? s.library : null;
  return {
    tabs: s.open.filter((p) => isDoc(p) && p !== active),
    figure: [...s.open].reverse().find((p) => isFigure(p) && p !== active) ?? null,
    texts: s.open.filter((p) => isText(p) && p !== active),
    library,
    libraryShown: !!library && s.tableShown === true && active === library,
    active,
  };
}
