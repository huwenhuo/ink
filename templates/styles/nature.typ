// Ink "nature" style preset — selected by `style: nature` in the document
// frontmatter. Best-effort approximation of Nature's manuscript formatting
// (single column, ~10 pt, generous leading, ~2 cm margins, bold run-in
// headings, small caption text). Citations/numbering come from nature.csl
// via pandoc citeproc, not from typst. THE NUMBERS ARE A TOUCHBASE: check
// them against the journal's current instructions and edit this file freely.

#set page(margin: (x: 2cm, y: 2.5cm))
// NB: the OTF's internal family name is "Yale 2024" (with a space) — typst
// matches internal names, unlike the browser @font-face layer (filename-based).
#set text(font: "Yale 2024", size: 10pt, lang: "en")
#set par(leading: 0.45em, justify: false)

// Nature section headings: bold, same size as body, extra space above
#show heading: it => {
  set par(leading: 1em)
  set text(size: 10pt, weight: "bold")
  block(above: 1em, below: 0.3em, it)
}
#show heading.where(level: 1): it => {
  set text(size: 11pt, weight: "bold")
  block(above: 1.2em, below: 0.4em, it)
}

// figure captions: 8 pt, left-aligned (Nature legend style; typst's default
// centers them, which no journal does)
#show figure.caption: set text(size: 8pt)
#show figure.caption: set align(left)

// links: Nature uses plain text URLs in references
#show link: set text(fill: black)
