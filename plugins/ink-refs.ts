/**
 * Refs-manager import endpoints (server-side fetch: the browser can't
 * CORS doi.org / NCBI eutils).
 *   POST refs/doi      {doi}      -> {ok, entry} canonical BibTeX
 *   GET  refs/pubmed   ?query=..  -> {ok, results:[{pmid,title,authors,
 *                                    journal,year,doi}]}
 * Network calls are plain GETs to official APIs, 20 s timeout, no keys.
 */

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
