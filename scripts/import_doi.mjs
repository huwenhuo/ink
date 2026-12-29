#!/usr/bin/env node
/**
 * Import BibTeX entries by DOI into inkwell/refs/library.bib.
 *   node scripts/import_doi.mjs 10.1038/nrc3305 10.1016/j.immunity.2013.05.012
 * Crossref returns canonical BibTeX (content negotiation); entries whose key
 * already exists are skipped. The M6 refs service will grow this into a UI;
 * the contract stays "library.bib is the store".
 */
import { appendFile, readFile } from 'node:fs/promises';

const out = process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]
  : process.env.INK_BIB_PATH
    ?? (process.env.INK_INKWELL
        ? `${process.env.INK_INKWELL}/refs/library.bib`
        : new URL('../inkwell/refs/library.bib', import.meta.url).pathname);

const dois = process.argv.slice(2).filter((a) => /^(10\.\d{4,9}\/\S+)$/.test(a));
if (dois.length === 0) {
  console.error('usage: node scripts/import_doi.mjs <doi> [<doi> …]');
  process.exit(1);
}

let existing = '';
try {
  existing = await readFile(out, 'utf8');
} catch {
  /* fresh library */
}

for (const doi of dois) {
  // doi.org content negotiation; api.crossref.org itself 406s x-bibtex
  const r = await fetch(`https://doi.org/${encodeURIComponent(doi)}`, {
    headers: { Accept: 'application/x-bibtex' },
    redirect: 'follow',
  });
  if (!r.ok) {
    console.error(`${doi}: ${r.status} ${r.statusText}`);
    continue;
  }
  const bib = (await r.text()).trim();
  const key = /@\w+\{([^,]+),/.exec(bib)?.[1] ?? '';
  if (key && existing.includes(`{${key},`)) {
    console.log(`${doi}: ${key} already in library, skipped`);
    continue;
  }
  await appendFile(out, `\n${bib}\n`);
  existing += bib;
  console.log(`${doi}: added ${key}`);
}
