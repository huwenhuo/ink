// Ink slides preset: 16:9 deck, one slide per level-1 heading.
// Touchbase numbers (like nature.typ): 32x18 cm page, 20 pt body, 30 pt
// slide titles. Every level-1 heading starts a new slide (weak break =
// no blank first page); level-2+ stay on the current slide.

#set page(width: 32cm, height: 18cm, margin: (x: 1.6cm, y: 1.2cm))
#set text(font: "Yale 2024", size: 20pt)
#set par(leading: 0.7em, justify: false)
#set heading(numbering: none)

#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  align(top + left, text(30pt, weight: "bold", it.body))
  v(0.8em)
}
#show heading.where(level: 2): set text(size: 23pt, weight: "bold")
#show figure.caption: set text(size: 13pt)
#show figure: set align(center)
#set align(left)
