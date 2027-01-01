---
title: "Lab Notebook — Ink SVG plot editor"
repo: ink
owner: wh523
---

# Lab Notebook — Ink SVG plot editor

Running record for this repo. One dated entry per working day, newest last.
Design plan: `2026-12-23_design.md`. Code: repo root (npm project); refs
service (planned): `services/refs/`.

**Conventions**

- The notebook is a log, not a protocol. Each experiment gets its own file
  under `experiments/` (`YYYY-MM-DD_short-name.md`) holding protocol, setup
  (e.g. plate maps), raw data, and analysis.
- Entry format: `# YYYY-MM-DD — short title`. Short entry: what was done,
  outcome, link to the experiment file. Written or completed by the assistant
  after each working session, from actual results.
- Plans and SOPs stay in separate date-named files; link them, don't paste
  them into entries.
- Record raw values first, interpretation second. Never rewrite history —
  corrections go in a new dated entry referencing the old one.
- All repos use this filename; `~/repos/utils/collect_lab_notes.sh` gathers
  every repo's notebook into `~/repos/lab_notes/collected/` for review.
- PDFs: copy `~/repos/utils/Makefile` + `~/repos/utils/headers/glyphs.tex`
  into the repo and edit the `FOOTER` line (pandoc + tectonic from the py310
  conda env; `make` builds one PDF per `experiments/*.md` into `pdf_files/`;
  the notebook itself is not converted).

---

# 2026-12-23 — project start: design + M0 viewer + live file link

- Decided direction: build a web-based plot editor (TypeScript + Vite,
  vanilla TS) instead of fighting Inkscape slowness on 5k–20k-element
  figure SVGs; Illustrator ruled out (closed source, no Linux). Scope set
  with user: text/fonts, colors/strokes, move/resize/delete, export, plus
  modular separation (core vs text vs images vs publish vs refs) and a
  thin custom reference service (not Zotero-server, not EndNote).
- Full design approved (see `2026-12-23_design.md`); architecture agent
  report incorporated (screen-space overlay, transform-prepend edits,
  WeakMap metadata, snapshot undo).
- Built M0: repo scaffold (lab conventions + npm), core viewer — open
  (picker/drag-drop), pan, zoom-at-cursor, fit; unit tests for unit
  parsing, coordinate math, sanitizer (20/20 pass); fixtures: ggplot-style,
  matplotlib-style, dirty (XSS), generated 20k stress SVG; production
  build 8 KB.
- Built live file link (user request mid-session): `/ink-api` vite plugin
  (stat/read/write under `INK_FILE_ROOTS`), editor polls the linked file
  and reloads in place when R re-exports, Ctrl+S saves back; File System
  Access API path for local use. Smoke-tested via preview server:
  stat/read/write OK, path escapes 403.
- Deviations / environment notes: container home is a 64 MB tmpfs and
  project/scratch bind read-only here — npm cache must go to /tmp
  (`npm_config_cache=/tmp/npm-cache`); save-back only writable under the
  repo from inside the container (reload works from anywhere readable).
  App lives at repo root instead of `code/` (npm convention; flagged in
  plan, approved). `collect_lab_notes.sh` not re-run (read-only bind).
- Dev server left running: c1102u09n01:5173 (port-forward to use).
- Built M1 (same session): click/alt-click/shift/marquee selection with
  bbox index, drag-move + arrow nudge, delete/duplicate/z-order/group/
  ungroup, snapshot undo/redo (cap 25, drag coalesced), lazy element tree
  two-way synced with selection, screen-space overlay outlines. Two bugs
  caught by tests (transform-list splitter; overlay redraw on selection
  change). 36/36 unit tests pass; build clean. Browser smoke test pending
  user.
- "Text integration" clarified: all of — edits persist to file (done),
  figure+caption+citations tool (new module, after refs), data-driven
  labels from CSV/JSON (new module), and plain text editing (M3).
- Next: user browser smoke test of M0/M1; then M2 resize handles +
  style panel.
- Built M2 (same session): 8 bbox resize handles on the overlay, single +
  multi-select resize (scale-about-opposite-anchor, shift = uniform),
  resize math conjugated into parent space (`intoParentSpace`), editable
  right-hand style panel (fill/stroke/width/dash/opacity/font family/size/
  weight/italic/underline; inline styles beat ggplot classes; "auto"
  clears back to document styling), Claude-Code-style bottom command bar
  (zoom/fit/select/structure/open-by-path/save/help, `history` recall).
  40/40 tests; tsc + build clean.
- Built M3 text module: double-click any <text> to retype in place (HTML
  textarea overlay matched to font/size×scale/anchor/fill; Enter commits,
  Shift+Enter newline, Esc cancels; one undo entry per edit), "T" toolbar
  mode to place new text (panel letters) with immediate edit, multi-line
  commits become tspans sharing x with median-dy steps (1.2em fallback),
  first-line tspan attributes preserved. Core untouched; module lives in
  src/modules/text/. 48/48 tests (8 new for readText/writeText).
- Storage-format design (dynamic content): one owner per artifact —
  fig.svg (R-owned), fig.ink.json edit-recipe sidecar (M9, re-applies
  edits after re-export), fig.md caption+citekeys (M7), library.bib (M6),
  labels.csv (M8), fig.final.* generated. Written into design doc.
- Access route (SSH key still unregistered): JupyterLab server-proxy.
  py310 has jupyterlab 4.6.3 + jupyter-server-proxy 4.5.0. Added INK_BASE
  subpath support (vite base + host-allowlist + base-aware /ink-api +
  BASE_URL-relative fetches; run-ink.sh rebuilds for proxy mode).
  Verified with simulated /note/proxy/5173/ prefix: prefixed index,
  assets, and ink-api all serve; root api 404s as intended. Recipe in
  docs/jupyter-proxy.md. User to try OOD Jupyter → terminal → run-ink.sh.
- Session state: dev server c1102u09n01:5173 running; M2+M3 not yet
  committed (no git repo yet — repo init pending user approval); browser
  smoke test of M0–M3 still pending user.
- Access solved (user side): OOD proxies node ports at /node/<host>/<port>/;
  user reached Ink that way and loaded SVGs. Added start.sh (background
  server + pidfile + URL print + status/stop; INK_BASE auto from hostname),
  --bypass-lock in run-ink.sh (vite 8 per-project lock), and a real
  FileBrowser panel replacing window.prompt (blocked in OOD iframes):
  /ink-api/roots + /ink-api/ls endpoints (dirs + .svg files, 403 outside
  roots). User workflow established: figures under repo (tm/), user asks
  Claude to edit SVGs, Ink live-reloads.
- Built shape tools + path node editor (user priority over M4/M5):
  ShapesModule (rect/ellipse/line, drag-to-draw, shift constraints,
  click = default size, one undo entry); pathdata.ts (parse/normalize
  absolute/serialize, S/T reflection, handle enumeration — 13 unit tests,
  61/61 total); NodeModule (N key/button on selected <path>: anchor squares
  + control circles with guide lines in overlay, drag rewrites `d` live,
  snapshot per drag, sanctioned geometry exception). Toolbar: ▭ ◯ ╱ N.
- Text-editor focus bug fixed (browser click-default stole focus → editor
  closed instantly; now focus via rAF + 250 ms blur guard + preventDefault
  on place-click). User confirmed typing works.
- Drop-in font pipeline: public/fonts/ scanned by /ink-api (fonts.css
  @font-face + fonts JSON; family/weight/style from filename), injected by
  main.ts, merged into EditPanel dropdown. Installed Yale2024 OTFs
  (user's OneDrive zip; usage agreement: Yale projects only) + Vera demo.
  YAML note: exported SVGs need path-converted text for viewers lacking
  the font (M5 checklist).
- start.sh takes multiple SVG files → prints one ?open=<path> URL per file
  (App reads ?open= on boot); separate browser tabs = independent editor
  instances of the same server (caveat: two tabs on the same file will
  clobber each other on save; undo is per-tab).
- Select-below cycling: click now records the full hit stack under the
  cursor (document.elementsFromPoint filtered through the same
  graphics/g walk as resolveTarget, ancestors of hits dropped); Tab /
  Shift+Tab walks it with wraparound, status bar shows
  "N objects stacked here". Alt+click=parent unchanged. 61/61 tests,
  tsc clean.
- Investigated path-text in user's R figures: cause is ggsave→PDF→Inkscape
  import (PDF embeds glyph outlines; text becomes curves). Fix if ever
  wanted: ggsave(..., device = svglite::svglite) with Yale2024 OTFs in
  ~/.local/share/fonts (verified systemfonts resolves them under R/4.4.2
  module; svglite 2.x auto-embeds via fontconfig, no fonts= arg). User
  decided path-text is fine — no changes made to tumorModel.
- Node-editor usability: double-click a <path> now enters node editing
  directly (text dbl-click still wins for <text>); status messages point
  at the real cause when a group/non-path is selected. User's "dots at
  bottom-left when pressing N" = they had a white panel-background rect
  selected (clicking plot empties selects it) — nodes were its corners.
  Round-tripped all 153 fixture paths through parse/serialize: no drift.
- Node editor v2 (user: "path node not editable as expected"): fixture
  forensics showed PDF-import shattered each spider trajectory into 5-8
  two-point segments, all 144 paths ungrouped siblings; user's "squares
  at bottom-left" = nodes of an axis-label glyph path (last selection).
  Now: dbl-click a stroke-only path chains same-stroke+dash segments with
  touching endpoints (svg-root-space 0.5-unit keys, BFS, caps 200 segs /
  3000 handles) into one curve — shared joints drag together; N works on
  groups/multi-selections too. Build stamp (vite define __BUILD__) in tab
  title to catch stale browser cache. 61/61 tests, tsc clean.
- Hit tolerance (core/edit/hitTol.ts): clicks/double-clicks within 6 px of
  a stroke-only path select it instead of the filled background the browser
  reports (1-px plot lines were unclickable; explains user's persistent
  "wrong object" symptoms). bbox-reject then anchor-polyline distance;
  >2000-path docs skipped. Nearest pick also leads the Tab hit-stack.
  4 isStrokeOnly unit tests (65/65). start.sh appends &v=<epoch> cache-
  buster to printed URLs; server restarted (pid 1204149).
- Text recovery (user: "are you able to convert the text path to text that
  i can type" + "use the yale font first"): new module
  modules/textrecover/ — toolbar A⇝ button OCRs every text-shaped filled
  path (bbox h 3-30, >=16 flattened pts) by bitmap IoU on a 20x20 nonzero-
  winding raster and replaces it with <g transform=orig><text
  font-family=Yale2024>…</text></g> in one undoable snapshot transaction.
  glyphMatch.ts is pure (no DOM): contoursFromPath (reuses core pathdata),
  groupGlyphs, glyphBitmap, matchGlyph; TextRecoverModule loads reference
  fonts at runtime via opentype.js (6 files in public/fonts).
- Two real bugs found by fixture forensics: (1) pathdata.toAbsolute applied
  the command-start offset to EVERY implicit repeat tuple of relative
  commands — PDF glyph paths are long relative c-chains, so everything
  after the first curve landed wrong; now each tuple offsets from the live
  current point (M/L/H/V/C/S/Q/T/A all fixed, S/T repeats also reflect off
  the just-emitted curve). 5 new hand-computed regression tests. Round-trip
  tests had passed because the bug was self-consistent. (2) x-gap contour
  grouping merged kerned digits (gap ~0.1 u vs tolerance ~1.1 u); replaced
  with bbox-containment (holes) + x-overlap>50% (stacked strokes) — the
  algorithm the Python probe proved on this fixture.
- Font archaeology: the fixture's "1" (big flag, no foot) matched nothing
  until the original PDFs (tumorModel il4_yummer_nov19/output) revealed
  /BaseFont Helvetica — R pdf() writes base-14 names, Inkscape substitutes
  URW Nimbus Sans. Bundled NimbusSans-Regular/Bold.otf (Artifex base35,
  Apache/APAFML) as recognition candidates; output stays Yale2024. e2e test
  test/textrecover.test.ts now reads the fixture's ticks 10/15/20/25 and
  titles ("αIL4 (n=4)"-class strings) from tm/002_spider.svg.
  82/82 tests, tsc clean, dist rebuilt; server (pid 1204149) serves it.

# 2026-12-23 — doc mode: Word-without-Word (D1–D4)

Plan `~/.claude-ycrc/plans/wondrous-hatching-pie.md`; decisions in memory
ink-doc-format-decisions. Markdown in tm/doc, pandoc→typst→PDF as the REAL
preview (page counts must be true), figures by relative path, Nature preset.

- D1 doc shell: DocModule (src/modules/doc/) — split textarea + PDF iframe,
  debounced 500 ms compile of the *buffer* (unsaved edits preview), Ctrl+S
  save-back, FileWatcher reload with dirty guard, status `name · N/M pages`.
  App routes .md in openText; .doc-mode CSS hides SVG chrome.
- Server (plugins/ink-compile.ts): pandoc --citeproc + lua filter + CSL →
  typst (prelude templates/styles/nature.typ) → pdf → pymupdf page count.
  Temp .md/.typ live next to the real doc so ../figure/ resolves; typst
  --root must cover it. Env overrides INK_PANDOC/INK_TYPST/INK_PY.
- D2 figures: templates/ink-figures.lua turns {placement=left|right} into
  #grid((w,1fr), figure, [paras]) — typst has NO side floats (verified
  0.15.1), the grid is Word-"Square" wrap. ¶ button scaffolds tm/doc/<n>.md.
  Font alias: filename "Yale2024" vs OTF-internal "Yale 2024" — fonts.css
  now emits both families (FAMILY_ALIASES in ink-files.ts); recovered text
  and nature.typ use the internal name so embedded SVGs render in the PDF.
- D3 citations: parseBib.ts (pure; braces/@string/#-concat/@-in-value),
  CitePanel (fuzzy filter, click inserts [@key] at caret), unknown-key lint
  in status bar. tm/refs/library.bib seeded with 3 real refs via
  scripts/import_doi.mjs (doi.org content negotiation; api.crossref.org
  406s x-bibtex). DOCX export verified: numbered refs + bibliography.
- D4 fit + bundle: ink-fit.ts knob loop (figure widths −5%→30 floor,
  margins −0.25cm→1.25, font −0.5pt→9, then all-floors combo) with honest
  "trim ~N words" advice when knobs can't reach target; frontmatter
  margins:/font-size: become #set overrides after the prelude. Verified
  3→2 pages via margins on a 43-paragraph doc. ink-bundle.ts stages
  doc+figures+bib+csl+lua+style+Yale fonts + Makefile → tar.gz; standalone
  `make pdf` rebuild proven in /tmp. CommandBar: export/fit/bundle/cite/
  new doc verbs via docCommand.
- Gotchas: pandoc 3.12 lua uses block.t=='Header' not 'Heading'; Figure
  content[1] is Plain|Para; citeproc runs BEFORE lua filters (stop at
  Div#refs); #grid args are code mode (no leading #); typst --root rejects
  sources outside it (bundle .typ must live in doc/).
- 100/100 tests (new: parseBib 11, fitknobs 7), tsc clean, dist rebuilt,
  server restarted. Next: browser-test docs/manual-checklist.md items 1–9;
  then M4 images, M5 export/publish, M6 refs service.

## Addendum (same day): slides + pptx

- templates/styles/slides.typ: 32x18 cm (16:9), 20 pt body, one slide per
  level-1 heading (weak pagebreak in a heading show rule). Verified: 3-slide
  PDF with superscript cites; refs flow onto the last slide.
- to=pptx through the compile endpoint (pandoc native pptx writer): 4-slide
  deck, SVG embedded natively (no rasterizer needed; PowerPoint 2016+).
  Export PPTX button + `export pptx` command.
- Latent bug found on the way: docx/pptx must NOT run ink-figures.lua —
  its typst-only RawBlocks made the docx writer DROP placed figures
  (report.docx had zero media). Office args now skip the filter; docx
  embeds word/media/*.svg again. tm/doc/slides.md is the demo deck.

# 2026-12-23 — M6-lite: reference manager + citation management

Plan approved via plan mode (same file, rewritten). Decisions: manager is a
mode inside Ink (not the separate services/refs deployable yet); one
canonical tm/refs/library.bib + keywords tags; import = DOI + PubMed
(server-side, browser can't CORS); cite mgmt = used-refs sidebar.

- parseBib: entries now carry raw/start/end source spans; new pure
  bibEdit.ts (serializeEntry/editEntry/removeEntry/appendEntry/uniqueKey)
  rewrites ONLY the edited entry's span — comments/@string/siblings stay
  byte-identical. Round-trip test edits every entry of the real library.bib
  and reparses. 7 new tests (107 total).
- RefsModule (src/modules/refs/): 📚 mode — table (year/author/title/tags,
  search + tag chips), detail pane (14 known fields; other fields kept),
  Apply/Copy [@key]/Delete/New/Create, Save via ink-api/file (.bib added
  to write + ls allowlists), FileWatcher with dirty guard, FileBrowser
  now accepts .bib.
- plugins/ink-refs.ts: POST refs/doi (doi.org x-bibtex), GET refs/pubmed
  (esearch+esummary; parseEsummary pure + fixture-tested). Routes MUST sit
  before the isAllowed path gate — they have no path param (first attempt
  403'd behind it).
- DocModule: Refs sidebar — used keys in order of appearance, click jumps
  (setSelectionRange+focus), unknown red, "not cited" inserts at caret.
- Commands: refs, import doi <doi>.
- Verified by curl: doi import returns Chen_2013 record; pubmed "IL-4
  tumor mouse" 20 hits; .bib write 200. Browser items 11-13 in
  docs/manual-checklist.md pending user test.

## Addendum (same day): file explorer panel

- src/ui/FilePanel.ts: persistent left aside (#file-panel, 📁 button or \
  key toggles .files-off). Root picker (apiRoots), defaults to <root>/tm,
  falls back to root; last folder in localStorage. Lazy dir tree over
  ink-api/ls (dirs all, files only .svg/.md/.bib), click opens (bib →
  refs manager), active file highlighted, ↑ parent + ⟳ refresh.
- Stays visible in doc/refs modes (tree-panel hides, file-panel stays).

## Addendum (same day): mode-aware toolbar

- Toolbar is now data-driven: every control in index.html carries
  data-modes="…" (svg / doc / refs / empty); App.computeMode()
  (refs > doc > svg-open > empty) + applyMode() hide the rest via
  .hidden. Called from boot, both onActiveChanged callbacks, and
  openText. SVG-only tools (T ▭ ◯ ╱ N A⇝, zoom group, Open SVG, Save
  in svg) show only while editing an SVG; Open path…/📁/¶/📚 show
  everywhere. btn-open-local stays feature-gated.
- Replaced the button-hiding selectors in the .doc-mode/.refs-mode CSS
  blocks (they now only hide #stage/#tree-panel/#edit-panel).
- Gate: tsc clean, 107/107 tests, build ok; server restarted, 19
  data-modes attrs in served HTML.

## Addendum (same day): start screen + file-panel star

- Empty state is now a start card (index.html #empty-hint): four cards —
  Edit a figure (→ Open SVG picker), Write a document (docs.newDoc),
  Make slides (docs.newDoc('slides') — new slides template in
  DocModule.newDocNamed kind param), Reference library (toggleRefs).
  App.applyMode also shows/hides the card with mode === 'empty'.
  Drop already routed .md via openText.
- File panel marks the open file with a gold ★ (fp-star) at the row's
  right edge; rows are flex (.fp-label ellipsis).
- Fixed test/textrecover.test.ts fixture path → tm/figure/002_spider.svg
  (fixture had moved). Added [hidden]{display:none!important} guard.
- Gate: tsc clean, 107/107, build ok.

## Addendum (same day): clean start state

- Toolbar hidden entirely in empty mode (applyMode) — the start card is
  the whole UI until something opens; \ still toggles the file panel,
  ` still the command bar.
- FilePanel default dir = repo root (roots[0]) instead of <root>/tm;
  LS key bumped to .v2 so the new default takes effect.

## Addendum (same day): cache bust + fresh port

- OOD proxy had hoarded the old /5173/ HTML (incognito too). Moved the
  app to PORT=5174 (clean root URL, new cache key). ink-files preview
  hook now serves dist/index.html itself for <base>/ and <base>index.html
  with Cache-Control: no-store, must-revalidate (vite's no-cache was
  ignored upstream).

# W1 editor upgrade (same day): CodeMirror + vim, resizable panes

- src/ui/CodeEditor.ts: CodeMirror 6 wrapper (basicSetup, markdown,
  @replit/codemirror-vim always on, dark theme). Textarea-shaped facade
  (value/insertText/selectRange/focus); value setter is silent (reload/
  fit-apply manage dirty themselves); Tab inserts 2 spaces; Mod-s saves.
- DocModule: textarea -> CodeEditor; App: isInField() guard so vim
  typing never triggers SVG shortcuts (also fixes backtick stealing
  focus from the old textarea).
- src/ui/splitter.ts: pointer-drag dividers, widths persisted —
  file panel (min 140px) and doc src|preview (min 260px).
- Gate: tsc, 107/107, build; deployed on :5174.

## Addendum (same day): preview button, on-demand render, safety batch

- Doc toolbar: Preview toggle (pane show/hide, persisted) + Render button;
  typing never compiles anymore (debounced auto-compile removed); Render
  shows pulsing ● while PDF is stale; first render on open/watcher stays.
- Safety batch: beforeunload guard when doc/refs unsaved (get unsaved on
  both modules); compile errors now print first line in status bar (were
  only visible over the preview pane); vim mode line (NORMAL/INSERT/
  VISUAL via getCM(view).state.vim in updateListener) shown in statusbar.
- Gate: tsc, 107/107, build; deployed :5174.

## Addendum (same day): W2 cross-references + includes

- Crossrefs: inline `#fig:x` / `#sec:x` / `#tab:x` / `#eq:x` in prose.
  ink-figures.lua Str walker rewrites them to typst `@x` refs; placed
  figures get their `{#fig:x}` id attached as markup cell
  `#figure(...) <id>` (code-mode `label:` arg and trailing `<id>` both
  rejected by typst — the label must sit in markup position). Head gains
  `#set figure(supplement: [Figure])`, and `#set heading(numbering:
  "1.1 ")` only when the doc uses `#sec:` refs (typst refuses @ refs on
  unnumbered headings; Nature style stays unnumbered otherwise). Refs
  include the word: "see #fig:x" renders "see Figure 1".
- Includes: plugins/ink-include.ts expands `!INCLUDE[path]` lines
  server-side before pandoc — relative to the including doc, recursive
  (base dir follows the included file), depth-capped at 5, restricted to
  the file API's roots, missing file -> visible `INCLUDE failed` line.
  Source on disk never rewritten; docx/pptx get includes too (expansion
  happens before all targets).
- E2E verified via curl: labeled placed figure + section ref + include
  compiled; PDF text shows "Figure 1", "Section 1", spliced body.
- New-doc template + docs/manual-checklist.md (items 14–15) document the
  syntax.
- Gate: tsc, 113/113 (6 new include tests), build; deployed :5174.

## Addendum (same day): W4 word count + submission checklist, W5 TIFF export

- docStats.ts (pure, 10 tests): wordCount (drops frontmatter/code/images/
  includes/citations), wordsMax, imagePaths, buildChecklist -> rows
  title/author/abstract/keywords/bibliography/unknown keys/word budget/
  page budget/figure files. DocModule: Check button + docked panel
  (figures stat-checked server-side), words in status bar.
- ink-figure.ts: svg -> typst wrap (page sized from svg width/height or
  viewBox; px->pt) -> pdf -> pymupdf pixmap -> PIL TIFF(LZW)/PNG with
  embedded dpi metadata, written beside the source as <stem>_Ndpi.tif.
  Route POST /ink-api/figure?path&dpi&fmt (roots-gated). SVG-mode TIFF
  button in the toolbar. E2E: 002_spider -> 2400x1556 @300dpi RGB.
  Quirks: typst image() is root-relative (use basename); margin: 0pt not
  0; this pymupdf has no TIFF writer -> PIL.
- Gate: tsc, 126/126, build; deployed :5174.

## Addendum (same day): syntax popups — # refs, ! includes, ![ figures

- "Don't make me remember the format": three more completion sources in
  CodeEditor alongside [@ cites. `#` lists every {#fig:}/{#sec:}/{#tab:}/
  {#eq:} label defined in the buffer (caption/heading as detail; skipped
  at line start so headings still type); `!` reminds of !INCLUDE[…] and
  `!INCLUDE[` completes sibling .md names (server ls, accept closes the
  bracket); `![` offers the two figure skeletons (side-by-side /
  full-width with {#fig:id}). Tab accepts everywhere.
- DocModule: updateRefOptions() rescans labels on every edit;
  updateIncludeOptions() ls's the doc dir on open. CommandBar help line.
- 5 new completion tests (131 total). Gate: tsc, build; deployed :5174.

## Addendum (same day): Space key fix + real figure text wrapping

- Bug: Space untypeable in the doc editor (paste worked, letters worked).
  Culprit was NOT CodeMirror — SelectTool's space-to-pan window keydown
  preventDefaults Space unless target is input/textarea; CodeMirror is a
  contenteditable div, so every Space was eaten. Guard now skips
  .cm-editor targets (same as App's isInField). Also: # ref popup no
  longer fires inside {…} (label definition, not a reference).
- Figure wrap: user rejected the two-column grid ("text longer than the
  figure should wrap below it"). typst 0.15.1 has no floats (verified:
  inline image puts text below, not beside). Vendored wrap-it 0.1.1
  (Unlicense, public domain) as templates/ink-wrap.typ + #ink-wrap
  wrapper (side/width knobs): it measures the grid per word and splits
  the paragraph at the exact word where height exceeds the figure —
  text beside figure, full width below. Verified left+right E2E
  (tm/doc/wraptest.md → PNG). ink-figures.lua emits #ink-wrap instead
  of #grid (standalone figure when nothing follows); compile head and
  bundle Makefile prepend ink-wrap.typ when used. DOCX/PPTX unaffected
  (filter not used there). Gate: tsc, 132/132, build; deployed :5174.

## Addendum (same day): $$ writing assistant (ycrc-local)

- Feature: type `$$` in the doc editor → popup `ai: continue / rewrite /
  shorten` for the surrounding paragraph; reply lands in the editor via
  direct dispatch (no save needed up front; doc goes dirty, Ctrl+Z
  rejects). Chose editor-mediated insert over file+watcher because the
  watcher's dirty guard would require saving first.
- Server: plugins/ink-ask.ts POST /ink-api/ask {action,text} →
  ycrc-llm module's OpenAI endpoint, model ycrc-local, 90 s timeout;
  route BEFORE the isAllowed gate; run-ink.sh `module load ycrc-llm`
  (guarded — Ink still starts without it). No keys/URLs in code.
- Client: askSource completion (span AFTER `$$` — same fuzzy-filter trap
  as citeSource); runAssistant removes the marker immediately, re-finds
  the paragraph by text before placing the reply (user may type while
  the model thinks).
- E2E: curl shorten on a tumor-growth paragraph — good result, kept all
  numbers. 2 new completion tests (134 total). Gate: tsc, build;
  deployed :5174.

# 2026-12-25 — DOCX figure wrap, close button, app icon, document stylesheets

- il4.md fixes: `placenment` typo (lua filter silently ignores unknown
  attrs — lesson: lint attribute names), restored the original Word
  captions on all four figures (image2 = NSCLC Fig 1, not ADAPT-IT —
  my earlier caption was wrong; verified against the PNG), repaired two
  broken emphasis runs from the docx→md conversion.
- DOCX figure wrapping (scripts/docx_wrap.py, post-processes pandoc's
  docx): anchored `wp:anchor` textbox holding resized image + ImageCaption
  paragraph, `wrapSquare bothSides`, aligned to the md `placement=` side;
  "Figure N." prefixed to every caption (Word has no figure numbering).
  Four iterations: caption-indent killed wrapping; legacy `w:framePr`
  drags its whole zone to the next page; CT_Anchor child order matters
  (wrap AFTER extent/effectExtent, before docPr — wrong order = Word
  repair error; verified against a reference docx built with the `docx`
  npm package). User confirmed in real Word: wrap + caption + numbers.
- Close button (✕): clears doc + `ink.lastFile` so closed files stop
  resurrecting next session; unsaved-changes confirm.
- App icon: ink-drop-on-paper badge, red→navy→black gradient
  (public/favicon.svg + typst-rendered PNGs; source curve in the drop
  shape — check docs/icon.typ in if we ever re-render).
- Document stylesheets (the md+CSS gap — user: "add a document specific
  style file, and then typst will process it"):
  - `plugins/ink-style.ts`: CSS-lite `selector { prop: value }` over a
    fixed vocabulary (page/text/heading[.level-N]/caption/quote/strong/
    em → typst `#set`/`#show`; figure width/placement → defaults).
    Pure, 12 unit tests incl. line-numbered errors.
  - Wiring: `stylesheet:` frontmatter in ink-compile; generated rules go
    into the head AFTER the preset (doc style wins over preset, inline
    `{width=…}` braces win over the file); figure defaults reach the lua
    filter via per-invocation INK_FIG_WIDTH/INK_FIG_PLACEMENT env;
    `placement=none` braces pin a figure full-width against a default.
  - typst gotchas: two-value page margin must be the dict `(x:, y:)`
    (a 2-array is a compile error); a stylesheet `heading` show rule
    REPLACES the preset's heading closure (spacing lost) — documented in
    the style file.
  - E2E: il4.style mirrors the preset → il4 still 6 pages, byte-stable;
    brace-less demo figure floats right at the file's 30% (PDF checked);
    bad selector → red error with line number. 146 tests, tsc clean,
    deployed :5174.
- Next: stylesheet support in bundle + docx paths, `.style` syntax help
  in the editor, unknown-figure-attribute lint, commit queue (close btn,
  icon, docx_wrap, styles — code only, never inkwell/).
- L1 layout mode (same day, the design note's first build):
  `figure#label { at: top-right; width: 35% }` in the .style file —
  per-object placement keyed by the figure's {#fig:x} identifier.
  Precedence braces > label rule > figure defaults, both backends:
  - parseStyle gains objectLayouts (labels case-sensitive, `at:`
    grammar top|middle|bottom[-side]|side|center; 3 new tests, 149).
  - PDF: INK_FIG_LAYOUT env (`label=at=width;…`) → ink-figures.lua;
    corners degrade to their horizontal side (grid wrap) — vertical
    anchoring is L2's threading solver, honest in the design note.
  - DOCX: exact — docx_wrap.py reads the stylesheet via md frontmatter,
    corners become page-relative Word anchors (positionV
    relativeFrom="page", posOffset = 1in top / page−fig−1in bottom),
    wrapSquare reserves space natively. Verified anchor XML for both
    corners on a scratch doc.
  - Bug found by the demo: two figures sharing one image path collided
    in descr matching → search cursor now advances past each wrapped
    figure (pre-existing bug, would have hit il4 someday).
  - Next: L2 threading solver; commit queue growing (stylesheets + L1
    + close btn + icon + docx_wrap).
- L4 reveal-in-stylesheet (same day): Style button docks the doc's
  .style in a CodeMirror pane; the rule governing the source caret's
  line glows (figure line → figure#label + figure; ## → level-2 +
  heading; quote; text). Pane Ctrl+S writes + recompiles preview.
  - parseStyle now returns rule spans (StyleRule[]); pure
    selectorsForLine/matchRules unit-tested (155 total).
  - File-API write allowlist extended to .style (found by smoke test:
    the pane's first save 400'd before this).
  - CodeEditor gained an onCursor hook (selectionSet || docChanged).
  - Unsaved style counts toward docs.unsaved → close/reload guards.
  - Remaining to confirm in browser: checklist #21 (highlight UX).
    L2 threading solver still the big one.
- L2 + L3 (2026-12-25, same day): the two big milestones, and L2
  turned out to need no solver at all.
  - L2 corner placement in the PDF: the planned multi-pass threading
    solver was preempted by a typst discovery — `#place(corner,
    float: true)` RESERVES the figure's band in the flow. Prose stops
    above a bottom figure (breaks cleanly at the band, continues next
    page), flows below a top one, and the figure defers to the next
    page when its band would collide — LaTeX float semantics, single
    pass, deterministic. Ruled out along the way: `measure()` needs
    context AND collapses %-width images at auto width (11.57pt vs
    151.88pt); `#v(1fr)` greedily pushes the figure out; `float` is
    the number type (no wrap-float element in typst); `#align(left)`
    can't re-align a figure (show-rule can). ink-figures.lua:
    cornerOf() parses top/bottom±side from braces pos= or rule at=
    (braces still win); corners emit #place, sides keep ink-wrap.
    Verified on a scratch doc (inkwell/scratch/l2test): fig bottom-
    left p2 x=72 y≤707, fig top-right p3 x1≤540 y=72, zero overlap,
    @fig refs resolve, Figure N numbering in anchor order. DOCX
    unchanged (already exact via page anchors + wrapSquare). Bug fix:
    `size: letter` → typst wants `us-letter` (legal/tabloid too).
  - L3 Place panel: doc toolbar button; rows = labeled figures in the
    source, 3×3 slot grid + auto; click → upsertRule() rewrites
    `figure#label { at: … }` in the stylesheet text → save → recompile.
    upsertRule is pure + 6 tests (create/update/add-prop/remove/
    prefix-collision/round-trip; 161 total). E2E-simulated the click:
    fig:tr top-right → top-left, geometry confirmed, other figure
    unmoved. Drag-on-preview deferred (PDF iframe can't host overlays;
    slot picker is the honest v1).
  - Manual browser checks pending: #21 (style-pane glow), #22 (Place
    panel). Commit queue now: stylesheets + L1 + L2 + L3 + L4 +
    us-letter fix + close btn + icon + docx_wrap.
- Page-awareness for layout mode (same day, after first browser use of
  Place): the user's spot-on critique — the slot grid says where ON a
  page, but nothing said WHICH page a figure lands on (float deferral
  makes that a compile-time fact). Now the compiler reports it: the
  lua filter writes a figure manifest (Nth image-figure = "Figure N",
  label + caption), scripts/ink_figloc.py matches each caption block
  (starts "Figure N:", sits <60pt under an image — body refs have no
  colon and no image, can't false-hit) against the PDF, and the
  compile response gains figures:[{label,page,x,y,w,h}]. The Place
  panel shows a p2 badge per figure (? until first render). Verified:
  fig:bl p2, fig:tr p3, rects exact; plain doc returns [].
  - Next honest step: `page: N` targeting — bounded solver inserting
    #pagebreak() before the anchor until the figure's page matches
    (can push later, never earlier; report when unreachable).
- Paragraph anchors (same day): the user's alternative to `page: N`
  targeting — "align the figure with which paragraph" — is the better
  primitive: paragraphs are stable, page numbers shift. src/
  modules/doc/mdAnchors.ts (pure, 9 tests, 170 total): listAnchors
  (blank-line blocks + heading context + spans), anchorOf (last
  non-figure block before the figure line), reanchorFigure (move the
  ![..]{#label} line after the chosen block, blank-line hygiene,
  paragraph text untouched). Place panel: anchor <select> per figure
  (§ headings, snippet paragraphs, current preselected); choosing one
  rewrites the md (native edit), saves, recompiles. E2E: fig:bl
  re-anchored to the last section moved page 2 -> 4, corner kept.
  LaTeX float semantics, no solver.
  - Worked example on the real manuscript (il4.md, user-sanctioned):
    "align fig:nsclc at the bottom with the ADAPT-IT paragraph" —
    Place-panel equivalent applied by hand: strip `placement=right`
    from the braces (mdAnchors.stripPlacement, 3 tests, 173 total; the
    stale brace was silently vetoing the rule's `at:` — the Place panel
    now strips on slot click) + `figure#fig:nsclc { at: bottom-right }`
    in il4.style. First render sat centered, not flush: a figure block
    is full-width (caption spans the column), so #place measured the
    whole column — fixed in ink-figures.lua by shrink-wrapping
    #box(width: W) around the figure. Verified in the PDF: image
    x298-539 (right margin 538, gap -1pt), bottom band page 1, caption
    under it, zero text overlap, ADAPT-IT paragraph same page; docx
    anchor page-relative (6.49in from page top) + wrapSquare.
  - User tripped the band/wrap trap on the real doc: clicking ↘ on
    Figure 2 (fig:survival) replaced its side-wrap with a corner band —
    correct semantics (typst reserves the band, text stops above; only
    ← → wrap beside) but invisible in the UI. Added a legend line +
    per-slot tooltips to the Place panel. "Corner AND beside" remains
    L2b (deferred). 37 min left in session — stopping feature work.
  - Backend question (user): "should we replace typst? commercial
    options? LyX?" — answered no: LyX is a LaTeX GUI (and LaTeX bottom
    floats are bands too, so it wouldn't even fix L2b); commercial
    wrap-beside exists only in interactive GUI layout apps (InDesign
    anchored objects — violates the text-source mandate); Prince/AH
    Formatter have band semantics like typst. Checked typst tracker: no
    floats milestone, package authors blocked on text slicing (#8870).
    User's "define the space, fill the rest with text" is the right
    spec — wrote it up as the L2b band-split solver design note in
    2026-12-25_layout-mode.md (measure/solve/verify passes over the
    existing figloc rects + paragraph anchors, 2-4 compiles). Prototype
    next session.
  - "Own our own line breaker?" (user, effort max) — answered in
    2026-12-26_line-breaking.md: writing one means owning shaping
    (HarfBuzz-class), metrics, UAX#14, Knuth-Plass, hyphenation AND the
    page breaker (line+page breaking are one problem) AND PDF font
    embedding — i.e. rebuilding typst. The browser already owns all of
    it and ships the exact primitive we want: shape-outside (text
    around arbitrary shapes). Proposal: HTML/paged backend as backend
    #2 (IR = pandoc AST, .style gets a CSS emitter, Paged.js for
    pagination/footnotes, print-from-browser for PDF v1 — container has
    no chromium/libnss3, checked). Solver loop becomes in-process
    getBoundingClientRect; drag-on-preview becomes natural. typst stays
    default backend; prototype on il4 next.
  - "Aim high like InDesign?" — settled the vision: InDesign is the
    teacher (interaction model), not the target (no clone, no prepress)
    and never the tool (binary, GUI-only). The bet: their text-engine
    moat is now free in browsers; our text-source foundation is
    unretrofitable. Wrote 2026-12-26_indesign-ambition.md: Phase A live
    HTML backend (to=html, CSS emitter, Paged.js, shape-outside +
    in-page wrap solver, il4 as test doc), Phase B gestures-that-write-
    source (Place panel pattern generalized), Phase C manuscript depth
    (footnotes, thesis-scale pagination cliff). Will-not-chase list
    recorded. typst stays default backend; md/.style/.bib stay the only
    source of truth.
  - "Should we keep interactive?" — yes to the goal, no to the expensive
    route: gestures need click targets (ink_figloc rects) + source
    writing (upsertRule), not a live DOM. Rephased the roadmap: A′
    .style completeness + L2b typst solver (needed regardless), B′
    overlay gestures on the PDF preview with commit-on-mouseup
    (~2-3 s recompile per gesture, preview is always the real output),
    C′ the HTML/DOM backend demoted to conditional — built only if B′
    proves recompile latency unbearable. Tests the latency bet before
    paying for a second layout engine.

# 2026-12-26 — L2b: text threaded beside bottom-corner figures

- Finished the A′ build the strategy session queued: `wrap: true` on a
  bottom-corner `figure#label` rule now threads the anchor paragraph's
  tail beside the figure in the PDF (the layout no compile-from-text
  engine offers — our differentiator). Grammar (`plugins/ink-style.ts`),
  emit (`templates/ink-figures.lua`: part1 → overlay `#place` → narrow
  splittable `#block`), verification (`scripts/ink_figloc.py`:
  line-level overlap veto + gap), and a compile-time solver
  (`plugins/ink-compile.ts`) that binary-searches the split: phase 1
  finds the first split clearing the band, phase 2 maximizes it while
  the tail still reaches the page bottom (gap ≤ 26 pt, ≤ 60 pt as last
  resort). Splits are derived facts — cached in
  `.ink-build/<stem>.wrapcache.json` keyed on sha256(md+style), never
  written into the markdown. Cold ~10 s, warm ~1 s verified over the
  server API.
- Solver geometry lessons (measured on l2test): overlap is not the
  binding constraint once the figure lands below the flow — gap(s)
  grows monotonically with the split (each word moved to part1 drops
  part1 ~0.55 pt but shrinks the narrow tail ~1.6 pt), so phase 2
  searches on gap, with page equality as the window bound. `#box` is
  atomic (tail hopped pages); `#block` splits. `#box`/`#block` have no
  `align:` arg; the outer `#align(right)` for bottom-left figures
  cascades into the text — inner `#align(left)` pins it back.
- `// ink-wrap-band <label>` marker: the lua filter tells the solver a
  wrap figure's anchor can never split (absorbed by a side-wrap cell,
  anchored to a heading) — il4 went 23 s → 2.8 s by skipping the probe
  loop.
- Place panel: per-figure "wrap text beside" checkbox (upsertRule
  `wrap`, enabled for ↙/↘), legend + tooltips updated.
- Gate: tsc + 175 vitest + build green. Deployed on 5174.
- il4 findings (kept as-is, side-wrap — demo reverted cleanly):
  fig:survival's anchor paragraph lives inside fig:nsclc's side-wrap
  cell, so wrap can never thread there; and moving it out exposed an
  L2 band hazard — `float: true` reserves only for content flowing
  after the figure, so a mid-page corner figure collides with
  preceding text. Both recorded in `2026-12-25_layout-mode.md`; a
  band-verify/fallback pass is the identified fix.
- Next: B′ overlay gestures; browser checklist #21–25; band-collision
  fallback.

# 2026-12-27 — il4 de-formatting + document tabs

- Moved formatting out of il4.md into where it belongs: the four figure
  brace payloads (width/placement) became `figure#label { width: … }`
  rules in il4.style (defaults already covered nsclc), and the four
  standalone bold "headers" (BACKGROUND:, STUDY HYPOTHESIS…,
  EXPERIMENTAL APPROACH:, REFERENCES) became real `##` headings — the
  stray Word underlines went with them. Verified word-for-word
  identical text on every page; only ~50 words reflow upward from the
  headings' spacing; still 6 pages, figures within 3 pt. Originals
  kept: `il4.md.bak-20261227`, `.ink-build/il4-before-strip.pdf`.
  Inline lead-ins (`**Human samples:**`, `*[The goal:]{.underline}*`)
  stay — sentence emphasis, not page formatting; a `{.runin}` class +
  .style rule is the clean follow-up if we want them styled centrally.
- Doc tabs: doc mode now keeps every opened .md as a tab (strip above
  the toolbar — the active tab doubles as the current-file display).
  Unsaved edits survive switching (buffer stashed in the tab record,
  never written anywhere); ✕ saves before closing (active or
  background); beyond 3 tabs the rest fold into a … menu, active tab
  always visible. Tabs are session-only; no persistence.
- Gate green (175 tests); deployed on 5174. Browser check of the tab
  strip still to run (checklist item to add).
- Follow-up (same day): tabs moved into the main toolbar right after 📚
  as compact chips (doc-mode only via data-modes) — reclaims the
  full-width row above the editor. `cb15a9b`.

Afternoon session (same day), continuing the entry:

- Style pane gets vim (`ff084c5`) — the stylesheet editor was plain
  CodeMirror; now same `vim()` + status-bar mode reporting as the doc
  editor.
- Node-editor chain fix (`46a1a1a`): double-click reassembly of
  shattered PDF polylines stopped at junctions where 3+ same-stroke
  segments meet — spider-plot arms sharing the center no longer chain
  together. Select + N remains the no-gather path.
- Unified tab strip: the open figure joins the doc tabs (App-owned
  figure tab, ● dirty dot from a new svgDirty flag) and the strip is
  persistent in svg/doc/refs/style modes (`51060f1`, `eb9aa91`).
  Clicking a doc tab from refs/style leaves those modes (style sheet
  auto-saved). Guard-rails: closing a background tab no longer re-enters
  doc mode; stale editors can't overwrite stashed tab text.
- Toolbar redesign (`29b0fcf`, `97cc7b1`, `641f9e5`): top strip is now
  permanent chrome (Ink · Open path… 📁 Save ✕ · ¶ 📚 · tabs); svg tools
  + zoom moved to a second-row `#mode-bar` at doc-toolbar height; the
  stale top-right filename label is gone (docName is a detached store);
  Open SVG button removed (Open path…/📁/drag cover it).
- Ink Clipper (`af5e909`): Chrome MV3 extension (extension/, zip served
  at /ink-clipper.zip) + POST ink-api/refs/clip. One click on any
  paper page → doi.org BibTeX (or PMID fallback via esummary) appended
  to inkwell/refs/library.bib tagged `keywords = {to-read}`; dedupes by
  key or DOI. Learns the Ink base URL from any /node/<host>/5174 tab —
  survives node changes with zero config. Verified live: fresh DOI,
  dup, PMID-only record (test entries removed after).
- Open the paper (`5bd13e8`, `64e947c`): paperUrl() resolver
  (DOI → PMID → url field → Scholar search) wired as ↗ links in the 📚
  rows + detail pane, the Cite panel, and the doc-mode used-refs
  sidebar — check a paper before trusting the citation.
- Gate green throughout (175 tests). ~30 commits unpushed, awaiting an
  explicit push request. Next: browser checklist for the new chrome;
  clipper feedback after real use; deferred drag-on-preview unchanged.

Evening session (same day, `pageedit` branch/worktree), continuing the entry:

- **P1 page editing shipped (uncommitted, this worktree)**: the doc-mode
  preview is now interactive page images by default — hover highlights the
  paragraph under the cursor, click selects its markdown in the editor.
  A `PDF`/`Page` toggle (top-right, remembered) returns the native viewer.
  Mechanism (pandoc 3.12 exposes no sourcepos to lua — `el.pos` nil — and
  typst 0.15 SVG is glyph outlines, so both "obvious" routes are dead):
  `ink_figloc.py --lines` dumps rendered text lines (pt) → new pure matcher
  `plugins/ink-paras.ts` walks them with a monotonic cursor against
  `listAnchors` blocks (alnum keys, symmetric digit strip, median-pitch gap
  + tight-pitch heading break + next-head stop for lists/refs) →
  `{page,x,y,w,h,start,end}` per block; pages rasterize to
  `.ink-build/<stem>-pN.png` at zoom 2 (pymupdf). New client
  `src/modules/doc/PagePreview.ts` (pt→% overlay rects). il4: 50/50 text
  blocks matched, 0 unmatched; e2e through the compile route: 53 paras +
  6 PNGs in the response, offsets verified against the buffer.
  Stale guard: clicks are refused while the buffer is dirty (offsets are
  compile-time snapshots). 185 tests green (+10 matcher).
- Also fixed a server-killer: a failed compile left an unhandled rejection
  on the `compileDoc` finally-chain (`void next.finally(...)`), which
  killed the whole vite server on any EROFS/compile error. Now `.catch`d;
  the middleware's 500 path works. Found by the worktree's read-only binds.
- Worktree notes: `inkwell/` is gitignored → symlinked from `~/repos/ink`;
  test docs staged under `.ink-test/` (writable il4 copy for browser
  checks); container-started servers die with the session and can only
  compile docs inside the worktree — run 5175 from an OOD terminal.
- Next: browser checklist #26; then P2 (paragraph in-place editing →
  md byte splice + recompile) and the caret-continuity problem it needs.

## Late 2026-12-27 (pageedit worktree, evening) — P1 polish + merge
- Ran the Ink server as a `day`-partition batch job (outside the agent
  container): full write access for save-back/caches, survives the session;
  URL `https://ood-bouchet.ycrc.yale.edu/node/<host>/5173/` (OOD session
  must be live; CAS login is the first hop).
- FilePanel: dblclick a folder now **enters** it (roots the tree there);
  right-click menu (⌂ root here / copy path) + ⌂ button from earlier.
- Doc preview follows the opened file: switching docs blanks the pane with
  "Rendering name.md…" instead of showing the previous document's pages.
- **Editor→page sync**: clicking a paragraph in the md scrolls the page
  view to that block (`PagePreview.paraIndexAt`/`scrollToPara`, gated on
  block change so typing stays calm; page view only — the native PDF
  iframe can't be scrolled from JS).
- Removed the "Open path…" button — the left panel is the way in; modal
  FileBrowser stays for the refs picker.
- Merged `pageedit` → `main` (fast-forward to d52bc71). 185 tests green.
- Decided: **Route B** for on-page editing — editable HTML surface from
  our IR, typst demoted to print/export; staged so the typst page images
  stay the authoritative print view. Next: scaffold the HTML editing view
  for paragraphs/headings/figures on a fresh branch.

# 2026-12-28 – Route B stage 1: the Edit view (editable HTML page)
- Pushed `main` to GitHub (`d080997..89c1acf`) — first push of this line of
  work; done as a `devel` batch job (the container can't write the shared
  `.git`; the job authenticates with the user's own SSH key).
- **Route B stage 1 shipped** on `pageedit` (99037fb): a third preview
  surface, **Edit** — a contenteditable HTML page rendered from our own
  read of the markdown (blocks via `listAnchors`, inline subset: strong/em/
  code/links/images/`[@cites]`/`$math$`/`{#labels}`; everything else stays
  literal text). Typing in a block splices markdown straight back into the
  source buffer on blur; later blocks' offsets shift by the delta (no
  re-render, so Tab moves through the page). Figures render as images with
  captions, not editable yet.
- New `src/modules/doc/HtmlEdit.ts` (pure `renderInline`/`serializeInline`
  + the component); round-trip rule pinned by `test/htmledit.test.ts`
  (22 tests): serialize(render(x)) === x for the subset, so editing one
  paragraph never reformats its markup in the git diff.
- The two-state Page/PDF toggle became a segmented **Page / PDF / Edit**
  control (`ink.doc.view`, old boolean migrated). Edit needs no compile —
  it renders from the buffer, so it's instant even before the first Render.
  Source-pane typing syncs into the Edit view with a focus-aware debounce
  (never rebuilds while the caret is inside a block).
- Editor→surface sync now covers Edit too (clicking md scrolls the page
  column to that block).
- 207 tests green (the 9 jsdom errors in `completion.test.ts` are
  pre-existing CodeMirror-in-jsdom noise, reproducible without this work).
- Known stage-1 limits: no pagination (typst pages stay the print view);
  figures/captions not editable; raw spans (cites/math) round-trip but
  editing inside them edits the raw text; unknown constructs pass through
  as literal text.
- Next: browser-test the Edit view on the live server, then stage 2 —
  figure/caption editing + a `.style`-driven look for the page column.
- Same-session follow-ups (user browser-tested on the live server):
  side-placed figures float with real text wrap in the Edit view
  (d8c82c4); declared widths now honored for plain figures, height cap
  dropped (e9ef978); figures + captions hug the left margin (a3f295c).
  User verdict: "not as good as I thought, but I will let it go" — the
  HTML surface is usable for writing, but layout fidelity is its known
  ceiling; the typst pages stay the authority. Merged to `main` + pushed.

# 2026-12-29 – The Edit view becomes a package (`src/surface/`)

Two things carried in from 2026-12-28 that the previous entry didn't record:
the Edit view now renders its look from the `.style` (fonts, sizes, colors,
paper, margins — one stylesheet, two renderers: `ink-style.ts` → typst,
`buildCss` → CSS) and shows page breaks with a stale marker
(`2783a40`, `48806d3`, still on `pageedit`, unmerged).

## Where `.style` should live — discussion, no code

User asked whether `.style` could "fit in the CodeMirror buffer" the way the
markdown does, so the Edit view keeps feeding from live buffers. Mapped three
models against the code and settled on **two files, two owners** — the shape
that already ships: the main editor owns `.md`, `StylePane` (a second visible
CodeMirror: own undo, vim, dirty ●, Ctrl+S, rule-glow) owns `.style`, and
`HtmlEdit` is a pure reader of both.

- Rejected: one buffer holding both files behind a delimiter (a third
  representation of state — save must re-split at a line the user can delete,
  and every md-offset consumer needs a region guard).
- Rejected: a hidden headless CodeMirror for the sheet (a second owner of the
  same text while the pane is visible; and none of its benefits need CodeMirror).
- **Accepted gap:** a `.style` keystroke repaints the Edit view on the next
  Render, not instantly — `StylePane`'s updateListener only reports dirty
  (`DocModule.ts:250`). Consistent with "typing never triggers a compile";
  the fix is one optional `onStyle` callback if it ever bothers us.
- Also checked for silent data loss, since the design note makes "never
  clobber unsaved `.md`" a rule: there is none. `reloadFromDisk` refuses when
  dirty and names the keys (`DocModule.ts:1238-1241`); doc switching stashes
  the buffer per tab and auto-saves the sheet (`:426`); fit/anchor rewrites
  derive from the current buffer. Rule #8 is honored as *refuse + tell*, not a
  modal — kept deliberately.

## The extraction refactor

`2026-12-28_content-vocabulary.md` promised "the surface imports no Ink
internals — extraction is a copy, not a refactor." It reached into Ink twice
and its CSS lived in the host's stylesheet. Now **the folder is the package**:
`src/surface/{types,inline,css,HtmlEdit,index}.ts`.

- `types.ts` declares the `Surface` / `SurfaceDeps` contract as code
  (`HtmlEdit implements Surface`), plus `HtmlStyle` / `TextStyleProps` locally
  — the old `import type` from `plugins/ink-style.ts` is gone. Drift guard is
  the host's `style: () => parseStyle(…)` assignment, pinned again by a
  one-line assignability assertion in `test/htmledit.test.ts`.
- **The host hands the surface its blocks** (user's call over bundling or
  copying `mdAnchors`): `render(md, blocks, opts)`, `SurfaceBlock` declared
  locally and structurally satisfied by `AnchorBlock`. `mdAnchors.ts` stays
  shared and untouched — no duplicate parser, and the package ships no
  doc-mode helpers it doesn't need.
- Dep renamed to the contract's `spliceMd`; `CHROME_CSS` (the 22 `.he-*`
  rules) moved out of `styles/app.css` into the package, injected ahead of
  `buildCss` output so a stylesheet `page { margin }` still wins. The host
  keeps one line, `.doc-edit { … }`; that class is part of the output contract
  (`buildCss` scopes heading rules under it), so it is exported as `ROOT_CLASS`.
- `test/surface-boundary.test.ts` enforces the rule instead of remembering it:
  reads every file in the folder, strips comments, fails on any import that
  leaves it (type-only ones count). Verified non-vacuous — the same matcher
  flags `DocModule.ts`'s 7 outside imports and passes the surface's 3.
- Design note updated: contract now matches the shipped signature, with
  `setStyleRule` / `canDiscard` marked **reserved, not declared** (no dead API
  until figure dragging needs them); `CLAUDE.md` gained the `src/surface/`
  boundary line.

Outcome: `npx tsc --noEmit` clean, **222 tests green** (31 htmledit + 6
boundary; the 9 jsdom errors in `completion.test.ts` remain pre-existing),
production build fine. No behavior change intended.
**Not yet done:** browser pass on the live server (user hard-refresh), and the
work is uncommitted — `pageedit` now carries `2783a40`, `48806d3` and this
uncommitted refactor; git ops need the `sbatch -p devel --wait` route because
the container can't write the bare repo's `.git`.

## Three live-server fixes found by using it

- **`inkwell` had vanished from the file browser.** It is gitignored, so a
  worktree has no real copy — `ink-pageedit/inkwell` is a symlink into the main
  checkout — and `/ink-api/ls` classified entries with `Dirent.isDirectory()`,
  which is **false for a symlink**, so it was dropped from every listing while
  remaining reachable by typing the path (`stat` follows links). The listing
  now classifies with `stat()`; broken links drop out. This did not widen
  access: the path gate is lexical (`resolve`, no `realpath`), so reads through
  an in-root symlink were always allowed — the listing was only hiding it. If
  we ever want symlinks out of the repo unreadable, that is a `realpath` gate,
  a separate decision.
- **Tool rows no longer jump when switching modes** (user report). svg's
  `#mode-bar` was a full-width row above `#workspace`, so it started at the
  window's left edge, while doc mode's `.doc-toolbar` sits inside the pane,
  right of the folder panel. Markup now nests
  `#workspace > [#file-panel, #stage-col, #edit-panel]` with
  `#stage-col > [#mode-bar, #panes]` and `#panes > [#tree-panel, #stage-host]`.
  Aligning with the *canvas* instead would have been wrong: doc mode hides the
  element tree (`.doc-mode #tree-panel`), so the row would still shift 230 px
  between modes. Pinned by `test/layout.test.ts` (parses `index.html` and
  asserts the nesting) — 225 tests green, build fine. Geometry itself is
  eyeballed in the browser; no headless browser in the container.
- **Opening a doc under `inkwell` failed to compile** (user report): typst said
  `source file must be contained in project root`. Same symlink, one rung
  later: **typst canonicalizes the file it compiles**, so `--root` must contain
  the *real* path. `compileRoot()` matched roots lexically and handed typst
  `--root …/ink-pageedit` for a doc whose real path is `…/ink/inkwell/…` —
  inside that root as typed, outside it once resolved. Reproduced in isolation
  (`ln -s outside root/link`; the same command passes when the link stays
  inside the root, which is why the first probe looked inconclusive).
  `compileRoot` now realpath's both sides, so the doc resolves under the
  `~/repos` root `INK_FILE_ROOTS` already grants. Pinned by
  `test/compile.test.ts` (temp dir + symlink, 4 cases) — 229 tests green.

## Both side panels are hideable now (user request)

`E` hides the element tree, `P` the right-hand edit panel, `\` the folder panel
already did. One mechanism for all three: `App.togglePanel('files-off' |
'tree-off' | 'edit-off')` flips a class on `#app`, and `app.css` has one
`display: none` rule per class — no second hiding scheme, and the three toggles
stay independent. State is not persisted, as for the folder panel. A layout test
greps `app.css` for each `#app.<cls> <selector>` pair, since the union type in
`App.ts` and the selectors in CSS are the same name written twice.

Placement took a correction: the first version went into the app toolbar next to
📁, and the user sent it back — these are svg-only panels, so both buttons lead
`#mode-bar` (`E`, `P`, `sep`, then the text tool), which `applyMode` already
gates to svg mode: no `data-modes` on the buttons, no dead toggles in doc/refs
mode. `test/layout.test.ts` pins that order and their absence from the toolbar —
231 green.

## Where the server should run (user instruction)

Not on a fresh node each time: the OOD URL carries the hostname, so every
restart broke the open tab. It now runs **inside this session's own OOD
allocation**, on this node, as a step:

```bash
srun --overlap -n1 --job-name=ink-server /bin/bash -lc 'cd ~/repos/ink-pageedit && ./start.sh --fg'
```

Three things that had to be discovered: outside the container (a step is
spawned by slurmd, not by the container) or saves hit EROFS; `-lc` because
`module` only exists after `/etc/profile`; and `--overlap` because the
allocation has 2 CPUs and the agent holds one — a reserving step starved every
later `srun` (they hung Pending, then reported "Job/step already completing or
completed"). `sbatch -p day -w $(hostname)` also pins but only schedules when
the node has a free CPU, and it didn't. Recorded in `start.sh`'s header. The
step ends with the allocation, so the link is only as durable as the OOD job.

## The canvas scrolls when the figure is bigger than the panel

`#stage-host` was `overflow: hidden` and all panning was the CSS transform on
`#doc-wrap`, so a figure zoomed past fit was simply cut off: the off-screen
parts were reachable only by space-drag, and nothing said there was more figure
out there. Now the browser owns translation.

Design (the part worth keeping): `#stage-host` is the **scroll port** and
`#stage` is the **content box**, sized by `Viewport` to the figure's on-screen
extent (`contentBox = max(port, docScaled + 2·24)`). Because `stagePointFrom`,
the overlay and every hit test already measure from `#stage`'s own rect — which
moves with the scroll — **stage coordinates did not change at all**, so
`Overlay`, the marquee, the handles and the node editor needed nothing. Scroll
enters the math in exactly two places: `zoomAtCursor` (the transform absorbs the
move while it has room, the scroll takes the rest) and `pan`, which is now a
scroll delta. `tx/ty` stay on `state` but are clamped to `[0, box − docScaled]`
by `clampView`, so they are half-derived rather than free; `zoomAtPoint` and
`panBy` — the two functions that treated `tx` as free — are deleted.

Two things the tests pinned down that were not obvious while writing it:

- The view the user sees is `tx − scroll`, not each half. A zoom round trip at
  the same pointer lands on a different `(tx, scroll)` pair than it started from
  and renders identically, so that is the invariant `test/coords.test.ts`
  asserts (plus: the box is exactly as reachable from either half —
  `maxOffset + doc == box == maxScroll + port`, or part of the figure would be
  unreachable off one edge).
- A cursor given in stage px is `screen px + scroll`, so the second leg of a
  round trip has to re-derive it. Getting that backwards looks like a passing
  test.

Also: `#stage` steps out (`hidden`) outside svg mode — the doc/refs/style views
are absolute children of the same scroll port, and an oversized content box
would leave a scrollbar under the markdown editor — and the inline text editor
moved from the scroll port into the content box, since it is positioned with
stage coordinates and only coincided with the host while they shared a corner.
`#empty-hint` gets `overflow: hidden` for the same reason (a short window would
turn the start card into scrollable overflow). Wheel still zooms, opening still
fits — both the user's calls. 240 tests green, 9 new in `coords.test.ts`.

### Alt/Cmd-drag pans (user follow-up: the scrollbar is hard to catch)

Trackpad scrollbars are overlay-thin and hidden until you hover the edge, so the
new scrollbars are nearly unusable as a way to move the view. Alt (Option) or
Cmd now drags the whole figure, next to the existing Space-drag and middle-drag.

The collision worth knowing about: **Alt+click already means "walk up to the
parent group"** in `SelectTool.resolveTarget`. So the modifier cannot simply
claim the press. It is split by what is under the cursor — on empty canvas the
press pans immediately (otherwise the select tool would start a marquee and
clear the selection as a side effect of a pan), and on an element the press
still selects as before, with the *drag* handed over to the pan on the first
pointermove. That handover is free: `SelectTool` has a 3 px drag threshold and
does nothing to the document until it is crossed, so `gesturePending` +
`cancelGesture()` take the gesture over with nothing to undo and the pick kept.
Two new members on the tool, and `hitTest()` for the App's empty-vs-element
question — panning stays App's gesture, the tool only answers questions.

Discoverability, which was the actual complaint: the canvas now shows `grab`
while Space/Alt/Cmd is held (`#stage.grab-ready`, toggled from the tool's key
handlers), and the status line says "Bigger than the panel — Alt/Cmd-drag (or
Space-drag) to pan" once each time the figure grows past it (`Viewport.overflows`
re-arms the hint when it fits again). Two details fell out of doing that:
`getModifierState` reads the state *after* a keyup, so holding Alt and Cmd and
releasing one keeps the grab, and a `blur` handler clears it — alt-tabbing away
with a key down used to strand Space's grab cursor for good, which the old
inline-style version did too. The cursor moved from an inline style to a class
so `.panning` (grabbing) can win by rule order; `test/layout.test.ts` pins that
order, since it is the only thing that makes a drag under a held key read
right. 241 green.

## Session restore: the whole strip comes back, not just the last file

User report: after a reload only one file came back, "the last one opened, I am
not sure". They were right, and it was worse than it looked — `ink.lastFile` was
one path, written on every open, so *anything* opened later replaced it. That
included refs mode: `RefsModule.loadPath` wrote it, and `enter()` falls back to
`openDefault()`, so merely pressing 📚 was enough to lose the figure.

New `src/app/session.ts` (pure, 10 cases in `test/session.test.ts`): a session is
`{open: string[], active: string|null}` under `ink.session`, and
`restorePlan()` decides the order to put it back — markdown as **tabs
registered, not entered** (entering compiles; a typst compile per doc at startup
is the slowest way to say "open"), the figure parsed, and the active file opened
last because that is what decides the mode we end in. A `.bib`/`.style` that was
not on screen is dropped: refs is a single view, not a tab, and the sheet comes
back from the doc's frontmatter anyway. The old key is read once and deleted.

Written from live state (`sessionState()` reads the doc tabs, the figure link and
the refs link) on `pagehide`/`beforeunload` and after each open — so nothing had
to be threaded through every place a file appears, which is the reason the old
scheme kept missing some. `DocModule` gained `openPaths`/`activePath`/
`restoreTabs`/`closeAll`, `RefsModule` gained `path`, and `loadPath` no longer
touches localStorage.

Two things the new model forced that were already wrong: `restoreTabs` reads each
file rather than registering an empty buffer (a tab with an empty buffer is one
Ctrl+S away from overwriting the real file), and Close now really closes —
`closeFile` only left doc *mode*, leaving every tab in `openDocs`, so "Closed"
would have restored the whole strip. 251 tests green.

### Scrollbars, made visible (user: "I never liked the hidden scrollbar anyway")

`scrollbar-width: thin` was the wrong instinct on a trackpad: macOS draws
unstyled overlay scrollbars that hide until you hover the edge, so the control
reads as not being there. The parts are now named (13 px, dark track, light
thumb with a border for the floating look, `scrollbar-color` for Firefox) —
naming them is what forces Chrome/Safari to keep them drawn. Alt/Cmd-drag stays:
it is still the faster gesture once the figure is bigger than the panel.

## A .style or .bib no longer eats the figure (user report)

Opening a `.style` (or a `.bib` outside refs mode) as a plain text file changed
the toolbar and made the open-file list read wrong. Both had the same four lines
in `openText`'s `.style|.bib` branch: it called `doc.clear()` +
`stage.setDocument(null)` — destroying the figure, unsaved edits included,
unchecked — and `setLink(link)`, which is the **figure's** link: it drives the
FileWatcher and `save()`, so the sheet's `onSave` was writing through it, and
`docName.textContent = name` (the figure's name store, which `renderSvgTab`
labels the figure tab with) relabelled the figure "x.style" before its tab
vanished. That is the "weird opened-file list".

The text view is now what it should have been: a pane *over* whatever is open.
It keeps its own `textLink`/`textName`, touches neither the figure's document nor
its link, and gets a third tab host (`#text-tab`, next to `#svg-tab` and
`#doc-tabs`) with click-to-return, an unsaved dot and a ✕ that leaves the figure
and documents alone. Because the strip now has a place for it, `¶` and `📚` stay
in the toolbar in style mode too (they are app-level entries, not tools of one
file) — which required the pane to yield when refs or a doc opens on top of it
(`openLibrary`, `toggleRefs`, `backToSvg`), since the panes stack and the text
pane is the topmost: otherwise the library opens *underneath* and the only sign
is a toolbar that no longer matches the canvas.

The mode itself still collapses the tool row to 📁/Save/✕, which is right for a
plain text file — what was wrong was that the strip lied about what was open.
Session restore gained the text path (`mode === 'style'` → `textPath`). 252
tests green, one of them pinning that the strip has a tab host per kind of file.

## Why the fix "didn't work": the server was serving a stale build

The follow-up reports after the change above — the figure tab "still there but
unresponsive", then "it blinks but the content is still il4.style" — were not a
second bug. `./start.sh` runs `scripts/run-ink.sh`, which does `npm run build`
and then `vite preview`: the browser gets a **snapshot of `dist/` taken when the
server started**, so every edit made afterwards was invisible. `curl` of the
page settled it in one line — `index.html` pointed at
`assets/index-DfPEoY7P.js`, a hashed bundle, not at `/src/main.ts`. The old
bundle's `backToSvg()` had no `styleWrap.hidden = true` at all, which is exactly
"the tab is there and clicking it does nothing".

`scripts/run-ink.sh` now honours `INK_SERVE=dev`: it skips the build and runs the
vite dev server on the sources instead, so a browser reload is the current
working tree. Same port, same OOD URL, same file API; the cost is a slower first
load. Restart with

```bash
srun --overlap -n1 --job-name=ink-server /bin/bash -lc \
  'cd ~/repos/ink-pageedit && INK_SERVE=dev ./start.sh --fg'
```

and check what is actually being served before debugging behaviour again:
`curl -s http://$(hostname -f):5173/node/$(hostname -f)/5173/ | grep src=`.
Dev mode is the right setting while an agent is editing; `INK_SERVE=preview`
(the default) is the right setting for a server that should not change under
anyone.

Deviation from the plan: none in the code — the two suspect writers
(`openText`'s `.style|.bib` branch, `showText()`) were the only ones, and the
source was already correct. `npx tsc --noEmit` clean, 252 tests green. The
browser check of the .style → figure tab switch is still owed, now that the
browser can finally see the code.

## The element tree followed the figure out of svg mode (user report)

With the text view working, the next thing wrong was the panel beside it: switch
from the figure to `il4.style` and the canvas correctly became the sheet while
the element tree kept listing the figure's `<g>`s.

Not a new bug — the same old one, still. `#tree-panel`/`#edit-panel`/`#stage`
were hidden by two rules, `.doc-mode …` and `.refs-mode …`, whose classes were
toggled inside the doc and refs modules' `onActiveChanged` callbacks. Each mode
carried its own hide rule, so the third full-width view (the text pane, added
later) had none. A mode that has to remember to hide the chrome will forget.

Now `App.applyMode()` — which already computes the mode for the toolbar — sets
one class, `#app.svg-mode`, and a single rule hides the three:

```css
#app:not(.svg-mode) #stage, #app:not(.svg-mode) #tree-panel,
#app:not(.svg-mode) #edit-panel { display: none; }
```

The two module callbacks lost their `classList.toggle` lines (that was their only
chrome job), and the start screen gains from it: in `empty` mode the tree and
edit panel are now hidden too instead of sitting there empty. Pinned by a
`test/layout.test.ts` case that asserts the rule exists for all three panels,
that the per-mode rules are gone, and that App sets the class — 253 tests green.

## The text pane gets line numbers (user request)

Asked whether `il4.style` is on CodeMirror — it is: `StylePane` has built its own
`EditorView` all along (vim, history, bracket matching, the L4 rule glow), but it
was written as a *docked overlay* over the `.md` editor, so it deliberately
skipped the gutter. Now that it is a file view of its own, that reasoning
expired: added `lineNumbers()` + `highlightActiveLineGutter()` and the same
`.cm-lineNumbers .cm-gutterElement` padding the `.md` pane uses, so the two
editors match. The docked copy in doc mode gets numbers too — same instance.

While in there, the header button said "Save style" while editing `library.bib`;
it is now "Save", with the tooltip saying what it does (write the file, and
re-render the preview if a document is open). 253 tests green, no test pinned
either string.

## A reload lost the .style tab (user report: "is this the design?")

It was — `restorePlan` dropped any `.bib`/`.style` that was not the file on
screen, with a comment saying those are "single views, not tabs". That was true
of the pane and false of the file: the strip had a tab for it, so the reload
quietly closed a file the user had open.

Now the plan carries `text` as well as `tabs` and `figure`, and
`App.restoreSession` opens it with `show = false`: the file is read, its tab is
in the strip, and the pane stays behind whatever else is on screen — showing it
would cover the figure the user was looking at when they refreshed. One pane, so
the last one wins when both a `.style` and a `.bib` were open. `renderTextTab`
now keys the tab on "a text file is open" (`textName !== ''`) rather than on the
pane being visible, which is what made the tab and the screen the same fact.

Known limit, unchanged: refs *mode* is not restored. A `library.bib` that was up
in the reference manager comes back as a plain text tab, because the session
records paths, not which view held them. If that bites, the session needs a
`mode` field rather than a guess from the extension. 254 tests green, three
`restorePlan` cases now covering the text file.

## Inkwell moved out of the git tree (`INK_INKWELL`)

The data folder (refs + doc + figure) shouldn't live inside the repo, but
three client spots and three server spots hardcoded `<repo>/inkwell/…`.
One knob now decides: `INK_INKWELL` (new `plugins/ink-paths.ts`,
`inkwellDir()`), resolved in the same order everywhere — env, repo
checkout, `~/repos/inkwell` fallback so `npm run dev` and the tests need
no env at all after the move.

Server: inkwell joins `allowedRoots()` (file API) and `compileRoot()`
(typst sandbox) automatically; new `GET /ink-api/inkwell` tells the
client where it is (`apiInkwell()`), used by the 📚 default and
`new doc`; clip fallback and `import_doi.mjs` follow the env.
`run-ink.sh` exports `INK_INKWELL` + derives `INK_BIB_PATH` from it.
Tests read the real library/fixture through `test/inkwell.ts`.

Move (user shell — the agent container can't write `~/repos`):
`mv ~/repos/ink/inkwell ~/repos/inkwell`, then restart via `start.sh`.
Gate: 254 tests green (9 jsdom `getClientRects` unhandled errors are
pre-existing in `completion.test.ts`, verified on clean HEAD).

## `./start.sh DIR [FILE …]` — launch with a data folder

First positional arg, if it is an existing directory, becomes
`INK_EXTRA_ROOTS`: `run-ink.sh` prepends it to `INK_FILE_ROOTS`, so Ink
gets read/write there and it shows up in the file browser. The files
after it may be named relative to that folder
(`./start.sh ~/repos/inkwell il4/il4.md figure/001_spider.svg`);
absolute paths and the old file-only form keep working. Verified by
dry-run (stubbed launch): relative→folder, absolute→as-is, no-folder→cwd.

## One URL, many tabs (`?open=` × N)

`start.sh` printed one browser URL per file — the user wanted the files as
tabs inside a single Ink editor. App now reads `getAll('open')` and opens
each sequentially (`autoOpen`), landing on the first; `start.sh` emits one
URL with repeated `open=` params. Server runs as an sbatch job pinned to
the node (`--fg` so the job IS the server — an srun step that exits takes
the server with it; `hostname -s` for `-w`, FQDN is rejected).

## Locked mode: `./start.sh DIR` limits the app to DIR

The folder argument now means "this is all Ink may open/save", not "an extra
root": `INK_ROOTS_ONLY` (checked in the new shared `allowedRoots()` in
`plugins/ink-paths.ts`, used by ink-files and both ink-compile sites) drops
the repo cwd and the INK_FILE_ROOTS defaults; only DIR + the inkwell stay
reachable. The left file panel follows on its own (it shows roots[0], and a
saved-but-now-forbidden last-used folder falls through to roots[0]).
Restarted the node's server in this mode (dev serve, pinned sbatch — the
user's own Jupyter-terminal dev server was holding 5173).

## ＋ new files in the file panel (md brings its .style)

`＋` in the file panel head: prompt for a name (.md default), create in the
shown folder, never overwrite (stat first), then open. `.md` gets the house
frontmatter — `style: nature`, `stylesheet: <name>.style`, and
`bibliography:` computed by `relpath()` from the folder to the inkwell
library — plus a starter `.style` alongside (skipped if one exists). `.svg`
gets a blank viewBox canvas; `.style`/`.bib` their starters. Pure `relpath`
lives in FileLink (4 tests; my first expectation was wrong — a file in the
folder's own parent IS `../x`, the code was right).
Gate: 258 tests. Session note: the node time-limited mid-gate; rerun clean,
server job survived on c1104u13n03, create-flow verified live
(POST → read-back → removed via a node-side step).

## New md ⇒ new .style, everywhere

The top-strip new-doc (¶ / `new doc name`, always `<inkwell>/doc/`) now
follows the same house rule as the panel's ＋: it writes the `<name>.style`
companion (skipped if one exists) and points `stylesheet:` at it from the
frontmatter — nature and slides templates alike. Templates moved to
`core/doc/templates.ts` so the two paths cannot drift. The panel's ＋ keeps
its unique power: create in ANY folder, not just inkwell/doc.

## The .style pane gets its own toolbar — and hints

The pane head showed the filename again (the tab strip already says it) —
replaced with a real mini-toolbar for the file: `?` (cheat sheet card),
dirty dot, Save. The `?` toggles a one-screen dialect card (selectors,
props, values, precedence). Deeper hints while typing (`styleHints.ts`,
kept in sync with ink-style.ts): Ctrl-Space/typing completion — selectors
outside blocks, per-selector properties inside, values after `prop:`
(placement/at lists, papers vs points for the two `size`s, figure#label
adds at/wrap) — and a lint gutter turning parseStyle's own messages into
inline red squiggles (@codemirror/lint added). 7 tests on the completion
context logic; 265 green.

## Active tab made visible

All three tab kinds already carried `.on` when on screen — the style was
just too subtle to read as "current". `.on` now uses the accent: orange
border + soft glow + white text. CSS-only.

## Exactly one tab lit (data-mode gating)

Doc tabs' `.on` means "current doc" and survives switching to the figure or
the style pane — so two tabs could wear the accent at once. `applyMode` now
also sets `#app[data-mode]`, and the accent CSS is gated per mode: only the
tab kind on screen lights orange; the current-but-covered doc tab keeps the
old subtle look (still tells you where clicking back lands).

## Session follows the user: server-mirrored open files

localStorage restore never left the browser — switching computers lost the
tabs. writeSession now also POSTs the same JSON to `/ink-api/session`
(keptalive, so the pagehide write lands); the server stores it at
`<inkwell>/session.json`. Startup: server copy wins when present (an EMPTY
one is a deliberate blank — no resurrection from localStorage); local is
the fallback when the server has none or the API is off. start.sh without
files deletes a stale launch.json so old ?open links can't revive files.
Restarted blank (`./start.sh ~/repos/inkwell`), seeded `{"open":[]}`.

# 2026-12-30 – Deck polish + talk mode + Contents panel

Journal-club deck work (il4) drove four app features.

## Slide titles: house style + title case (typst + pptx)

`slides.typ`: level-1 headings render 24 pt bold Yale blue (#00356B),
title-cased by a node-walking `titlecase()` (small-word list, hyphen
segments capitalized except dash runs, colon re-caps). Typst 0.15 API
landings: no str.upper (globals only), no array.pos, `join` is a method,
`{expr}` at line start is literal — only `#{}` executes. pandoc's pptx
writer ignores typst presets, so `scripts/pptx_style.py` post-processes
every pptx export with the same style/casing (wired into ink-compile).
Deck: merged Fig 3a–d + 3e–h into one slide via a `keep`-composite
(pandoc gives each image block its own slide); gutter snap boundary moved
to the true zero band (298) so the e/f letters survive.

## Toolbar: symbols, and two buttons retired

Thirteen word-buttons wrapped the toolbar — all are now single symbols
with hover tooltips. Fit/Bundle/Check buttons removed; commands remain
(`fit <n>`, `bundle`, and `check` is now a command too, via
`CommandBar → docCommand('check')` → `DocModule.toggleCheck`).

## Present mode: real slideshow

Present used to be "preview pane, fullscreen". Now: toolbar and the
Page/PDF/Edit pill hide under `.presenting`, and the compiled page PNGs
render as a one-slide-at-a-time overlay (`.doc-slides`) on a dark
backdrop — arrows/Space/PageUp-Down/click (left third = back) navigate,
Home/End jump, Esc exits via fullscreenchange; next slide preloads; a
mid-talk recompile keeps the current slide.

## Contents panel (☰) for docs

The element tree's slot in doc mode: heading outline, 230 px, same title
style. Entries carry hierarchical item numbers (deck = slide numbers,
doc = 1/1.1/2…), md line number in the tooltip; click jumps the caret
and the existing cursor→preview sync scrolls the page along. Re-renders
on edit, on open (`enter`), and on disk reload — programmatic
`editor.value` writes don't fire onEdit, so both call sites are explicit.

## Session remembers the refs library

`session.json` gains `library` (+ `tableShown`) so the refs table and its
library follow you across machines; clipper notify says which bib it
wrote. Omitted keys keep old session shapes byte-identical.

Outcome: deck (29 slides) exports styled PDF + PPTX; talk mode and the
numbered TOC got a real test at the journal club. Repo hygiene: `.tmp/`
(probe files, deck copy) is gitignored.

# 2026-12-31 – Foldable TOC, multi-tab text files, brand mark

## Contents panel folds

Headings with children get a ▾/▸ twisty; clicking it hides the whole
subtree (state keyed by section number, survives typing/recompile).
Clicking the title still jumps. (Decks show no twisties — all level 1.)

## The text view became a tab list

`.style`/`.bib` files shared ONE slot in the strip: opening a second bib
silently overwrote the first (user report: "il4.bib doesn't show
correctly with tab"). Now App keeps `textTabs[]` — one tab per file,
per-tab dirty dot and ✕ (confirm only for the dirty one), neighbour
shown on close. `styleView` is the live buffer of the SHOWN tab;
`stashText()` writes it back on every switch (text+dirty only — per-tab
undo history is a known gap; unifying with DocModule's tab machinery is
the clean endgame). `restorePlan.text` → `texts[]` so every sheet
survives a reload (session tests updated). A .bib in the refs table also
registers its text tab (`registerTextTab`/`openTextQuiet` — no view
change, no refs.exit() side effect): table and raw text are two views of
one file, the strip shows the file either way.

## Misc

Brand mark: favicon before the "Ink" wordmark in the top strip.
`il4.bib` reformatted to the house layout (one field per line, aligned
`=`, canonical order) by a scratch script; original kept as
`.bak-20261230`. Deck renamed `journalclub-2027Jan04.md` (mv +
session.json fixup; Ink has no rename feature yet — offered).
272 tests pass; server moved to a1132u31n04 (job 39465977).

## Gel quantifier G2 — the confirm-GUI

Built the Ink overlay on quantify.py (same-day G1 CLI): the script
computes, the GUI confirms, the text file is the truth.

- quantify.py: truth file is now JSON (`<stem>.regions.json`, stdlib
  everywhere — no yaml); `--regions f.json` measures the given windows
  (no detection), `--json` puts `{regions, rows}` on stdout for the
  server, logs move to stderr. Detection numbers unchanged (gelB:
  K23A 3064.2 / E69A 3080.0 / WT 2465.5 / ladder 322.1 + 1453.8).
- `POST /ink-api/gel?path=<image>` (new `plugins/ink-gel.ts`, behind
  the roots gate): `{}` rerun · `{regions}` save+measure ·
  `{detect:{lanes,labels,crop,exclude}}` detect; 60 s timeout,
  quantify.py's JSON error object passed through.
- `src/modules/gel/GelModule.ts`: image + SVG overlay in crop coords —
  lane lines drag in x (a shared boundary moves both lanes), band
  boxes move and resize top/bottom, exclude zones drag; **Save &
  rerun** writes regions.json and refreshes the numbers table
  (lane · y · volume · frac). Opening a .png/.jpg/.webp from the 📁
  panel routes here — `openByPath` intercepts before the text read
  (utf8-decoding a PNG is mojibake); gel is a fifth mode in
  computeMode, mutually exclusive with svg/doc/refs/style.
- `ls` now lists images + .csv + .regions.json; .json opens as a text
  tab; MIME map gained jpg/webp.
- Smoke tests (throwaway dev server rooted at the fixture dir):
  rerun / detect / save / error / forbidden all green; widening the
  WT window [100,147]→[90,160] moved its volume 2465.5→2740.6 and
  persisted to the file. 272 tests pass; server rebuilt with INK_BASE
  and bounced (job 39498856, a1132u31n04).

### G2 polish rounds (same evening, browser-tested by the user)

- Band grips (the top/bottom resize strips) read as stray boxes at rest —
  now invisible until the band is hovered (band elements grouped in a `<g>`,
  CSS `:hover` reveals; grips stay hit-testable while invisible).
- Bug caught by the user: hiding the shared toolbar in gel mode also hid
  the file tabs (they live inside `#toolbar`) — no way back to the md
  editor. Toolbar now stays in gel mode; 📁 ¶ 📚 ✕ declare `gel` in
  data-modes; every tab click / backToSvg / closeFile exits the gel view.
- Zoom: Ctrl/⌘+wheel at cursor, ＋−⤢ buttons, fit-on-open (never past
  1:1); transform wrapper around img+svg, so the overlay zooms with the
  pixels and the drag math (which measures the on-screen scale) stays
  exact. Scroll extent carried by an explicitly sized wrap.
- Session: the gel image is the active file while shown (RESTORABLE gained
  image extensions; sessionState pushes it) — reload restores the blot,
  rerunning regions.json (saved adjustments survive; unsaved drags don't).
- Numbers panel: splitter (invert, `ink.gel.table.w`) + ▤ hide button
  (`ink.gel.table.off`), both persisted.
- The panel became an editor: lane-name and y₀–y₁ input cells (invalid
  snaps back), ✕ per band, double-click a lane adds a 40 px window
  (overlap-guarded). volume/frac are read-only and blank to `—` after any
  edit until Save & rerun — no stale numbers next to changed windows.
  273 tests pass (new: image restore through the session plan).
- Examples moved to `inkwell/gel/` (served root) so the GUI can open and
  re-save them; the repo's `.tmp/gels` is gone.

## G3 — live re-run (2026-12-31, later)

- GUI edits autosave: any drag/cell/delete/add queues a 900 ms-debounced
  Save & rerun — regions.json written, volumes back in the table without
  pressing anything. In-flight edits re-arm (no racing the measurement);
  leaving the view flushes the pending save. Save & rerun stays as the
  manual button.
- Outside edits come back live: FileWatcher on `<stem>.regions.json` and
  on the image (2 s stat poll, same watcher the text tabs use). A changed
  json (vim, hand-run quantify.py) reruns and repaints; a replaced image
  reloads its pixels. The GUI's own writes syncBaseline() so they don't
  echo; unsaved GUI edits win over a reload until they autosave.
- 274 tests pass.

Next: tif display (sidecar raster); crop editing from the GUI.

## M7 — CSV/TSV editor + data→plot (2026-12-31, later)

The Prism-shaped "I have numbers, give me a fixed plot" loop, built the gel
way: text is truth, the GUI confirms, scripts compute. Plan
`wondrous-hatching-pie` (matplotlib first — ggplot2 rung later, the spec
stays backend-neutral; full grid editing; bar+error/scatter/line, box/violin
deferred).

- `scripts/plot.py` (standalone CLI): long-format csv/tsv → `<stem>.plot.png`
  + `.pdf` beside the data (figure-sized, 7 pt, spine cleanup — drops into
  the doc pipeline). Truth = `<stem>.plot.json` (plot type, x/y/group, error
  sem/sd/ci95/none, log axes, labels, size). `--json` contract as quantify.py.
- Server: `plugins/ink-plot.ts` + `POST /ink-api/plot?path=` — `{spec}` saves
  the spec and renders, `{}` renders what is on disk. /ink-api/file write
  allowlist gained csv/tsv/tab; MIME gained text/csv.
- Client: `src/modules/table/csv.ts` (pure parse/serialize/guessSpec —
  quoting, CRLF and trailing-newline preserved) + `CsvModule` — grid left
  (input cells, header renames propagate into the spec, row/col add/delete
  via click-to-select), Prism-like plot preview right (splitter
  `ink.csv.plot.w`), toolbar selects, 900 ms autosave + FileWatchers on both
  the csv and the plot.json (gel G3 pattern). Session restores the csv.
  288 tests pass (csv round-trip, guessSpec, csv session, module smoke).
- Server smoke: bar chart of gelB.bands volumes via curl — bars match the
  gel volumes, SEM bars visible on the two-band lane; bad column → clean
  JSON error. Fixed a plot.py naming bug the smoke caught: chained
  `with_suffix` turned `gelB.bands.csv` into `gelB.plot.png` (ate
  `.bands`); now all three files share the full stem.
- SVG rung (user: "the plot should be svg that i can edit"): plot.py also
  writes `<stem>.plot.svg` with `svg.fonttype=none` (text stays `<text>`,
  14 of them in the gelB smoke), and the toolbar's **✎ SVG** opens it in
  the figure editor through openByPath — no new editor code; the svg branch
  already exits the csv view. Render overwrites the svg (the render is the
  render; editing happens in svg mode).

- Three stations (user: "the csv editor only have edit for data"): the csv
  view is grid-only with a 📈 button; the **plot interface** is its own
  module opening `<stem>.plot.json` (type/x/y/group/error + size presets
  panel→full + in/cm/mm W×H boxes — "8.9cm" strings live in the spec,
  strokes scale with the canvas, 7 pt fonts never); ✎ → the existing
  figure editor. openByPath routes `.plot.json` to PlotModule; 📈 and ⤺
  hop between stations, and `exit()` now awaits the autosave flush (a 📈
  could otherwise read the csv before its write landed).
- Left tick panel (▤ show/hide between ⤺ and Render, splitter-remembered):
  x/y tick values, labels, max count, angle, tick pt, y min/max;
  type-aware extras (bar: group/bar gaps; scatter: point size); and the
  live plot.json textarea with Apply/↺ underneath — GUI for the common
  knobs, text for everything else.
- Provenance: the plot svg embeds its effective spec + `_csv` (+
  `_rendered`) in `<metadata>`; `plot.py --from-svg fig.plot.svg` replots
  png/pdf beside the csv and never touches the svg.
- Conflict mechanism (user: "lock the csv/svg while plotting is ongoing"):
  browser-side locks go stale on crashes, so — the server queues renders
  per csv (in-memory promise chain in ink-plot.ts, no lock files);
  plot.py stamps `_rendered` in the svg metadata and keeps any svg whose
  mtime is later (hand-edited in the figure editor) — redraws png/pdf
  only, reports `svg_kept`, the status says so; delete the svg to force.
  (A pdf-mtime rule was tried first and is wrong: after one kept render
  the fresh pdf outdates the kept svg and the next render clobbers it.)
  The csv needs no lock — watchers + re-render self-heal. Smoke: hand-edit
  → two renders keep it → delete → fresh render, via the real route.
- Station tab in the top strip (user: "i still need the csv file name on
  the top strip, otherwise i can't go back after move around"): the last
  gel/csv/plot station gets one persistent tab beside the doc tabs — the
  plot station's tab names the DATA (`gelB.bands.csv`, not the spec);
  click walks back, ✕ closes. The plot bar's own name is the csv too, and
  clicking it jumps to the grid. layout.test.ts (written to catch exactly
  this "strip claims nothing open" gap) now expects the third host.
- Zoom − / + now lands on exactly 100 % when a step crosses it (pure
  `zoomStep` in coords.ts + tests; wheel zoom stays continuous — snapping
  there feels sticky). The ×1.25 ladder from a fit scale (93 % → 116 %)
  never contained 1 — the user's complaint.
- Server bounce hit a full node (the user's ood-jupyter holds 5 CPUs,
  63/64 allocated): sbatch sat Pending, so the server now runs as an
  `srun --overlap` step of the session allocation again (memory updated:
  srun arrives with HOME unset — export it). 296 tests pass.

Next: browser-test checklist #31–32; ggplot2 backend rung; box/violin;
wide→long pivot helper; commit+push when the user says go.

# 2027-01-01 – Readable chrome + the slides house style becomes a .style knob

What was done (continues 2026-12-31; light theme tokens shipped there):

- Readability round for the user's eyes: light palette went WARM paper
  (chrome #f6f4ee, ink #33302a, canvas #d3cfc4 — the pure-white chrome read
  "tiny whiter" next to Claude), chrome font is now
  `"Segoe UI Variable Text", "Segoe UI", system-ui` (user picked it from a
  shortlist: the previous stack rendered thinner strokes at the same px),
  and every chrome size went +1 px (base 14). layout.test.ts's token test
  keeps both palettes in lockstep.
- Slides customization (user: "slide title is processed very well … but
  people might like other way"): the mechanism already existed (slides
  preset uses `show heading: set text` so a stylesheet's `heading.level-1`
  block wins), what was missing was discoverability and two baked knobs.
  - `styleTemplate(stem, kind)` (templates.ts) gains a slides variant:
    every knob as a COMMENTED rule (heading.level-1/2, text, caption), so
    an untouched file compiles identically and uncommenting one line is the
    whole story. newDocNamed passes `kind`.
  - `title-case: off` frontmatter (slides): the preset title-cases inside
    its show rule, and show-rule bodies capture definition-time scope, so
    the switch re-issues that rule without titlecase() right after the
    preset in the ink-compile head; pptx_style.py takes a `no-titlecase`
    arg for the export half. Slides md template hints both.
- Smoke (route, real server): deck with `title-case: off` +
  `heading.level-1 { size: 30pt; color: #0F62FE }` → PDF span
  'effects of IL-2 on T cells' size=30 color=#0F62FE; same deck without
  the switch → 'Effects of IL-2 on T Cells' (preset titlecase intact);
  pptx slide title run keeps the author's case. 297 tests pass.
- Gotcha found: /ink-api/compile compiles the POST BODY (the editor
  buffer), not the file on disk — a curl smoke with an empty body gets a
  blank A4 PDF, which looks exactly like "the slides preset never applied".
  Send `--data-binary @file`.
- vim ex line in every editor pane (user: "does :w save file in the
  codemirror?" → it didn't; now it does). Built on the engine's
  host-defined commands: `Vim.defineEx` once, per-pane dispatch through
  WeakMaps keyed on the CM5 wrapper (`registerExHost` in CodeEditor.ts).
  `:w` save · `:q` close tab (dirty prompt rides along) · `:wq` awaits the
  save before quitting · `:open <path>` + `:o` — the engine's command
  matcher only hits exact registered keys, so the abbreviation needs its
  own defineEx. Tab completion: the ex prompt is an `<input>` inside the
  editor element, so a capture-phase keydown on the pane claims Tab
  (`attachExTab`); `:open` args complete via /ink-api/ls, longest-common-
  prefix, dirs with trailing /. `~` expands by deriving /home/<netid> from
  the roots list. Relative args resolve against TWO bases — the open
  file's folder, then inkwell (stat-probe, first hit wins) — because
  `:o il4/x.md` from inside il4 used to become il4/il4/x.md.
- Verified live: stat probes (doubled path → 500, inkwell path → 200),
  served bundle carries the new code, user confirmed `:open il4/journalclub-<Tab>`
  completes and opens from the deck. 297 tests pass, tsc clean.
  Checklist #34 added.

- P2a page gestures (user: "each paragraph is a text box — can we add,
  remove, move?"; design discussed first, ladder P2a → P2b type-on-page →
  P3 figure drag): click a paragraph rect → it rings, a floating bar
  offers ＋ ↑ ↓ ⌫. Every gesture is ONE byte splice on the editor buffer
  (pure math in `src/modules/doc/pageEdit.ts`, 9 tests in
  pageedit.test.ts — delete closes up the separator run, move swaps two
  adjacent blocks and REFUSES when non-whitespace sits between them, so a
  list/table can never be jumped over), applied via
  `CodeEditor.applySplice` (single undo entry; Ctrl+Z restores).
  Delete/move then `save()` — which recompiles — so the page confirms the
  edit (Place-panel L3 precedent: GUI action → text lands → render
  confirms). ＋ inserts `\n\n` + caret only: an empty paragraph is
  invisible in md, so no pointless save; the box appears once typed and
  rendered. Guards: same double check as pickPara (not dirty + anchors
  still match the compiled page). 306 tests pass.
  NEXT (same evening): user reported "no rings" — the gestures had gone
  into the Page view, but "each paragraph is a text box" was the EDIT
  view (HtmlEdit surface) all along: the user had been clicking there.
  Lesson: ask which view before building on one. The bar is now shared
  (`gestureBar.ts` factory): Page view anchors it to the clicked rect,
  Edit view anchors it to the focused .he-block (focusin → showEditBar;
  its buttons blur on purpose so an in-flight inline edit commits before
  the splice; a deferred focusout check retires it). The Edit view needs
  no staleness guard — its blocks are rendered from the live buffer, so
  blockRange(i) IS the buffer's range — and it can swap across lists
  (the surface numbers raw blocks too), while the Page view still
  refuses those. Also fixed: `.pv-bar{display:flex}` was beating
  [hidden] (author CSS always does — need an explicit .pv-bar[hidden]).
  Next rung when asked: P2b double-click → textarea over the rect
  (commit-time reflow, not per-keystroke), P3 drag figure = move anchor
  (float decides placement; corner drops should upsert the .style rule,
  not invent a new mechanism).

- P2b type-on-the-page, same evening (user reversed the "unnecessary"
  verdict with "let's finish this, go ahead p2b"): **dbl-click** a Page-
  view paragraph → a paper-white textarea opens over the rect holding the
  block's RAW MARKDOWN (it edits the source, visibly). Blur or Ctrl+Enter
  commits → one undoable applySplice + save (which recompiles); Escape
  abandons; empty text = delete. PagePreview owns the overlay geometry
  (widest rect on the block's first page, ≥62% column, ≥4.5em) but asks
  the host for text (`textFor` = the same dirty+anchor double guard) and
  hands back commits (`onCommit` refuses if the source went dirty while
  the textarea was open — nothing writes blindly). setData/clear close an
  open editor without committing. 4 new jsdom tests (314 total); the
  layout token test bit me once — paper colors must be rgba literals,
  not hex, and deliberately NOT chrome tokens (the raster page is white
  in both themes). Checklist #36.

- P3 figure drag, same evening (user: "let's do p3 now"): Page view,
  mousedown+drag on a figure rect (5 px threshold; cursor grab/grabbing)
  → the rect fades, an accent drop line snaps to the nearest block edge
  (pointer y → page box → PDF points → nearest before/after edge across
  all block rects, dragged figure excluded). Release → relocateSplices
  (delete + insert in original coordinates, dispatched through new
  `CodeEditor.applySplices` as ONE undo entry — CodeMirror's ChangeSet
  maps them past each other; dropping adjacent to itself is provably a
  byte-identical no-op, tested) → save → re-render. Semantics stated in
  the docs: the drag moves the ANCHOR, the float solver still decides
  placement; corner slots stay the Place panel's (.style `at:`). A drag
  suppresses the click (never opens the file); re-render/tab-switch
  cancels an in-flight drag without relocating. 4 new pure tests (318).
  Checklist #37. That's the ladder: P1 look → P2a structure → P2b words
  → P3 pictures. P4 (inline formatting chips) remains unbuilt/unasked.

- P3 field report (same evening): user hovered a figure in the real doc
  (il4 journalclub) — nothing to grab. Two latent gaps in the figure-rect
  pipeline, both predating P3 (P1 had only ever been exercised on labeled
  raster figures): (1) captionless figures (`![](x.png){width=95%}`, empty
  alt → pandoc makes no Figure block) never entered the lua figmanifest at
  all; (2) svg figures embed as VECTOR paths — pymupdf's get_image_info
  only lists rasters, so labeled svg figures had no rect either. Fixes:
  lua manifest now records bare image paragraphs (n=0, label "");
  ink_figloc pairs label-less entries with the images the captioned pass
  left over, in reading order, ONLY when counts agree exactly (a mispair
  would drag the wrong picture); captioned figures with no raster nearby
  fall back to the union of >40 pt drawing paths sitting directly above
  the caption (text rules are far too thin to qualify). Verified via curl
  compiles: journalclub 13/13 figures, report.md + wraptest.md svg rects
  land exactly on the probed drawing. One self-inflicted crash found this
  way: this pymupdf's Rect has no `.tuple` — figloc died mid-compile on
  the first labeled hit (server swallows figloc failures, so the symptom
  was just "0 figures"). +1 paras test (319).

Next: user browser-checks checklist #33–#37; ggplot2 backend rung;
box/violin; `:x`/`:e` if asked.
- Deferred by the user (2027-01-01): a backend-neutral page-break marker
  (`\newpage`-style, lua-translated per export). The trigger will be real
  need; until then `{=typst} #pagebreak()` is the PDF-only escape hatch
  (verified: pandoc needs the `=`, plain ```typst fences print verbatim,
  `\newpage` is dropped). If built: PPTX semantics decided already —
  ignore the marker there, and say so in the docs.
