# Ink Clipper — one-click "save this paper" for Chrome

Zotero-Connector-style: browse any paper (Nature, Science, Cell, eLife,
PNAS, bioRxiv, PubMed…), the toolbar button shows an orange **↓**, click
it, and the BibTeX record lands in Ink's `library.bib` tagged
`keywords = {to-read}`. Your open 📚 manager picks it up live.

## Install (once)

1. Open `chrome://extensions` → toggle **Developer mode** (top right).
2. **Load unpacked** → select this `extension/` folder.
3. Pin the Ink Clipper icon (puzzle piece → pin).

## How it finds your Ink server

No configuration. Whenever a tab matches
`https://ood-bouchet.ycrc.yale.edu/node/<any-host>/5173/…` the clipper
remembers it as the Ink URL — so when your session moves to a different
compute node, just open Ink once (from the new link) and the next clip
follows automatically. Badge meanings: **↓** clip ready · **✓** saved ·
**✗** not found / refused · **!** Ink unreachable (open an Ink tab).

## Server side

`POST ink-api/refs/clip {"doi": "10.…"} | {"pmid": "12345678"}` →
appends to `INK_BIB_PATH` (default `<first-root>/inkwell/refs/library.bib`),
dedupes by key or DOI, returns `{ok, key, path, dup}`. PMID-only records
get a minimal entry keyed `pmid<id>`; if PubMed lists a DOI the full
doi.org record is used instead.

## Notes

- Duplicates are detected by citekey **or** DOI — clipping twice is safe.
- Pages that hide metadata behind a login wall fall back to the DOI in
  the URL; a rare page with neither shows ✗ (use 📚 → Import DOI instead).
- `content.js` duplicates the finder inside `background.js` on purpose:
  MV3 `executeScript` needs a self-contained function for pages that
  loaded before the extension was installed.
