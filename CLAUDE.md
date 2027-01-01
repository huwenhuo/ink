# Ink — project instructions for Claude Code

Modular browser-based SVG plot editor (Inkscape-lite for R/ggplot2 and
matplotlib figures) + a planned lab-centralized reference service.
Full design: `2026-12-23_design.md`. Running log: `LAB_NOTEBOOK.md`
(lab conventions in `~/repos/CLAUDE.md` also apply).

## Commands

```bash
npm_config_cache=/tmp/npm-cache npm install   # cache MUST be outside the 64 MB container home
npm run dev -- --host                          # dev server; add INK_FILE_ROOTS=... for open-by-path
INK_FILE_ROOTS=/nfs/roberts/project/pi_das75/wh523 npm run dev
npm test                                       # vitest, node env; jsdom via per-file docblock
npx tsc --noEmit && npm run build              # typecheck + production build
# while the OOD proxy server runs, builds MUST carry its base or the built
# index.html emits root-/ URLs that 404 through the proxy (icons, JS, CSS):
# INK_BASE=/node/<host>/<port> npm run build   (start.sh exports the same var)
node scripts/gen_stress.mjs                    # regenerate 20k-element fixture
```

## Architecture invariants (do not break)

1. **The document `<svg>` is sacred.** Editor chrome (outlines, handles,
   marquee, text editor) lives only in the `#overlay` svg or HTML siblings.
   Pan/zoom transforms the `#doc-wrap` div, never the doc svg. No `data-*`
   or id attributes written into the document — editor metadata goes in
   WeakMaps. This is what makes clean export trivial; `test/sanitizer.test.ts`
   and future export tests enforce it.
2. **Edits are transform-list prepends** (`prependTokens` in
   `src/core/edit/transforms.ts`), never geometry rewrites. Leftmost token
   applies last in parent space.
3. **Module separation.** `src/core/` knows nothing about `src/modules/`
   (text, images, publish, refs, caption). Modules touch the document only
   through core APIs and register via the module interface.
4. **Pure math is unit-tested**: `core/view/coords.ts` (screen↔doc↔user
   spaces) and `core/doc/units.ts` are DOM-free — extend tests there first
   when touching coordinate code.
5. **Undo v1 = full-doc innerHTML snapshots** (`core/history/`), cap 25,
   one entry per gesture. Subtree payloads must keep the same History API.

## Layout

`src/app/App.ts` orchestrator (only module that knows everyone) ·
`src/core/{doc,view,edit,history,export,style}` · `src/ui/` chrome panels ·
`src/modules/` feature modules · `src/surface/` the editing surface package
(`HtmlEdit` + contract + its own CSS) — **imports nothing outside the folder**,
enforced by `test/surface-boundary.test.ts`, so extraction is a copy; the host
feeds it blocks (`listAnchors`) and the parsed `.style`, and owns both buffers ·
`plugins/ink-files.ts` dev-server file API
(`/ink-api` stat/read/write under `INK_FILE_ROOTS`; powers live reload +
save-back) · `services/refs/` separate deployable (planned) ·
`test/fixtures/` ggplot-style, matplotlib-style, dirty (XSS), stress.

## Environment (Bouchet agent container)

- `node_modules` persists on the repo NFS mount; npm cache does not —
  always pass `npm_config_cache=/tmp/npm-cache`.
- Container home is a 64 MB tmpfs; project/scratch binds are read-only
  here. Only the repo dir is writable (save-back works only under it;
  live-reload *reading* works from any readable root).
- Dev server: port 5173, user port-forwards from their laptop.

## Status & next steps

Done: M0 viewer, live file link + reload + save-back, M1 selection /
structural edits / undo / element tree, M2 resize handles + style panel +
command bar, M3 text module (dbl-click inline edit, "T" place-text,
tspan-aware commit), server file browser (Open path…), shape tools
(rect/ellipse/line), path node editor (N key; `core/edit/pathdata.ts`),
drop-in fonts (public/fonts/ → @font-face + dropdown; Yale2024 installed —
typst needs the OTF-internal name "Yale 2024"; fonts.css emits both),
text recovery (A⇝ button; `modules/textrecover/` — bitmap-IoU glyph OCR of
PDF-import outline text → editable `<text font-family="Yale 2024">`;
recognition fonts include Nimbus Sans = Inkscape's Helvetica substitute),
doc mode (¶ button / open a .md; `modules/doc/` + `modules/cite/` +
`plugins/ink-{compile,fit,bundle}.ts`): markdown + live compiled-PDF preview
with real page counts, Nature preset, figures via `{width=42%
placement=left}` (typst grid — no side floats in typst), Cite panel +
parseBib + unknown-key lint, DOCX export, fit-to-N-pages solver, tar.gz
bundle, commands `export|fit <n>|bundle|cite|new doc`. Slides:
`style: slides` preset (16:9, one slide per `#` heading) + `export pptx`
(Office exports skip ink-figures.lua — its typst RawBlocks would drop the
figures). M6-lite refs manager (📚 button; `modules/refs/` +
`plugins/ink-refs.ts`): library.bib with surgical span edits (cite/bibEdit),
tags, DOI + PubMed import (routes sit BEFORE the isAllowed path gate),
used-refs sidebar in doc mode, commands `refs` / `import doi <doi>`. Gel quantifier (G2): open a .png/.jpg blot from the 📁 panel → gel view (`modules/gel/` + `plugins/ink-gel.ts`, POST `/ink-api/gel`): draggable lane/band overlay over `scripts/quantify.py`; truth in `<stem>.regions.json` (JSON, stdlib-only; `--regions` measures given windows, `--json` pipes to the server) — the GUI confirms, the text file is the truth. CSV → plot → figure, three stations (M7): open a .csv/.tsv → grid editor only (`modules/table/CsvModule.ts` + pure `csv.ts`; cells/headers/rows/cols autosave the text, 📈 opens the plot); a .plot.json → plot interface (`PlotModule.ts`: type bar±sem/sd/ci95/scatter/line + x/y/group/error selects, Render, ✎, ⤺ data — truth `<stem>.plot.json`, render by `scripts/plot.py` → `<stem>.plot.png/.pdf/.svg` beside the data, `POST /ink-api/plot`, csv+spec watched); ✎ opens the svg (real `<text>` labels, `svg.fonttype=none`) in the existing figure editor. Document stylesheets: `stylesheet: x.style` frontmatter + CSS-lite file (`plugins/ink-style.ts` parseStyle → typst `#set`/`#show` appended after the preset; `figure` width/placement become INK_FIG_* env defaults for ink-figures.lua — inline braces win over the file; `placement: none` pins full-width). DOCX figure wrapping via scripts/docx_wrap.py (anchored textbox = image+caption, wrapSquare, "Figure N." caption prefix). Toolbar is mode-aware: controls declare `data-modes` (svg/doc/refs/empty), App.applyMode shows the matching set.
Browser test script: `docs/manual-checklist.md`.
Access: `./start.sh` on the node, then
`https://ood-bouchet.ycrc.yale.edu/node/<host>/5173/` (docs/jupyter-proxy.md).
Architecture (2026-12-25, see `2026-12-25_layout-mode.md`): md + .style +
.bib are the native formats; we own the IR + layout solver, typst is one
backend, OOXML another. L1–L4 shipped: `figure#label { at: top-right;
width: 35% }` in .style; PDF corners via `#place(corner, float: true)`
(typst reserves the band — single pass, no solver; sides stay ink-wrap
grid), docx page-relative Word anchors (exact, wrapSquare); L3 Place
panel (3×3 slot grid → upsertRule rewrites the .style → save+recompile);
L4 style pane with rule glow. L2b shipped: `wrap: true` on a
bottom-corner figure#label (+ Place-panel tick) — compile solver
binary-searches the anchor-paragraph split, lua emits part1 + overlay
`#place` + narrow `#block` tail, `ink_figloc.py` verifies overlap/gap;
splits cached in `.ink-build/*.wrapcache.json`, never in the md
(~10 s cold, ~1 s warm; `// ink-wrap-band` marker skips impossible
probes). Known limits in `2026-12-25_layout-mode.md` (side-wrap cells
absorb anchors; bands don't reflow preceding text). P1 page editing
shipped on `pageedit` branch (2026-12-27, see LAB_NOTEBOOK): interactive
page images (pymupdf raster + `ink_figloc.py --lines` probe + pure
matcher `plugins/ink-paras.ts` — pandoc has no sourcepos, typst SVG is
outlines) with hover highlight + click-paragraph→select-source; PDF/page
toggle remembered; clicks refused while dirty. Next rung: P2 in-place
paragraph editing (md byte splice). Deferred: drag-on-preview. Next:
browser-test doc mode (checklist #21–23), node-insert/delete + snapping,
M4 images, M5 export + publish, M6 refs service.
See the milestone list in `2026-12-23_design.md`.
