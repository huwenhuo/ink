# Ink content architecture: vocabulary, stylesheet, surface

Design note, 2026-12-28. The strategic case for keeping our own editing
surface, and the **content vocabulary** it (and any future surface) targets.
Related: `2026-12-23_design.md` (milestones), `2026-12-25_layout-mode.md`
(the IR + `.style` + solver architecture this builds on).

## The three layers (and why the split is the point)

Ink's bet is a **content / presentation split** that keeps the content so
simple an LLM edits it without touching formatting:

1. **Content** — semantic markdown. Says *what* things are, never *how* they
   look. This is the AI-editable layer; it must stay small and stable.
2. **`.style` dialect** — a ~15-selector CSS-lite file that owns *all*
   presentation and compiles to **two backends**: typst (print) and CSS
   (the live Edit view). One source, two renderers. This is the genuinely
   novel, publishable asset — not the editor.
3. **Surface** — a pluggable editing surface implementing one small
   contract (below). `HtmlEdit` is implementation #1; a ProseMirror/TipTap
   surface could be #2 without touching layers 1–2.

The big editors (TipTap/Milkdown/ProseMirror) are **surfaces** — layer 3.
They lean the *opposite* way from our split: ProseMirror bakes presentation
into the doc (bold is a mark, headings carry a `level` attr, images carry
width/align). Our `.style` layer is the LaTeX/CSS/typst stance the doc model
does **not** give you. So "adopt a big editor" only swaps layer 3; the
content vocabulary and the `.style` dialect stay ours either way. That is
why we can keep `HtmlEdit` and stay "extensible to the big projects" without
adopting one: keep the boundary clean and the surface swappable.

**The coupling to respect:** content vocabulary and `.style` selectors grow
*together*. Every semantic block in layer 1 needs a selector in layer 2 to
target it, or it renders as a plain paragraph. The two lists below are
deliberately paired.

---

## Data flow: two files in, two files out

The Edit surface is one editing UI over **two files**; the whole point of the
split is that each edit routes to the file it belongs in:

```
   content (.md)              presentation (.style)
        │                            │
        └──────── render ────────────┘   read both
                       │
               [ editable page ]         ← HtmlEdit (surface #1)
                       │
        ┌──────── serialize ────────┐    write back, routed by kind
        ▼                           ▼
   .md buffer                 .style buffer
   (typing, block edits)      (figure at/width/wrap, look — upsertRule)
```

- **Read:** render consumes both — text from the `.md`, every visual decision
  from the resolved `.style` (fonts, sizes, page geometry, figure
  `at`/`width`/`wrap`).
- **Write:** a text edit splices the **`.md`**; a presentation edit (drag a
  figure to a corner, pick a Place-panel slot, change a width) writes the
  **`.style`** through `upsertRule` — never into the markdown. The surface
  deciding which file a change belongs to *is* the split.
- **Save:** the two files keep **separate dirty state** (`.md` and `.style`
  each show ● unsaved) and save independently.

**Never clobber unsaved work.** If the markdown buffer has unsaved edits, any
action that would replace or discard them — opening another document,
reloading from disk, applying a fit/anchor rewrite — must **prompt first**
(save / discard / cancel). This is a rule of the surface contract, enforced at
every entry point, not a courtesy in one call site.

---

## The content vocabulary

Status tags: **[have]** shipped & round-trips · **[pandoc]** pandoc-native,
flows through the AST — verify the typst writer honors it before blessing ·
**[add]** proposed, needs a `.style` selector to become first-class.

### A. Document structure — frontmatter (YAML)

- **[have]** `title`, `subtitle`, `author`, `date`
- **[have]** `style:` preset (`nature` | `slides` | …), `stylesheet:` (the
  `.style` file), `bibliography:` (`.bib`), `csl:`
- **[have]** `pages-max:` (submission page budget — Ink-specific)
- **[add]** `abstract:` (or a `::: abstract` block)
- **[add]** `keywords:`, `categories:`
- **[add]** `number-sections:`, `toc:`
- **[add]** `lang:` (CJK/hyphenation; the user writes EN/中文)
- **[add]** `affiliations` / `orcid` / `corresponding` on authors (paper)

### B. Sectioning

- **[have]** headings `#`–`######` → levels 1–6; `.style` targets
  `heading` + `heading.level-N`
- **[have]** cross-ref ids on headings `{#sec:x}`; refs `@sec:x`
- **[pandoc]** unnumbered headings `{.unnumbered}`
- **[add]** appendix marker (`# Appendix {#appendix}` / pandoc `appendix`)
- **[add]** part/chapter for long docs (thesis, protocol)

### C. Inline semantics (spans) — the words inside a paragraph

- **[have]** emphasis `**strong**` / `*em*` — *semantic*, `.style` decides
  the look (`strong`/`em` selectors)
- **[have]** code `` `x` ``; links `[t](url)`
- **[have]** math inline `$x$`; display `$$x$$`; numbered `$$…$$ {#eq:x}`
- **[have]** citations `[@key]`, narrative `@key`, suppress-author `[-@key]`,
  locator `[@key, p3]`, multi `[@a; @b]`
- **[have]** cross-refs `@fig:x @sec:x @tab:x @eq:x`
- **[have]** attribute chips `{#label}` / `{.class}` (kept verbatim)
- **[pandoc]** footnotes `[^n]`
- **[pandoc]** sub/super `~x~` `^x^`; strike `~~x~~`
- **[add]** inline class spans `[x]{.name}` as the general inline hook —
  `.underline`, `.smallcaps`, `.sc`, `.nohyphen`, `.chem`, `.unit`, `.abbr`
- **[add]** DOI / external-ref sugar `[10.1234/x](doi:)`

### D. Blocks — the paragraph-level structures

- **[have]** paragraph; bullet / ordered / nested lists
- **[have]** figure: `![caption](src){#fig:x}` — alt is the caption, id is
  the semantic hook (see the presentation-leak note below)
- **[have]** code block (fenced, language)
- **[pandoc]** blockquote → `.style` `quote`
- **[pandoc]** tables (pipe + grid) with a caption line and `{#tab:x}` label
  → `.style` `table`
- **[pandoc]** definition/description lists (`Term` / `:   def`)
- **[pandoc]** task lists `- [ ]`
- **[add]** the theorem family via fenced divs:
  `::: {#thm:x .theorem}` … `:::` — `theorem lemma definition proof example
  remark corollary proposition conjecture note warning` → `.style`
  `.theorem` etc.; refs `@thm:x`
- **[add]** callouts / asides / margin notes: `::: {.callout-note}`,
  `::: {aside}` → `.style` `.callout-note`, `aside`
- **[add]** algorithm / pseudocode block `::: {#alg:x .algorithm}`
- **[add]** subfigures / figure panels (a figure div holding N images, each
  with its own caption + id)

### E. The general mechanism — semantic divs & spans

This is what makes the vocabulary **open without forking the parser**:

- Block: `::: {#id .class} … …… … :::` (pandoc fenced div)
- Inline: `[text]{.class}` (pandoc bracketed span)

A new semantic block = a new `.class` + a new `.style` rule. No new syntax,
no new markdown, nothing the AI has to learn beyond "wrap it and name it."
**Rule: a class is only "blessed" once `.style` has a rule for it** — an
unstyled div renders as a plain paragraph, so the stylesheet is the registry
of what the vocabulary actually means.

### F. Escape hatches (use rarely, never as the norm)

- **[have]** raw blocks (typst/html) — breaks the simple-content ideal; last
  resort
- **[have]** custom classes with no `.style` rule (renders as default)
- inline raw spans

---

## The presentation-leak to fix

`![cap](src){width=40% placement=right}` puts **presentation in the content**
— width and placement are *how it looks*, which is `.style`'s job. The clean
form keeps only the semantic id in the content:

```
![Stability over 28 days.](figs/stability.svg){#fig:stability}
```

and the look lives in `.style` (already supported today):

```
figure#fig:stability { at: right; width: 42%; wrap: true }
```

Keep inline `width=`/`placement=` only as a **documented one-off override**
(its convenience is real), never as where layout normally lives. The same
principle argues against ever letting color, point sizes, or alignment into
the markdown.

---

## The `.style` selector set (layer 2 — must track the vocabulary)

- **[have]** `page { margin, size }`, `text { size, font, color, bold, style }`
- **[have]** `heading`, `heading.level-1..3`, `caption`, `quote`, `strong`, `em`
- **[have]** `figure { width, placement }`, `figure#label { at, width, wrap }`
- **[add]** `table`, `code`, `link`, `cite`, `math`, `footnote`, `list`
- **[add]** class selectors that mirror div vocabulary: `.theorem`,
  `.definition`, `.proof`, `.callout-*`, `aside`, `.abstract`
- **[add]** `caption` split into `figure.caption` vs `table.caption` if the
  two need different looks

---

## The surface contract (layer 3 — the swappable part)

Shipped as `src/surface/types.ts`, so another surface can drop in. A surface
owns **no** document state — the host owns both buffers; the surface renders
what it's handed and reports edits as md splices. The block scanner stays on
the host side (block ranges are markdown knowledge), so a surface needs no
parser of its own.

```ts
interface Surface {
  element: HTMLElement;
  /** render content + its blocks + the resolved style into an editable subtree */
  render(md: string, blocks: readonly SurfaceBlock[], opts?: RenderOpts): void;
  /** map an md offset → the visible block (editor↔surface sync) */
  blockIndexAt(mdOffset: number): number;
  scrollToBlock(i: number): void;
}

interface SurfaceDeps {
  spliceMd(start: number, end: number, newMd: string): void;      // content edit → .md
  imgSrc(rel: string): string;   // md-relative path → URL
  style(): HtmlStyle;            // resolved .style (re-read per render)
}
```

Two more write paths are **reserved, not yet declared** — adding them before
something calls them would be dead API:

- `setStyleRule(sel, prop, value)` — the *presentation* write path (figure
  `at`/`width`/`wrap` → `.style` via `upsertRule`). It lands with in-place
  figure dragging; today presentation edits reach `.style` through the Place
  panel and the Style pane, which are host UI, not surface UI.
- `canDiscard()` — the host gate for "this action would drop unsaved `.md`".
  The surface never triggers a discard today (the host owns open/reload), and
  the host already refuses rather than prompting — see constitution #8.

The surface holds no document state and touches no file directly — every read
comes from `render`'s two inputs and every write goes out through `spliceMd` /
`setStyleRule`, so the host stays the single owner of both buffers and their
dirty flags.

The invariant that keeps the AI-friendly property: **`serialize(render(x)) ===
x`** for the vocabulary above — editing one paragraph never reformats another
in the git diff. Every surface must hold that line; it is tested
(`test/htmledit.test.ts`) and it is the contract a TipTap surface would have
to satisfy too (via `tiptap-markdown` + custom nodes for figure/cite/math/
theorem attrs).

## Design constitution (the rules the vocabulary obeys)

1. Content names **what**, never **how** — no color, size, or alignment in md.
2. Every referenceable thing has a stable id namespace: `fig sec tab eq thm
   alg def` — that set is closed and small.
3. Prefer pandoc-native syntax; new constructs ride **fenced divs / spans**,
   never a markdown fork.
4. A class means nothing until `.style` styles it — the stylesheet is the
   vocabulary's registry.
5. Everything round-trips losslessly (AI-diffable is non-negotiable).
6. Presentation attrs in content are a documented exception, not the pattern.
7. Content edits write `.md`; presentation edits write `.style` — the surface
   routes each change to its file and never mixes them.
8. Never silently discard unsaved `.md` — prompt before any replace/discard.

## Extraction boundary (separate-repo-ready)

**The folder *is* the package: `src/surface/`.** `cp -r src/surface
<new-repo>/src` is the whole extraction — nothing in it imports Ink, another
library, or npm.

- `types.ts` — the `Surface` / `SurfaceDeps` contract, `HtmlStyle`, `RenderOpts`
- `inline.ts` — `renderInline` / `serializeInline` (the round-trip pair)
- `css.ts` — `buildCss` (`.style` → CSS) + `CHROME_CSS` (the surface's own look)
- `HtmlEdit.ts` — surface #1
- `index.ts` — the public face the host imports

Three things used to tie it to Ink; all three are gone:

1. `import { listAnchors }` — the host now computes the blocks and hands them
   to `render(md, blocks, opts)`. No copy of the parser, no shared file.
2. `import type { StyleResult, TextStyleProps }` from `ink-style` — `HtmlStyle`
   is declared locally; the host's `style: () => parseStyle(…)` assignment is
   the drift guard (rename a mirrored field upstream and tsc fails there),
   pinned again in `test/htmledit.test.ts`.
3. Its CSS lived in the host's `styles/app.css` — the `.he-*` rules moved into
   `CHROME_CSS`. The host keeps one line, `.doc-edit { … }`, which says where
   the surface sits in its pane. That class name is part of the package's
   output contract (`buildCss` scopes document-type rules under it), so it is
   exported as `ROOT_CLASS` rather than repeated as a string.

**Rule going forward:** the surface imports no Ink internals (no `DocModule`,
`App`, or non-pure plugins). Anything it needs arrives through `SurfaceDeps`.
Enforced, not remembered: `test/surface-boundary.test.ts` reads every file in
the folder and fails on any import that leaves it — including a type-only one.

The **more valuable** second package is the `.style` dialect itself —
`ink-style.ts` (→ typst) plus `buildCss` (→ CSS): one tiny language, two
backends. That is the thing worth its own repo and README; the editor is its
demo.

## Next

- Decide the **blessed** subset of D (which theorem/callout/table blocks to
  promote first) — each needs a `.style` rule + a round-trip test.
- Verify pandoc→typst writer coverage for the `[pandoc]` items (footnotes,
  definition lists, table captions/labels) before promising them.
- When a TipTap spike is worth it, implement `Surface` against it and run the
  same round-trip tests — that's the real compatibility question, not
  "can TipTap edit markdown."
