/**
 * The csv/tsv model behind the table editor — pure text↔grid, no DOM, so it
 * is unit-tested. The grid edits this model; serializeCsv writes it back as
 * plain text (the file stays the truth: diffable, vim- and R-friendly).
 */

export interface CsvModel {
  delim: string;
  eol: string; // '\n' or '\r\n' — preserved from the file on write
  trailingNewline: boolean;
  headers: string[];
  rows: string[][];
}

/** The plot spec — the same shape scripts/plot.py reads from <stem>.plot.json.
 *  The GUI edits x/y/group/plot/error; the rest (labels, backend, …) can stay
 *  hand-written — unknown keys survive a round trip. */
export interface PlotSpec {
  plot: string;
  x: string | null;
  y: string | null;
  group: string | null;
  error: string;
  log_x: boolean;
  log_y: boolean;
  xlabel: string;
  ylabel: string;
  title: string;
  ylim: [number | null, number | null] | null;
  /** inches, or a unit string: "8.9cm", "90mm", "3.5in" (plot.py converts) */
  width: number | string;
  height: number | string;
  dpi: number;
  colors: string[] | null;
  /** base stroke weights at the reference 4.0x3.2 size (fonts never scale) */
  lw: number;
  ms: number;
  // ticks & spacing (the plot panel's left column; all optional on disk)
  xtick_vals: (number | string)[] | null;
  xtick_lbls: (number | string)[] | null;
  xtick_n: number | null;
  xangle: number;
  ytick_vals: (number | string)[] | null;
  ytick_lbls: (number | string)[] | null;
  ytick_n: number | null;
  yangle: number;
  tick_fs: number | null;
  group_gap: number;
  bar_gap: number;
  point_size: number;
  [extra: string]: unknown;
}

export const PLOT_DEFAULTS: PlotSpec = {
  plot: 'bar',
  x: null,
  y: null,
  group: null,
  error: 'sem',
  log_x: false,
  log_y: false,
  xlabel: '',
  ylabel: '',
  title: '',
  ylim: null,
  width: 4.0,
  height: 3.2,
  dpi: 200,
  colors: null,
  lw: 1.0,
  ms: 3.0,
  xtick_vals: null,
  xtick_lbls: null,
  xtick_n: null,
  xangle: 0,
  ytick_vals: null,
  ytick_lbls: null,
  ytick_n: null,
  yangle: 0,
  tick_fs: null,
  group_gap: 0.2,
  bar_gap: 0.08,
  point_size: 14,
};

export function mergeSpec(raw: unknown): PlotSpec {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { ...PLOT_DEFAULTS, ...(o as Partial<PlotSpec>) };
}

/** Mirror of plot.py's to_in: 3.5 | "9cm" | "89mm" | "3.5in" -> inches. */
export function toInches(v: number | string | null | undefined, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  if (typeof v === 'string') {
    const m = v.trim().match(/^([\d.]+)\s*(in|inch|inches|cm|mm)?$/i);
    const n = m ? parseFloat(m[1]) : NaN;
    if (Number.isFinite(n) && n > 0) {
      const u = (m?.[2] ?? 'in').toLowerCase();
      return u === 'mm' ? n / 25.4 : u === 'cm' ? n / 2.54 : n;
    }
  }
  return fallback;
}

/** RFC-4180-ish: quoted fields, "" escapes, newlines inside quotes. Blank
 *  trailing lines are dropped (plot.py does the same); the delimiter comes
 *  from the header line — tabs win only when they clearly outnumber commas. */
export function parseCsv(text: string): CsvModel {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const headerLine = text.split(/\r?\n/, 1)[0] ?? '';
  const tabs = (headerLine.match(/\t/g) ?? []).length;
  const commas = (headerLine.match(/,/g) ?? []).length;
  const delim = tabs > 0 && tabs >= commas ? '\t' : ',';

  const grid: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    grid.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
    } else if (c === delim) pushField();
    else if (c === '\n') pushRow();
    else if (c === '\r' && text[i + 1] === '\n') {
      pushRow();
      i++;
    } else field += c;
  }
  if (field !== '' || row.length || (grid.length === 0 && text !== '')) pushRow();
  const trailingNewline = text.endsWith('\n');
  while (grid.length && grid[grid.length - 1].every((f) => f === '')) grid.pop();

  const headers = (grid[0] ?? []).map((h) => h.trim());
  const rows = grid.slice(1).map((r) => {
    const out = r.map((v) => v.trim());
    while (out.length < headers.length) out.push('');
    return out.slice(0, Math.max(headers.length, 1));
  });
  return { delim, eol, trailingNewline, headers, rows };
}

const needsQuote = (v: string, delim: string): boolean =>
  v.includes(delim) || v.includes('"') || v.includes('\n') || v.includes('\r');

export function serializeCsv(m: CsvModel): string {
  const line = (cells: string[]): string =>
    cells.map((v) => (needsQuote(v, m.delim) ? `"${v.replaceAll('"', '""')}"` : v)).join(m.delim);
  const lines = [line(m.headers), ...m.rows.map(line)];
  return m.trailingNewline ? lines.join(m.eol) + m.eol : lines.join(m.eol);
}

/** First text column -> x, first numeric column -> y, a second text column
 *  -> group (bar charts love a group). Mirrors plot.py's guess_spec. */
export function guessSpec(m: CsvModel): PlotSpec {
  const isNum = (ci: number): boolean => {
    let any = false;
    for (const r of m.rows) {
      const v = (r[ci] ?? '').trim();
      if (v === '') continue;
      const f = Number(v);
      if (!Number.isFinite(f)) return false;
      any = true;
    }
    return any;
  };
  const text: string[] = [];
  const num: string[] = [];
  m.headers.forEach((h, ci) => (isNum(ci) ? num : text).push(h));
  const spec = { ...PLOT_DEFAULTS };
  spec.x = text[0] ?? m.headers[0] ?? null;
  spec.y = num[0] ?? m.headers[m.headers.length - 1] ?? null;
  spec.group = text.length > 1 ? text[1] : null;
  return spec;
}
