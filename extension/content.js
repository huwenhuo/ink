// Finds the paper identifier on the current page: publisher meta tags
// (citation_doi et al. — Nature/Science/Cell/eLife/PNAS/bioRxiv all ship
// them), then URL shapes (doi.org links, PubMed pages).

function metaVal(name) {
  const el =
    document.querySelector(`meta[name="${name}" i]`) ||
    document.querySelector(`meta[property="${name}" i]`);
  return (el?.getAttribute('content') ?? '').trim();
}

function cleanDoi(raw) {
  return raw
    .replace(/^doi:\s*/i, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\/(?:doi\/)?/i, '')
    .replace(/[.,;)\]]+$/, '')
    .trim();
}

function findId() {
  let doi =
    metaVal('citation_doi') ||
    metaVal('dc.doi') ||
    metaVal('prism.doi') ||
    metaVal('doi') ||
    '';
  let pmid = metaVal('citation_pmid');
  const u = location.href;
  if (!doi) {
    const m =
      /doi\.org\/(10\.[^/?#&]+)/i.exec(u) ||
      /\/doi\/(?:full\/|abs\/|pdf\/)?(10\.[^/?#&]+)/i.exec(u);
    if (m) doi = m[1];
  }
  if (!pmid) {
    const m =
      /pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,10})/.exec(u) ||
      /ncbi\.nlm\.nih\.gov\/pubmed\/(\d{4,10})/.exec(u);
    if (m) pmid = m[1];
  }
  doi = cleanDoi(doi);
  if (doi && !/^10\.\d{4,9}\//.test(doi)) doi = '';
  return doi ? { doi } : pmid ? { pmid } : null;
}

// exported for chrome.scripting.executeScript fallback in background.js
// (must be self-contained when injected)
function inkFindId() {
  return (function () {
    const metaVal = (name) => {
      const el =
        document.querySelector(`meta[name="${name}" i]`) ||
        document.querySelector(`meta[property="${name}" i]`);
      return (el?.getAttribute('content') ?? '').trim();
    };
    const cleanDoi = (raw) =>
      raw
        .replace(/^doi:\s*/i, '')
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\/(?:doi\/)?/i, '')
        .replace(/[.,;)\]]+$/, '')
        .trim();
    let doi =
      metaVal('citation_doi') || metaVal('dc.doi') || metaVal('prism.doi') || metaVal('doi') || '';
    let pmid = metaVal('citation_pmid');
    const u = location.href;
    if (!doi) {
      const m =
        /doi\.org\/(10\.[^/?#&]+)/i.exec(u) ||
        /\/doi\/(?:full\/|abs\/|pdf\/)?(10\.[^/?#&]+)/i.exec(u);
      if (m) doi = m[1];
    }
    if (!pmid) {
      const m =
        /pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,10})/.exec(u) ||
        /ncbi\.nlm\.nih\.gov\/pubmed\/(\d{4,10})/.exec(u);
      if (m) pmid = m[1];
    }
    doi = cleanDoi(doi);
    if (doi && !/^10\.\d{4,9}\//.test(doi)) doi = '';
    return doi ? { doi } : pmid ? { pmid } : null;
  })();
}

try {
  chrome.runtime.sendMessage({ kind: 'ink:found', id: findId() });
} catch {
  /* extension reloaded in this tab — harmless */
}
