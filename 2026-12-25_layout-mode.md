# 2026-12-25 — Ink architecture: content / style / layout, our own engine

Design decision from the session, agreed in conversation. This file pins
the vocabulary and the layer boundaries; the milestones below are the
roadmap the existing code should converge toward.

## The three native artifacts (the durable surface)

1. **`doc.md` — content.** Pandoc-flavored markdown: prose, `[@cite]`,
   `#fig:ref`, and figure/table insertions with per-object braces
   (`{width=50% placement=right}` → later `{pos=bl slot=top-left}`).
   Content authors and AI edit this. It carries *no* layout decisions
   beyond object identity and insertion point.
2. **`doc.style` — format.** The CSS-lite stylesheet
   (`plugins/ink-style.ts`). Typography (page/text/heading/caption/…),
   figure defaults, and — the growth edge — **layout declarations**:
   which object sits in which slot of which page. Format lives here,
   nowhere in the prose.
3. **`library.bib` — references.** (Already real; unchanged by this note.)

These three are the **native format** and the only writable surface.
They are plain text forever: diffable, scriptable, AI-controllable.
The app must never write back into typst/OOXML — those are outputs.

## Layout mode (the format model)

The manuscript model (figures float in the prose river) stays the
default — it is how drafts are written. **Layout mode** is the
magazine model layered on top: objects are placed first into declared
slots, and prose threads through the remaining space.

    // .style, future syntax sketch (not yet implemented)
    page.3 { slots: [
      { obj: fig:nsclc,    at: top-left,     width: 45% },
      { obj: fig:survival, at: bottom-right, width: 40% },
    ] }

Prose order ≠ layout order: moving a figure never means moving its
paragraph. Braces remain the per-object override; `.style` the
document default; the preset the house default. Same chain as today.

## Our own engine (the key inversion)

typst stops being the ceiling and becomes **one backend**. The engine
we own is the middle:

    md + .style + bib
        → pandoc AST + parsed style          (IR — our document model)
        → layout solver                      (ours: bands, threading, fit)
        → backends: typst → PDF | OOXML → docx | (HTML preview later)

What "ours" concretely means — we do NOT write a typesetting engine
from scratch:

- **IR & layout model**: ours (TS). Page = geometry; objects = reserved
  rectangles; text = flow to be threaded.
- **Solver**: ours, multi-pass — compile, measure with PyMuPDF, adjust,
  repeat. Three problems, one machinery: fit-to-N-pages (shipped),
  placement (parked `pos=`), **text threading** (the hard primitive:
  split prose across the bands around reserved rectangles).
- **PDF backend**: typst, driven as a code generator. Grids for
  band rows; `place()` for pinned objects; set/show from `.style`.
- **DOCX backend**: pandoc + our OOXML post-processor (`docx_wrap.py`
  shipped). Word anchors reserve space natively — layout mode maps to
  OOXML almost directly, which is why docx may honor layout *exactly*
  while the PDF path approximates it via the solver.

## Milestones

- **L0 (shipped)**: braces placement, `.style` typography, fit solver,
  docx figure anchors.
- **L1 (shipped 2026-12-25)**: per-object layout declarations —
  `figure#label { at: top-right; width: 35% }` in `.style`, keyed by
  the figure's `{#fig:x}` identifier. Precedence: braces > label rule >
  figure defaults. PDF: `at` degrades to its horizontal side (grid
  wrap) — vertical anchoring waits for L2. DOCX: honored exactly —
  corners become page-relative Word anchors (positionV
  relativeFrom="page", computed posOffset) with wrapSquare, i.e. Word
  reserves the space natively. Plumbing: parseStyle → objectLayouts →
  INK_FIG_LAYOUT env (`label=at=width;…`) → lua filter; docx_wrap.py
  reads the stylesheet itself via the md frontmatter. Also fixed:
  duplicate image paths no longer collide in docx descr matching.
- **L2 (shipped 2026-12-25)**: corner placement in the PDF, single
  pass — no solver was needed. `at: top-left` etc. →
  `#place(top + left, float: true)[#figure(…) <label>]`: typst's
  `float: true` RESERVES the figure's band in the flow, so prose stops
  above it and the figure defers to the next page when the band would
  collide (LaTeX-style). Verified: exact corners, zero text overlap,
  refs resolve, numbering in anchor order. Sides (`at: left/right`)
  stay the ink-wrap grid (text beside). Bare `top`/`bottom` center
  horizontally; `middle-*` degrades to its side. DOCX was already
  exact (page-relative Word anchors + wrapSquare). Also fixed:
  `size: letter` now maps to typst's `us-letter`.
  **Deferred (L2b, "true threading")**: text beside a corner figure —
  full-width lines can't coexist with a partial-width reservation, so
  this needs the band-grid + prose-split solver (split injection into
  the lua AST + multi-pass measure). The side placements already give
  text-beside at the flow position.
- **L3 (shipped 2026-12-25)**: visual editing via the **Place panel**
  (doc toolbar): one row per `{#fig:…}` figure, 3×3 slot grid + auto;
  a click runs `upsertRule` (pure, tested) on the stylesheet text and
  saves + recompiles — the app writes the native `.style`, never the
  output. Drag-on-preview deferred: the preview is a PDF iframe, which
  can't host reliable click overlays; a slot picker is the honest v1.
- **L4 (shipped 2026-12-25)**: reveal-in-stylesheet — Style button
  docks the doc's `.style` in a CodeMirror pane; the rule governing
  the source caret's line glows (figure#label + figure for a figure
  line, heading.level-N + heading, quote, text). Pane edits are
  plain CodeMirror; Ctrl+S writes the file (`.style` added to the
  file-API write allowlist) and recompiles the preview. parseStyle
  returns rule spans; unsaved-style counts toward the close/reload
  guards. Cursor→selector mapping + span matching unit-tested
  (`test/stylepane.test.ts`); pane UX is on the manual checklist (#21).

## L2b design note — the band-split solver (2026-12-26)

The user's spec, which is exactly right: *"define the space for
figures/tables, fill the rest with text flow."* That is what TeX (obstacle-
aware line breaking) and InDesign (interactive re-solve on drag) do
internally; no compile-from-text engine exposes it — typst's only
reservation shape is the full-width band, LaTeX's bottom float is also a
band (`wrapfig` is flow-positioned, never page-cornered), and the CSS
formatters (Prince/AH) have no shape wrap either. So L2b is a differentiator,
not a catch-up feature.

Why it's circular: lines-beside-the-figure depends on where the page ends;
where the page ends depends on how many lines went beside the figure.
typst offers no mid-layout hook, so the circle is broken from outside by
iterating — all inputs we already have (ink_figloc returns exact rects;
paragraph anchors give stable split candidates):

1. **Measure pass**: compile without the figure. Locate the anchor
   paragraph's page P and the free vertical space above P's bottom margin.
2. **Solve pass**: pick the split word in the anchor paragraph (estimate:
   figure height ÷ line height × narrow-column chars/line); emit
   `#grid(columns: (1fr, W))[left: text tail, right: #v(fill) + figure]`
   from the lua filter via a split-injection marker; compile.
3. **Verify pass**: ink_figloc the figure rect; if it crossed the page
   bottom or left a gap > one line, adjust the split (binary search over
   word positions in the paragraph, 2–4 iterations ≈ 1–2 s) and recompile.

Native-format expression (invariant 2): the solver's result must land back
in text — the split lives as the figure's anchor position (already native);
no new syntax needed unless we want `wrap: true` on the rule to opt in.
Failure modes to design for: split must fall on a word boundary;
hyphenation/justification change line counts between passes (constrain the
search to word offsets, never character); a figure taller than the free
space must defer to the next page (fall back to band semantics); any one-
word edit invalidates the split → solver reruns on compile, so keep passes
cheap and cache the split keyed on (paragraph text, figure height, page
geometry). Long-term this is the first brick of owning line breaking:
when Ink owns the line breaker, this loop disappears and the spec above
becomes the architecture directly.

> 2026-12-26 update: a cheaper route to the same spec is under
> consideration — the browser's native line breaker (`shape-outside`)
> as a second backend, see `2026-12-26_line-breaking.md`. If that
> lands, this solver loop stays typst-backend-only.

> 2026-12-26 SHIPPED (L2b, typst backend). `figure#label { at:
> bottom-left|right; wrap: true }` + a "wrap text" tick in the Place
> panel. Mechanics: `INK_FIG_WRAP=label=wordIndex=0` env → the lua
> filter splits the anchor paragraph at that word — part 1 flows full
> width, `#place(corner)` (no float) overlays the figure on the page
> where part 1 ends, and the tail flows in a `#block` (splittable, not
> `#box`) beside the figure. The compile solver (`plugins/ink-compile.ts`)
> finds the split: measurement pass → phase 1 binary-searches the first
> split where `ink_figloc.py`'s line-level overlap check clears the band
> → phase 2 maximizes the split while the tail still reaches the page
> bottom (gap ≤ 26 pt, accepted up to 60 pt when nothing better exists).
> ~7–9 probes ≈ 10 s cold; splits are DERIVED facts cached in
> `.ink-build/<stem>.wrapcache.json` keyed on sha256(md+style) — never
> written into the markdown (verified: warm compile 0.9 s). The filter
> emits `// ink-wrap-band <label>` when a wrap figure's anchor can't be
> split (absorbed by a side-wrap cell, anchored to a heading) so the
> solver skips the probe loop (il4: 23 s → 2.8 s).
>
> Known limits (measured, not hypothetical): (1) a side-wrap figure
> (`at: left|right`) absorbs every block up to the next figure/heading
> into its grid cell — a wrap figure anchored there can never thread
> (this is why fig:survival in il4 stays side-wrap: its anchor lives in
> fig:nsclc's cell). (2) Corner BANDS (`float: true`) only reserve space
> for content flowing AFTER the figure's flow position — when the flow
> position is already inside the band's page region, preceding text
> collides with the figure (seen moving a mid-page figure to
> `bottom-right`; typst does not defer for preceding collisions). A
> solver pass that verifies band figures and falls back is the fix.
> (3) The tail starts wherever part 1 ends, so a short anchor paragraph
> leaves an empty strip above the figure's top edge — gap-bound
> geometry, honest fallback is the band.

## Invariants (do not break)

1. Markdown + `.style` + `.bib` are the only source of truth; every
   output is disposable and regenerable.
2. Every engine capability must be expressible in the native text
   formats before it ships (no GUI-only settings — the AI-controllable
   mandate).
3. Backends are swappable; nothing above the IR may import typst
   syntax knowledge except the typst backend itself.
