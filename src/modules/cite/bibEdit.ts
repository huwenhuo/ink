/**
 * Surgical BibTeX text editing for the refs manager: only the edited
 * entry's source span is rewritten (re-serialized canonically), every
 * other byte — comments, @string macros, sibling entries — stays
 * identical. Pure functions, unit-tested in test/bibedit.test.ts.
 */

import { parseBib, type BibEntry } from './parseBib';

export function serializeEntry(type: string, key: string, fields: Record<string, string>): string {
  const lines = Object.entries(fields)
    .filter(([, v]) => v.trim() !== '')
    .map(([k, v]) => `  ${k} = {${v}},`);
  return `@${type}{${key},${lines.length > 0 ? `\n${lines.join('\n')}\n` : ''}}`;
}

function spliceOut(text: string, entry: BibEntry, replacement: string): string | null {
  if (text.slice(entry.start, entry.end) === entry.raw) {
    return text.slice(0, entry.start) + replacement + text.slice(entry.end);
  }
  const i = text.indexOf(entry.raw); // stale offsets: locate by content
  return i < 0 ? null : text.slice(0, i) + replacement + text.slice(i + entry.raw.length);
}

/** Replace one entry's fields (unknown fields preserved by the caller). */
export function editEntry(text: string, entry: BibEntry, fields: Record<string, string>): string {
  return spliceOut(text, entry, serializeEntry(entry.type, entry.key, fields)) ?? text;
}

export function removeEntry(text: string, entry: BibEntry): string {
  return spliceOut(text, entry, '') ?? text;
}

export function appendEntry(text: string, type: string, key: string, fields: Record<string, string>): string {
  const sep = text.endsWith('\n') ? '\n' : '\n\n';
  return `${text}${sep}${serializeEntry(type, key, fields)}\n`;
}

/** `base`, then base a, b, c… — first key not already in the library. */
export function uniqueKey(text: string, base: string): string {
  const used = new Set(parseBib(text).map((e) => e.key.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 0; i < 26; i++) {
    const k = `${base}${String.fromCharCode(97 + i)}`;
    if (!used.has(k.toLowerCase())) return k;
  }
  return `${base}x${Date.now()}`;
}
