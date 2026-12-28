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
