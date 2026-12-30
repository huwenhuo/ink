/**
 * Refs-manager import endpoints (server-side fetch: the browser can't
 * CORS doi.org / NCBI eutils).
 *   POST refs/doi      {doi}      -> {ok, entry} canonical BibTeX
 *   GET  refs/pubmed   ?query=..  -> {ok, results:[{pmid,title,authors,
 *                                    journal,year,doi}]}
 * Network calls are plain GETs to official APIs, 20 s timeout, no keys.
 */

import { allowedRoots, inkwellDir } from './ink-paths';

// ---- the bib the clipper writes into ---------------------------------------
/**
 * The client reports its current bib (the document's `bibliography:`, an
 * opened .bib tab, the refs manager's library) via POST refs/active-bib;
 * the clipper then appends THERE instead of the default library.bib.
 * Persisted under refs/. so a server restart keeps the last choice; a file
 * that has since vanished falls back to the default.
 */
let activeBib: string | null = null;
let activeBibLoaded = false;

async function activeBibStateFile(): Promise<string> {
  const { join } = await import('node:path');
  return join(inkwellDir(), 'refs', '.active-bib');
}

export async function setActiveBib(path: string): Promise<{ ok: boolean; errors?: string }> {
  const { resolve } = await import('node:path');
  const { writeFile, mkdir } = await import('node:fs/promises');
  const p = resolve(path);
  if (!/\.bib$/i.test(p)) return { ok: false, errors: 'not a .bib path' };
  if (!allowedRoots().some((r) => p.startsWith(r + '/'))) return { ok: false, errors: 'outside the allowed roots' };
  activeBib = p;
  activeBibLoaded = true;
  try {
    const f = await activeBibStateFile();
    await mkdir((await import('node:path')).dirname(f), { recursive: true });
    await writeFile(f, p);
  } catch {
    /* in-memory still wins for this server's lifetime */
  }
  return { ok: true };
}

async function getActiveBib(): Promise<string | null> {
  if (!activeBibLoaded) {
    activeBibLoaded = true;
    try {
      const { readFile } = await import('node:fs/promises');
      const p = (await readFile(await activeBibStateFile(), 'utf8')).trim();
      activeBib = p.endsWith('.bib') ? p : null;
    } catch {
      activeBib = null;
    }
  }
  if (!activeBib) return null;
  // A missing file is fine when its folder exists — that is a fresh
  // project's bibliography: the clip creates. If even the folder is gone
  // (deleted bib, moved inkwell), fall back to the default library.
  try {
    const { access } = await import('node:fs/promises');
    await access(activeBib);
  } catch {
    try {
      const { access } = await import('node:fs/promises');
      const { dirname } = await import('node:path');
      await access(dirname(activeBib));
    } catch {
      return null;
    }
  }
  return activeBib;
}

export interface PubmedHit {
  pmid: string;
  title: string;
  authors: string[];
  journal: string;
  year: string;
  doi: string;
}

const TIMEOUT_MS = 20_000;

export async function importDoi(doi: string): Promise<{ ok: boolean; entry?: string; errors?: string }> {
  if (!/^10\.\d{4,9}\/\S+$/.test(doi)) return { ok: false, errors: `not a DOI: ${doi}` };
  try {
    // doi.org content negotiation; api.crossref.org itself 406s x-bibtex
    const r = await fetch(`https://doi.org/${encodeURIComponent(doi)}`, {
      headers: { Accept: 'application/x-bibtex' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) return { ok: false, errors: `doi.org ${r.status} ${r.statusText}` };
    const entry = (await r.text()).trim();
    if (!entry.startsWith('@')) return { ok: false, errors: 'doi.org returned no BibTeX' };
    return { ok: true, entry };
  } catch (e) {
    return { ok: false, errors: e instanceof Error ? e.message : String(e) };
  }
}

/** Pure: eutils esummary JSON -> hits (unit-tested with a fixture). */
export function parseEsummary(json: unknown): PubmedHit[] {
  const root = json as {
    result?: { uids?: string[] } & Record<string, {
      title?: string;
      source?: string;
      fulljournalname?: string;
      pubdate?: string;
      authors?: { name?: string }[];
      articleids?: { idtype?: string; id?: string }[];
    }>;
  };
  const result = root?.result;
  if (!result) return [];
  const uids = result.uids ?? Object.keys(result).filter((k) => /^\d+$/.test(k));
  const hits: PubmedHit[] = [];
  for (const uid of uids) {
    const r = result[uid];
    if (!r || typeof r !== 'object') continue;
    hits.push({
      pmid: uid,
      title: r.title ?? '',
      authors: (r.authors ?? []).map((a) => a.name ?? '').filter(Boolean),
      journal: r.fulljournalname || r.source || '',
      year: (r.pubdate ?? '').slice(0, 4),
      doi: r.articleids?.find((a) => a.idtype === 'doi')?.id ?? '',
    });
  }
  return hits;
}

/**
 * Browser clipper target: append the paper (by DOI, or PMID when no DOI)
 * straight into the canonical library.bib with `keywords = {to-read}`.
 * Dedupes by key or DOI; creates the file/dir if missing. The refs
 * manager's FileWatcher picks the write up live.
 */
export async function clipToLibrary(
  doi: string,
  pmid: string,
): Promise<{ ok: boolean; key?: string; path?: string; dup?: boolean; errors?: string }> {
  const { appendEntry, uniqueKey } = await import('../src/modules/cite/bibEdit');
  const { parseBib } = await import('../src/modules/cite/parseBib');
  const { readFile, writeFile, mkdir } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  const d = doi.trim().replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  const p = pmid.trim().replace(/^PMID:?/i, '');
  let type = 'article';
  let key = '';
  let fields: Record<string, string> = {};
  if (d) {
    const r = await importDoi(d);
    if (!r.ok || !r.entry) return { ok: false, errors: r.errors ?? 'doi import failed' };
    const e = parseBib(r.entry)[0];
    if (!e) return { ok: false, errors: 'could not parse the returned BibTeX' };
    type = e.type;
    key = e.key;
    fields = e.fields;
  } else if (p) {
    if (!/^\d{4,10}$/.test(p)) return { ok: false, errors: `not a PMID: ${p}` };
    const sum = await fetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${p}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!sum.ok) return { ok: false, errors: `esummary ${sum.status}` };
    const hit = parseEsummary(await sum.json())[0];
    if (!hit) return { ok: false, errors: `PubMed ${p} not found` };
    if (hit.doi) return clipToLibrary(hit.doi, ''); // prefer the full doi.org record
    key = `pmid${p}`;
    fields = { author: hit.authors.join(' and '), title: hit.title, journal: hit.journal, year: hit.year };
  } else {
    return { ok: false, errors: 'clip needs a doi or pmid' };
  }
  const path =
    (await getActiveBib()) ?? process.env.INK_BIB_PATH ?? `${inkwellDir()}/refs/library.bib`;
  let text = '';
  try {
    text = await readFile(path, 'utf8');
  } catch {
    await mkdir(dirname(path), { recursive: true });
  }
  const doiWant = (fields.doi ?? '').trim().toLowerCase();
  if (
    parseBib(text).some(
      (e) =>
        e.key.toLowerCase() === key.toLowerCase() ||
        (doiWant !== '' && (e.fields.doi ?? '').trim().toLowerCase() === doiWant),
    )
  ) {
    return { ok: true, key, path, dup: true };
  }
  fields.keywords = fields.keywords ? `${fields.keywords}, to-read` : 'to-read';
  const finalKey = uniqueKey(text, key);
  await writeFile(path, appendEntry(text, type, finalKey, fields));
  return { ok: true, key: finalKey, path };
}

export async function pubmedSearch(query: string): Promise<{ ok: boolean; results?: PubmedHit[]; errors?: string }> {
  try {
    const es = await fetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=20&term=${encodeURIComponent(query)}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!es.ok) return { ok: false, errors: `esearch ${es.status}` };
    const esJson = (await es.json()) as { esearchresult?: { idlist?: string[] } };
    const ids = esJson.esearchresult?.idlist ?? [];
    if (ids.length === 0) return { ok: true, results: [] };
    const sum = await fetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!sum.ok) return { ok: false, errors: `esummary ${sum.status}` };
    return { ok: true, results: parseEsummary(await sum.json()) };
  } catch (e) {
    return { ok: false, errors: e instanceof Error ? e.message : String(e) };
  }
}
