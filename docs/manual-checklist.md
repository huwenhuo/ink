# Doc-mode manual checklist (D1–D4)

Server: `./start.sh` on the node, then open the printed OOD URL.
Everything below runs in the browser; compile happens server-side.

1. **Open a doc** — Open path… → `…/repos/ink/inkwell/doc/report.md` (or URL
   `?open=`). Expect: split view, PDF preview on the right within ~2 s,
   status bar `report.md · 1 / 3 pages`.
2. **Type** — add a word in the textarea. Status shows `· unsaved`; ~0.5 s
   after you stop, the PDF refreshes. Ctrl+S saves to disk (status
   `Saved → …`); editing the file in a shell reloads it (watcher).
3. **New doc** — ¶ button → name → creates `inkwell/doc/<name>.md` from the
   Nature template and opens it.
4. **Figure wrap** — the `![…](../figure/002_spider.svg){width=42%
   placement=left}` line puts the figure left with prose flowing beside
   it; when the text gets longer than the figure it resumes full width
   below (real wrap, vendored wrap-it). `placement=right` mirrors it.
   Drop `placement` → full-width figure. Needs a paragraph after the
   figure to wrap.
5. **Cite** — Cite button → search `Pardoll` or `2013` → click → inserts
   `[@Pardoll_2012]` at the caret; preview shows superscript numbers and a
   numbered References list. Type `[@nosuchkey]` → status bar warns
   `⚠ not in library: nosuchkey`.
5b. **@ completion** — in the editor type `[@par` → popup lists library keys
   containing "par" (author+year beside each, title on hover); Tab accepts
   and closes the bracket; keep typing to filter. Needs the bibliography
   loaded (status bar shows no "bibliography … not loaded" warning).
6. **Export** — Export PDF → `inkwell/doc/pdf_files/report.pdf`;
   Export DOCX → `pdf_files/report.docx` (open in Word/LibreOffice:
   citations resolved, bibliography present, SVG embedded).
7. **Fit** — paste ~40 filler paragraphs into report.md, set
   `pages-max: 1`, click Fit → 1 → after ~10–30 s a proposal panel shows
   knob changes (figures/margins/font) with Apply/Dismiss. Apply edits the
   source (unsaved — review, Ctrl+S). If knobs can't reach the target it
   says how many words to trim instead of lying.
8. **Bundle** — Bundle button → `inkwell/doc/report-bundle.tar.gz`;
   `tar -tzf` shows doc/, figure/, refs/, ink/ (csl+lua+style+fonts),
   Makefile. On any box with pandoc+typst:
   `make pdf PANDOC=… TYPST=…` rebuilds the PDF.
9. **Slides** — open `inkwell/doc/slides.md` (`style: slides`): preview is a
   16:9 deck, one slide per `#` heading. `Export PPTX` →
   `pdf_files/slides.pptx` (opens in PowerPoint 2016+; SVG figure embeds
   natively).
10. **Commands** (bottom bar): `export pdf` · `export docx` ·
    `export pptx` · `fit 2` · `bundle` · `cite pardoll` ·
    `new doc mynote` · `refs` · `import doi <doi>` · `help`.
11. **Reference manager** — 📚 button: loads `inkwell/refs/library.bib`.
    Search `Pardoll`; click an entry → edit a field → Apply → Save →
    check the file in a shell (only that entry changed). Click a tag chip
    to filter; add tags via the `keywords` field.
12. **Import** — Import DOI → `10.1016/j.cell.2011.12.015` → entry
    appears (or "already in the library"). PubMed → `IL-4 tumor mouse` →
    click rows to import (uses DOI record when available).
13. **Used-refs sidebar** — open report.md → Refs button: lists the 3
    used keys (click jumps to the citation); `[@nope]` shows red;
    "not cited" list inserts at caret on click.
14. **Cross-references** — add `{#fig:spider}` to a figure's braces and
    `{#sec:methods}` to a heading, then write `see #fig:spider and
    #sec:methods` in prose → renders "see Figure 1 and Section 1.1"
    (the ref includes the word; section refs switch headings to
    numbered). `#tab:x` / `#eq:x` work the same.
15. **Trigger popups everywhere** — in the editor: `[@` cites, `#` lists
    the labels defined in the doc (`#fig:` narrows to figures; headings
    at line start are untouched), `!` reminds of `!INCLUDE[…]` and
    `!INCLUDE[` lists the folder's .md files, `![` offers figure
    skeletons. Tab accepts, Esc dismisses — nothing to memorize.
16. **Includes** — put `!INCLUDE[intro.md]` on its own line (file next to
    the doc) → its text appears in the preview at that spot; the source
    file on disk is untouched. A missing target shows a red
    `INCLUDE failed` line instead of breaking the build.
17. **Word count + Check** — status bar shows `· N words` live. Check
    button opens the submission panel: title/author/abstract/keywords,
    citations resolve, figure files exist, word/page budgets (frontmatter
    `words-max:` / `pages-max:`). ✓/⚠/✗ rows; ✗ = fix before submitting.
18. **TIFF export** — open a figure .svg (Open path…) → TIFF button →
    `<name>_300dpi.tif` (LZW, 300-dpi metadata) next to the file.
    Curl variants: `POST /ink-api/figure?path=…&dpi=600&fmt=png`.
19. **$$ assistant** — type `$$` at the end of a paragraph → popup
    offers `ai: continue / rewrite / shorten` (ycrc-local, on-cluster).
    Tab accepts; the reply lands in the editor a few seconds later
    (continue appends after the paragraph, rewrite/shorten replace it).
    Doc goes dirty — Ctrl+Z rejects, Ctrl+S keeps. Needs `module load
    ycrc-llm` (start.sh does it); status bar says `assistant off` if the
    module is missing. `$$` mid-math: keep typing, the popup dismisses
    itself.
20. **Document stylesheet** — a doc with `stylesheet: x.style` in
    frontmatter (see inkwell/il4/body/il4.style): edit x.style
    (`caption { size: 7pt }`) → preview updates on next compile.
    `figure { width: 40%; placement: left }` floats brace-less figures;
    inline `{width=…}` braces still win; `placement: none` disables the
    default. A typo'd selector (`figre { … }`) shows a red compile error
    with the line number instead of compiling.
21. **Style pane (reveal-in-stylesheet)** — open a doc with
    `stylesheet:` frontmatter → **Style** button → the .style file opens
    docked right. Move the source caret: prose → `text` rule glows, a
    `##` line → `heading.level-2` (falls back to `heading`), a figure
    line → its `figure#fig:x` rule AND the bare `figure` rule. Edit a
    size in the pane → ● unsaved → Ctrl+S writes the file and the PDF
    preview re-renders. Docs without a stylesheet: Style says so.
22. **Corner placement (L2)** — in the .style (or via #23): a figure
    rule `figure#fig:x { at: bottom-left; width: 40% }` → in the PDF
    preview the figure sits at the page's bottom-left with text
    stopping above it (never overlapping); if the band can't clear on
    its anchor page it moves to the next page's corner. `at: top-right`
    pins top-right, text flows below. Export DOCX → Word shows the same
    corners with text wrapping (Word anchors). `at: left` still wraps
    text beside the figure.
23. **Place panel (L3)** — doc with `stylesheet:` + figures having
    `{#fig:…}` ids → **Place** button → one row per figure, current
    slot highlighted. Click ↘ → the stylesheet gains/updates
    `figure#fig:x { at: bottom-right }`, the file saves, the preview
    re-renders with the figure bottom-right. `auto` removes the rule.
    Open the .style in a shell: only that one line changed. Figures
    without ids: the panel says so.
24. **Figure page badges** — open a doc with labeled figures + a
    stylesheet → Render → **Place**: each row shows `p2`-style badge =
    the page that figure landed on in the last render (`?` before the
    first render). Move the figure's line in the source, Render again
    → badge follows.
25. **Paragraph anchor** — Place panel → each figure row has a dropdown
    of paragraphs/headings; the current anchor is selected. Pick a
    later paragraph → the `![…]{#fig:x}` line MOVES in the source after
    that paragraph, the doc saves, the preview re-renders and the page
    badge follows. Undo with Ctrl+Z in the source (it's a plain text
    move).
26. **Page editing P1 (interactive preview)** — doc mode → Render: the
    preview shows page IMAGES (not the PDF viewer); a `PDF` button sits
    top-right. Hover a paragraph → soft blue highlight; click → the
    editor selects that paragraph's markdown and scrolls to it. Click
    a heading → selects the heading line. Click a figure → selects its
    `![…](…){#fig:x}` line. Type an edit (dirty mark appears) → click
    a paragraph → status says "buffer changed … Render", no jump.
    Click **Render** → jump works again. Toggle `PDF` → native viewer;
    `Page` → back to images; the choice is remembered across docs.
    A doc without `pageImgs` (server too old / probe failed) shows the
    PDF viewer with no toggle.
27. **Scrollable canvas + pan gestures** — open a big SVG. At Fit
    there are no scrollbars. Zoom in past the panel (`+` or wheel):
    scrollbars appear and the status line says "Bigger than the panel
    — Alt/Cmd-drag (or Space-drag) to pan" once. Drag with **Alt**
    (Option) or **Cmd** held — from empty canvas *and* from on top of
    an element — the figure follows the pointer and the thumb tracks
    it; Space-drag and middle-drag still work. Hold any of the three
    and the cursor becomes a grab hand, and grabbing while dragging.
    Alt+**click** (no drag) still walks up to the parent group, and a
    plain drag on an element still moves it. Zoom-at-cursor keeps the
    point under the pointer fixed at a scrolled edge; `0`/Fit
    re-centers; selection outlines, handles, the marquee and
    double-click text editing land on the pixels they point at; the
    inline text editor scrolls with the figure; switching to doc/refs
    mode and back leaves no scrollbar under the editor.
28. **Session restore (the whole strip)** — open a figure, then two or
    three markdown docs (tabs), optionally 📚 for the library. Reload
    the page: every doc tab comes back, the figure is still open behind
    the strip, and the file that was on screen is the one showing. The
    others must not each trigger a render — only the visible doc
    compiles. Close (Ctrl+W / the ✕) then reload → the start screen,
    nothing comes back. Also: press 📚 and reload — the library comes
    back *and* the docs are still there (the old build lost them).
    The scrollbars should now be visible all the time (dark track,
    light thumb), not just while hovering the edge.
29. **.style / .bib as text files** — with a figure and a doc open, open
    `x.style` from the 📁 panel: the strip keeps the figure tab, the doc
    tabs **and** gains an `x.style` tab; the tool row shows 📁 Save ✕ ¶
    📚. Edit it → a ● appears on its tab; Ctrl+S writes the .style (not
    the figure — check the status line path). Click the figure tab → the
    figure, its edits intact; click `x.style` → back to the sheet. ✕ on
    the text tab → the file closes, figure and docs stay. Pick a `.bib`
    from the browser while the sheet is up → refs opens *over* it, not
    underneath.
30. **Gel quantifier (G2)** — pick a `.png`/`.jpg`/`.webp` blot from the 📁
    panel: the gel view opens (shared toolbar steps out, the view brings its
    own). First open with no regions file: auto-detects 4 lanes — set the
    lane count + labels and press **Detect** to redo it. Drag the blue lane
    lines (x), the red band boxes (move + top/bottom resize; the resize grips
    light up on hover), the hatched exclude zones (y). The numbers panel is an
    editor: lane names and y₀–y₁ windows are input cells, ✕ deletes a band,
    double-click a lane on the image adds one; volume/frac stay read-only.
    **Edits autosave**: ~1 s after you stop, `<stem>.regions.json` is written
    and the volumes refresh (**Save & rerun** stays as the manual button).
    Edit the json in a shell while the view is open → the overlay and table
    reload themselves. Ctrl+wheel zooms at the cursor, ＋−⤢
    zoom/fit, ▤ hides the numbers panel, its splitter resizes it. Reload the
    page → the image comes back (session) with the saved regions rerun.
    Reopen the image → the same numbers come back (it reruns the file, it
    does not re-detect). In a shell, `python scripts/quantify.py x.png
    --regions x.regions.json --json` reproduces the same rows.
31. **CSV → plot → figure, three stations (M7)** — pick a `.csv`/`.tsv`
    from the 📁 panel (try `inkwell/gel/gelB.bands.csv`): the **grid editor**
    (data only): cells edit in place (Tab/Enter commits, autosaves ~1 s),
    header inputs rename columns, ＋row ＋col add, click a row number (turns
    blue) then −row, click a header then −col. Edit the csv in a shell
    (`echo 'lane5,1,100,10,500,20,0.2' >> gelB.bands.csv`) → the grid
    reloads itself. Press **📈 Plot**: the **plot interface** opens (no data
    editing there) — its strip names the **csv** (click it to jump back to
    the grid; the `.plot.json` it edits is in the tooltip), and the top tab
    strip keeps a **station tab** (e.g. `gelB.bands.csv`) beside the open
    docs even after you move to the figure or a doc — click it to walk
    back, ✕ to close. — chart type **bar / scatter / line** + x / y / group /
    error selects, a **size** select (panel / column / 1.5col / full —
    fonts stay 7 pt, strokes scale with the canvas; `custom` if the json
    disagrees), **Render**, **✎**. First open with no `<stem>.plot.json`:
    a guess is drawn; the first control change saves the spec beside the
    csv and redraws. **⤺ data** goes back to the grid. Opening a
    `.plot.json` from the 📁 panel lands here too. Edit the csv or the
    plot.json in vim → the figure follows within ~2 s. **✎** opens
    The left **▤ panel** holds x/y ticks (values, labels, max count,
    angle, tick pt, y min/max) plus type-aware extras (bar: group/bar
    gaps; scatter: point size) and the live **plot.json** code box
    (Apply/↺). **✎** opens `<stem>.plot.svg` in the **figure editor** —
    matplotlib wrote real `<text>` labels, so double-click edits the
    title, selection/resize/ style work, Save writes the svg back,
    publish exports it. Reload the page → whichever station was open
    comes back. In a shell, `python scripts/plot.py gelB.bands.csv
    --json` reproduces the same png/pdf/svg beside the csv; the svg
    carries its spec + csv path in `<metadata>`, so `plot.py --from-svg
    fig.plot.svg` replots from the figure alone.
32. **Render conflicts (M7)** — a hand-edited plot.svg is never clobbered:
    the svg keeps a `_rendered` stamp in its metadata, and if its mtime is
    later, Render redraws png/pdf only and the status says "hand-edited
    plot.svg kept (delete it to re-render)". Two tabs or an autosave storm
    never run two plot.py processes on one csv — the server queues renders
    per csv. The grid needs no lock: a raced outside edit reloads the grid
    and the plot interface re-renders from disk (watchers self-heal).
33. **Slides house style is yours to change** — new deck (¶ → slides):
    the created `x.style` lists the slide knobs as commented rules
    (`heading.level-1 { size: 28pt; color: #0F62FE; font: "Yale 2024" }`,
    `text`, `caption`). Uncomment one → the preview title changes size and
    color; the md frontmatter also takes `title-case: off` to keep your own
    capitalization in slide titles (the PPTX export keeps it too — export
    and check the title in PowerPoint). Delete the rules → back to the
    Yale house style.
34. **vim ex line** — in any editor pane (doc source, .style, text tab),
    NORMAL-mode `:`: `:w` saves (status shows the write), `:q` closes the
    tab (asks first when dirty), `:wq` saves-then-closes. `:open <path>`
    opens a file: absolute, `~/…`, or relative — relative tries the open
    file's folder first, then the inkwell folder, so `:o il4/x.md` works
    from anywhere. Tab completes the arg (dirs descend, files land);
    Tab on a bare `:o` lists the base folder.
35. **Page gestures (P2a)** — both preview views, same bar (＋ ↑ ↓ ⌫):
    - **Edit view**: click into any paragraph box → the bar floats at its
      top-right. This is the "each paragraph is a text box" view.
    - **Page view**: click any paragraph → it rings, the bar appears.
    `⌫` deletes the block, `↑` `↓` swap it with the neighbor, `＋` opens a
    new empty paragraph after it (caret goes to the source — type there;
    the box appears after the next Render). Delete and move save the md
    and re-render by themselves — the page comes back showing the edit;
    Ctrl+Z in the source undoes either. Works on figure blocks too (they
    move as their `![](…)` line). The Page view refuses gestures while the
    buffer is dirty — Render first (the Edit view never needs this: its
    boxes are rendered from the live buffer). Swaps refuse when the
    neighbor isn't a clean block (frontmatter stays on top).
36. **Type on the page (P2b)** — Page view, **double-click** a paragraph:
    a paper-white textarea opens over it holding that block's **markdown**
    (refs, bold markers, everything — it edits the source, not the
    rendering). Edit, then **blur or Ctrl+Enter commits**: one undoable
    splice into the source, save, re-render — the page comes back with the
    reflowed text. **Escape abandons** without writing. Clearing all text
    and committing deletes the paragraph. Figures don't open the editor
    (click still opens the file). If you typed in the source while the
    textarea was open, the commit refuses — nothing is written blindly.
37. **Drag a figure (P3)** — Page view, **drag** a figure (cursor turns to
    a grab hand over it): it fades, and an accent line snaps to the block
    edge nearest your pointer. Release → the figure's `![](…)` line moves
    to that spot in the md (one undoable splice), saves, re-renders.
    Honest semantics: the drag moves the figure's **anchor** — where its
    markdown sits — and the float solver then decides where it lands on
    the page (a `placement: right` figure may still float up or down; the
    re-render confirms, it doesn't promise your drop pixel). Corner/slot
    placement stays in the Place panel (it writes the `.style` `at:`
    rule). Dropping back beside its own spot does nothing. Click (no
    drag) still opens the file; a drag never opens it.
