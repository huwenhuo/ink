# The high aim — roadmap (2026-12-26)

North star: **InDesign's interaction model for manuscripts, on a
foundation InDesign can't have** — text-native source (md + `.style` +
`.bib`), git-diffable, AI-controllable. InDesign is the teacher, not the
target, and never the tool. The bet: Adobe's 25-year moat (the text
engine) is now free in every browser; our source-of-truth foundation is
something Adobe cannot retrofit. The gap in the world is the
intersection — no tool has both direct manipulation and a text source.

One-line version: **layout that agents drive and humans approve** —
gestures and LLM edits write the same `.style`/md diff.

## Revised phasing (2026-12-26, after the "should we keep interactive?" question)

Interactive stays the goal, but it does NOT require a live DOM.
Gestures need click targets + source-writing, both already built:
`ink_figloc` returns every figure's exact rect, and `upsertRule`/
`reanchorFigure` turn input into native-file edits. So:

- **A′ (now): `.style` completeness** — gap/caption/float/page props +
  the L2b wrap solver (typst-only, design note in
  2026-12-25_layout-mode.md). Required regardless of interactivity:
  the PDF itself must implement every placement feature.
- **B′: overlay gestures on the PDF preview** — page image + HTML
  overlay handles at figloc rects; drag/resize commits on mouseup
  (rewrite at:/width:/anchor, recompile ~2–3 s). Always the real
  output, no second engine.
- **C′ (conditional): the HTML/DOM backend below** — built only if
  B′ shows commit-on-recompile latency is unbearable in practice.
  It was always a bet about measurement speed; B′ tests the bet
  before we pay a second layout engine + preview≠output divergence.

The original Phase A/B/C below stay as the C′-branch plan.

## Phase A — live layout backend (HTML)

Goal: the preview becomes live DOM with real text wrap; L2b dies.

1. `to=html` compile route: pandoc AST → HTML5 (the AST is already the
   IR mid-pipeline).
2. `parseStyle` gains a CSS emitter next to the typst emitter — same
   `.style` rules, same precedence.
3. Paged HTML: fixed page boxes + vendored Paged.js for pagination,
   page numbers, footnotes.
4. Figures → `shape-outside` floats. Sides (`at: left/right`) are
   native floats; corners with `wrap: true` get the in-page solver:
   binary-search the float's insertion offset with
   `getBoundingClientRect` (ms, not subprocess compiles).
5. Preview pane gets a "live" toggle (HTML) beside the PDF iframe;
   typst stays the default export path.
6. Test doc: il4. Done when fig:survival sits bottom-right with text
   beside it, live, and browser-print PDF is acceptable.

## Phase B — gestures that write source

The Place panel already proves the pattern (slot click → `upsertRule`).
Generalize: the preview becomes an editor surface whose every gesture
compiles to a native-file edit.

1. Click figure → select + handles (overlay, like the svg mode).
2. Drag figure → anchor move (md line) and/or `at:` rewrite.
3. Drag handle → `width:` (braces or `.style`).
4. Click paragraph → jump to source (anchors already map it).
5. Undo = source edits (History already lives on the text).
Done when a figure can be placed and resized entirely by mouse and
`git diff` shows only md/.style changes.

## Phase C — manuscript depth

Already shipped in the typst backend (verified 2026-12-26): footnotes
(pandoc → `#footnote`, page-foot placement), tables (`#table`),
cross-refs (`#fig:/#sec:/#tab:/#eq:` → `@x`), multi-panel images,
long-document pagination. Phase C is therefore mostly PORTS to the
live HTML backend, plus the genuinely new:

1. Port: footnotes (Paged.js), cross-refs, tables into the HTML
   backend — the live view must reach parity with the PDF view.
2. New: subfigure refs (fig:nsclc a/b/c) — none exist in any backend.
3. New: thesis-length live pagination — page virtualization /
   incremental re-solve; the one real cliff (Paged.js-class
   pagination is known-slow at 300 pages); test before falling in
   love. (The typst backend already handles long docs fine.)
4. New: named paragraph/character styles UI (InDesign's styles model,
   `.style`-native) — today's `.style` is element-level only.

## Will not chase

Prepress/print production · arbitrary-canvas DTP · binary formats ·
font engineering · everything-for-everyone. Beachhead: biomedical
manuscripts — the document world Adobe serves worst.

## Backend strategy (unchanged invariants)

Layers — the HTML backend is a SIBLING at L3, not a typst replacement:

```
L1  SOURCE (truth)   md + .style + .bib               ← never changes
L2  IR               pandoc AST + figure/anchor model
L3  BACKENDS         typst → PDF (default, stays)
   (swappable)       OOXML → Word (docx_wrap, shipped)
                     HTML → live DOM + JS paginator (new)
L4  SURFACES         source editor · preview · gestures
```

What changes is L4: the preview can show live DOM instead of a PDF
iframe — wrap-beside and gestures need ms-measurement, which only the
DOM gives (typst costs a subprocess compile per question). Typst keeps
every job it has: deterministic export, fit solver, bundle, footnotes,
corner bands. "The browser" ships nothing — it is the user's own
Chrome. Mental model: git and its GUIs — text is the truth, renderers
are disposable views; same source, three renderers.

typst stays the default backend; OOXML for Word; HTML for live layout.
All emit from the IR; md/.style/.bib remain the only source of truth;
every capability ships as native text first.
