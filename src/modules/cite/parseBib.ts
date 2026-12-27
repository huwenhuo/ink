/**
 * Pure helpers for the cite panel — no DOM, unit-tested in
 * test/parseBib.test.ts. A pragmatic BibTeX subset: entries with
 * brace/quoted/bare values, nested braces, @string macros (incl. month
 * macros and `#` concatenation), @comment/@preamble skipped. No LaTeX
 * evaluation; values keep inner braces (the panel strips them for display).
 */

export interface BibEntry {
  key: string;
  type: string;
  fields: Record<string, string>;
  /** source span of the whole `@type{...}` (for surgical edits) */
  raw: string;
  start: number;
  end: number;
}

/** Position of the brace/paren matching the one at `open` (which must be one). */
function findMatch(s: string, open: number): number {
  const closeChar = s[open] === '{' ? '}' : ')';
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === s[open]) depth++;
    else if (s[i] === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return s.length;
}

/** Read a BibTeX value (braced / quoted / bare macro|number, `#` joins) at `pos`. */
function readValueAt(s: string, pos: number, macros: Map<string, string>): { value: string; next: number } {
  let value = '';
  let p = pos;
  for (;;) {
    while (p < s.length && /\s/.test(s[p])) p++;
    if (p >= s.length) break;
    const c = s[p];
    if (c === '{') {
      const close = findMatch(s, p);
      value += s.slice(p + 1, close);
      p = close + 1;
    } else if (c === '"') {
      let i = p + 1;
      let depth = 0;
      while (i < s.length && !(s[i] === '"' && depth === 0)) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}') depth--;
        i++;
      }
      value += s.slice(p + 1, i);
      p = i + 1;
    } else {
      const m = /^[^\s,=#}]+/.exec(s.slice(p));
      if (!m) break;
      const tok = m[0];
      value += macros.get(tok.toLowerCase()) ?? tok;
      p += tok.length;
    }
    const after = /^\s*#/.exec(s.slice(p));
    if (!after) break;
    p += after[0].length;
  }
  return { value, next: p };
}

export function parseBib(text: string): BibEntry[] {
  const macros = new Map<string, string>();
  const entries: BibEntry[] = [];
  let i = 0;
  for (;;) {
    const at = text.indexOf('@', i);
    if (at < 0) break;
    let j = at + 1;
    while (j < text.length && /\s/.test(text[j])) j++;
    let k = j;
    while (k < text.length && /[A-Za-z]/.test(text[k])) k++;
    const type = text.slice(j, k).toLowerCase();
    if (!type) {
      i = at + 1;
      continue;
    }
    while (k < text.length && text[k] !== '{' && text[k] !== '(') k++;
    if (k >= text.length) break;
    const close = findMatch(text, k);
    const body = text.slice(k + 1, close);
    i = close + 1;
    if (type === 'comment' || type === 'preamble') continue;
    if (type === 'string') {
      const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*=\s*/.exec(body);
      if (m) macros.set(m[1].toLowerCase(), readValueAt(body, m[0].length, macros).value);
      continue;
    }
    const cm = body.indexOf(',');
    const key = (cm < 0 ? body : body.slice(0, cm)).trim();
    const fields: Record<string, string> = {};
    let p = cm < 0 ? body.length : cm + 1;
    for (;;) {
      const fm = /^\s*([A-Za-z][A-Za-z0-9_-]*)\s*=\s*/.exec(body.slice(p));
      if (!fm) break;
      const { value, next } = readValueAt(body, p + fm[0].length, macros);
      fields[fm[1].toLowerCase()] = value;
      p = next;
      const comma = /^\s*,/.exec(body.slice(p));
      if (!comma) break;
      p += comma[0].length;
    }
    if (key) entries.push({ key, type, fields, raw: text.slice(at, close + 1), start: at, end: close + 1 });
  }
  return entries;
}

/** Cite keys used in pandoc markdown: `[@a]`, `[@a, p. 5; @b]`, `[-@c]`, `![@a]`.
 *  Markdown links (`[text](url)`) are skipped. */
export function citeKeys(md: string): string[] {
  const keys: string[] = [];
  const re = /\[([^\]]*)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    if (md[m.index + m[0].length] === '(') continue; // a link, not a cite
    if (!m[1].includes('@')) continue;
    for (const part of m[1].split(';')) {
      const km = /(?:^|\s)-?@([A-Za-z0-9_:-]+)/.exec(part.trim());
      if (km) keys.push(km[1]);
    }
  }
  return keys;
}

/** Join an absolute doc path with a frontmatter ref like `../refs/library.bib`. */
export function resolveBibPath(docPath: string, ref: string): string {
  const dir = docPath.slice(0, docPath.lastIndexOf('/'));
  const out: string[] = [];
  for (const p of `${dir}/${ref}`.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return `/${out.join('/')}`;
}

/** `name: value` from the leading `---` frontmatter block ('' if absent). */
export function frontmatterField(md: string, name: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return '';
  const p = new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, 'm').exec(m[1]);
  return p ? p[1].replace(/^["']|["']$/g, '') : '';
}

/** Display helpers (brace-stripped, single-line). */
export function bibDisplayTitle(e: BibEntry): string {
  return (e.fields.title ?? e.key).replace(/[{}]/g, '').trim();
}

/** `keywords` split into tag strings (brace-stripped, no empties). */
export function tagList(e: BibEntry): string[] {
  return (e.fields.keywords ?? '')
    .split(',')
    .map((t) => t.replace(/[{}]/g, '').trim())
    .filter(Boolean);
}

export function bibDisplayAuthor(e: BibEntry): string {
  const a = (e.fields.author ?? e.fields.editor ?? '').replace(/[{}]/g, '');
  if (!a) return e.fields.organization ?? e.fields.publisher ?? '';
  const first = a.split(/\s+and\s+/)[0].trim();
  const comma = first.indexOf(',');
  return comma >= 0 ? first.slice(0, comma).trim() : first.split(/\s+/).slice(-1)[0];
}

/**
 * Where this record lives on the web: DOI → PMID (field or `pmid<id>`
 * clipper key) → url field → Google Scholar title/author search.
 * Empty string when there is nothing to search for.
 */
export function paperUrl(e: BibEntry): string {
  const doi = (e.fields.doi ?? '')
    .replace(/[{}]/g, '')
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  if (doi) return `https://doi.org/${doi}`;
  const pm = (e.fields.pmid ?? '').replace(/[{}]/g, '').trim();
  if (/^\d{4,10}$/.test(pm)) return `https://pubmed.ncbi.nlm.nih.gov/${pm}/`;
  const clip = /^pmid(\d+)$/i.exec(e.key);
  if (clip) return `https://pubmed.ncbi.nlm.nih.gov/${clip[1]}/`;
  const url = (e.fields.url ?? '').replace(/[{}]/g, '').trim();
  if (/^https?:\/\/\S+$/.test(url)) return url;
  const q = `${bibDisplayTitle(e)} ${e.fields.author ?? ''}`.replace(/\s+/g, ' ').trim();
  return q ? `https://scholar.google.com/scholar?q=${encodeURIComponent(q)}` : '';
}
