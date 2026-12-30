// Ink Clipper background: learns the current Ink base URL from any open
// tab whose path looks like /node/<host>/5173 (so HPC node changes need no
// reconfiguration — just have Ink open once), and clips the active page's
// DOI/PMID into library.bib via POST ink-api/refs/clip.

const INK_RE = /^(https?:\/\/[^/]+\/node\/[^/]+\/(5173|5174))/;
let inkBase = null;
chrome.storage.local.get('inkBase').then((o) => {
  if (!inkBase && o.inkBase) inkBase = o.inkBase;
});

function learn(url) {
  const m = url && INK_RE.exec(url);
  if (m && m[1] !== inkBase) {
    inkBase = m[1];
    void chrome.storage.local.set({ inkBase });
  }
}
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status === 'complete' || tab.url) learn(tab.url);
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (t) learn(t.url);
});

const found = new Map(); // tabId -> {doi}|{pmid}|null
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.kind !== 'ink:found' || sender.tab?.id === undefined) return;
  const tabId = sender.tab.id;
  found.set(tabId, msg.id ?? null);
  void chrome.action.setBadgeBackgroundColor({ tabId, color: '#d97c34' });
  void chrome.action.setBadgeText({ tabId, text: msg.id ? '↓' : '' });
  void chrome.action.setTitle({
    tabId,
    title: msg.id
      ? `Save to Ink (${msg.id.doi ? `DOI ${msg.id.doi}` : `PMID ${msg.id.pmid}`})`
      : 'Save to Ink — no DOI/PMID found on this page',
  });
});
chrome.tabs.onRemoved.addListener((tabId) => found.delete(tabId));

async function resolveInkBase() {
  if (inkBase) return inkBase;
  const o = await chrome.storage.local.get('inkBase');
  if (o.inkBase) return (inkBase = o.inkBase);
  for (const t of await chrome.tabs.query({})) {
    const m = t.url && INK_RE.exec(t.url);
    if (m) return (inkBase = m[1]);
  }
  return null;
}

async function flash(tabId, text, ms = 2500) {
  await chrome.action.setBadgeText({ tabId, text });
  setTimeout(() => void chrome.action.setBadgeText({ tabId, text: '' }), ms);
}

function notify(message) {
  void chrome.notifications.create('ink-clip', {
    type: 'basic',
    title: 'Ink Clipper',
    message,
  });
}

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  let id = found.get(tab.id);
  if (id === undefined) {
    // content script missed the page (SPA navigation, or loaded pre-install)
    try {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const metaVal = (name) => {
            const el =
              document.querySelector(`meta[name="${name}" i]`) ||
              document.querySelector(`meta[property="${name}" i]`);
            return (el?.getAttribute('content') ?? '').trim();
          };
          let doi =
            metaVal('citation_doi') || metaVal('dc.doi') || metaVal('prism.doi') || metaVal('doi') || '';
          doi = doi
            .replace(/^doi:\s*/i, '')
            .replace(/^https?:\/\/(?:dx\.)?doi\.org\/(?:doi\/)?/i, '')
            .replace(/[.,;)\]]+$/, '');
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
          if (doi && !/^10\.\d{4,9}\//.test(doi)) doi = '';
          return doi ? { doi } : pmid ? { pmid } : null;
        },
      });
      id = r?.result ?? null;
    } catch {
      id = null;
    }
  }
  if (!id) {
    await flash(tab.id, '✗');
    notify('No DOI or PMID found on this page.');
    return;
  }
  const base = await resolveInkBase();
  if (!base) {
    await flash(tab.id, '!');
    notify('Open your Ink tab first — the clipper learns its URL from it.');
    return;
  }
  try {
    const r = await fetch(`${base}/ink-api/refs/clip`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(id),
    });
    const j = await r.json().catch(() => ({}));
    if (j.ok) {
      await flash(tab.id, '✓');
      // the server says WHICH bib it wrote (the one Ink last opened/used)
      const into = j.path ? ` → ${j.path.split('/').pop()}` : '';
      notify(j.dup ? `Already in library: ${j.key}${into}` : `Saved ${j.key}${into}`);
    } else {
      await flash(tab.id, '✗');
      notify(`Ink refused: ${j.errors ?? `HTTP ${r.status}`}`);
    }
  } catch {
    await flash(tab.id, '!');
    notify(`Ink unreachable at ${base} — open your Ink tab (new node?) and click again.`);
  }
});
