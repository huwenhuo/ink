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
