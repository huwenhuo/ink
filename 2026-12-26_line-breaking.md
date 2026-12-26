# Own the line breaker? — the browser backend (2026-12-26)

Question: to get "text beside a corner figure" (L2b), should Ink write
its own line-breaking engine?

## The stack "our own line breaker" actually means

1. **Shaping** — GSUB/GPOS: ligatures, kerning, scripts, bidi. Nobody
   writes this; everyone binds HarfBuzz (typst: rustybuzz/swash).
2. **Metrics** — font table parsing (advances, kern pairs).
3. **Break opportunities** — UAX #14 (we get this free: `Intl.Segmenter`).
4. **Optimal breaking** — Knuth–Plass DP + badness. The *easy* part
   (~200 lines).
5. **Hyphenation** — Liang's algorithm + per-language pattern files.
6. **The page breaker** — without owning this, owning line breaking is
   pointless: the page-end ↔ lines-beside-figure circle returns
   immediately. Line breaking and page breaking are one problem.
7. **PDF output** — glyph positioning, font subsetting/embedding.

Items 1+2+6+7 are typst's entire existence; TeX's are 40 years. A
Latin-only, single-column, no-bidi manuscript engine is a well-specified
6-month project, not a weekend — and it still wouldn't beat the browser
on text quality, because the browser already has 1–5.

## The reframe

**The best line breaker in the world is already running in Ink's tab.**
Chromium's text stack: shaping, metrics, hyphenation, justification,
bidi — battle-tested, instant. And CSS has the exact primitive the user
asked for ("define the space for figures, fill the rest with text"):
`shape-outside` on a float — text flows around arbitrary shapes, natively,
in every browser we ship to.

What the browser lacks is only *page* discipline: pagination, footnotes,
page numbers, margin boxes. Paged.js (or Vivliostyle) polyfills most of
that in JS. And the solver economics flip completely: measuring "where
does this land" becomes `getBoundingClientRect()` in the page (ms)
instead of a typst subprocess compile (s). The L2b iteration converges in
a few DOM mutations — and **drag-on-preview** (deferred from L3 because
a PDF iframe can't host it) becomes natural: drag the figure, text
reflows live.

## Architecture: it is the promised second backend

The design doc already says backends are swappable and the IR is ours.
Today: IR → typst (PDF), IR → OOXML (docx_wrap). Add: **IR → paged
HTML**. The pandoc AST is already the IR in the pipeline — HTML is one
pandoc flag away; `parseStyle` already parses `.style` to structured
rules, so a CSS emitter is a second backend from the same AST. Native
formats unchanged (invariant 1); every capability still expressible in
`.style` (invariant 2: e.g. `at: bottom-right; wrap: true`).

PDF export, honestly (checked in-container): no chromium, `libnss3`
missing, no root → **server-side headless Chrome is out here**.
- v1: print from the user's browser (preview = print quality; Chrome's
  print honors shape-outside). Zero new server deps.
- v2: typst stays the "clean PDF" export for docs without corner wrap.
- later: headless Chrome on a host that can carry it, or our own engine.

## Honest costs

- Browser justification < TeX/typst (no microtypography/protrusion):
  fine for manuscripts, not for the Nature-preset beauty path.
- CSS paged-media gaps (keep-with-next, table splits, footnote
  placement) — Paged.js helps, still weaker than typst.
- Two layout engines = two bug surfaces; typst stays the default,
  HTML backend is opt-in for layout-heavy docs.
- Preview-vs-export version drift if export ever moves server-side.

## Recommendation

Do **not** write a line breaker now. Prototype the HTML backend on il4
(the hardest doc we have): md → pandoc AST → paged HTML with
shape-outside floats + JS pagination; target: fig:survival bottom-right
with text beside it, live in the pane. The obstacle/anchor model built
there is exactly the input spec a future native engine would consume —
the prototype is not throwaway, it is the engine's spec written in
runnable form. Order: HTML backend (weeks) → engine (maybe, someday,
with harfbuzzjs + Knuth–Plass + our own page breaker).
