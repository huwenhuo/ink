// Ink slides preset: 16:9 deck, one slide per level-1 heading.
// 32x18 cm page, 20 pt body, 24 pt Yale-blue slide titles (house style:
// Yale 2024 bold, #00356B). Title style is a `set` rule so a .style
// stylesheet's `heading` block can override it. Every level-1 heading
// starts a new slide (weak break = no blank first page); level-2+ stay
// on the current slide.

#set page(width: 32cm, height: 18cm, margin: (x: 1.6cm, y: 1.2cm))
#set text(font: "Yale 2024", size: 20pt)
#set par(leading: 0.7em, justify: false)
#set heading(numbering: none)

// Title case for slide titles: capitalize each "real" word (hyphen segments
// too), keep small words lowercase unless first or right after ":" or a dash.
// Works per text node so markup inside a heading (italics) survives.
// Capitalize hyphenated segments ("mo-mac" -> "Mo-Mac"), but an empty
// segment means a --/--- dash run: keep what follows lowercase ("2a--c").
#let cap-word(w) = {
  let segs = w.split("-")
  let out = ()
  let capSeg = true
  for s in segs {
    out.push(if s.len() == 0 or not capSeg { s } else { upper(s.slice(0, 1)) + s.slice(1) })
    capSeg = s.len() > 0
  }
  out.join("-")
}
#let tc-str(s, capNext, cont, small) = {
  // returns (title-cased string, capNext, cont); cont = the next fragment
  // continues THIS word (typst splits text nodes at quotes and dashes)
  let rebuilt = ()
  for w in s.split(" ") {
    let bare = w.trim(",;:.!?()“”\"'’‘")
    let keep = w == "" or cont or (not capNext and small.contains(lower(bare)))
    rebuilt.push(if keep { w } else { cap-word(w) })
    if w != "" {
      cont = false
      capNext = w.ends-with(":")
    }
  }
  if s.len() > 0 and not s.ends-with(" ") { cont = true }
  (rebuilt.join(" "), capNext, cont)
}
#let titlecase(body) = {
  let small = ("a", "an", "the", "and", "or", "but", "nor", "of", "to", "in",
               "on", "at", "by", "for", "with", "as", "into", "upon", "from", "vs")
  let capNext = true
  let cont = false
  // typst 0.15 markup children: text nodes, `space` nodes, and dash/quote
  // nodes (elements with a .text field); a plain heading is a single text node
  let sp = [ ]
  let kids = if body.func() == text { (body,) } else { body.children }
  for c in kids {
    if c.func() == text and c.text != none {
      let r = tc-str(c.text, capNext, cont, small)
      capNext = r.at(1)
      cont = r.at(2)
      text(r.at(0))
    } else if c.func() == sp.func() {
      cont = false
      c
    } else if "text" in c.fields() {
      // em-dash restarts capitalization; en-dash and apostrophes join words
      let t = c.text
      if t == "—" {
        capNext = true
        cont = false
      } else if t == "–" or t == "’" or t == "‘" or t == "'" {
        cont = true
      } else {
        cont = false
      }
      c
    } else if "double" in c.fields() {
      // smart-quote node (splits "cancer's" mid-word)
      cont = true
      c
    } else {
      // markup (em/strong/…): a word of its own
      cont = false
      c
    }
  }
}
#show heading.where(level: 1): set text(size: 24pt, fill: rgb("#00356B"), weight: "bold")
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  align(top + left, titlecase(it.body))
  v(0.8em)
}
#show heading.where(level: 2): set text(size: 23pt, weight: "bold")
#show figure.caption: set text(size: 13pt)
#show figure: set align(center)
#set align(left)
