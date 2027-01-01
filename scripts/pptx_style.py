#!/usr/bin/env python3
"""House-style the titles of a pandoc-generated .pptx (slides preset parity).

The PDF path styles titles in slides.typ (24 pt Yale blue, Yale 2024 bold,
title case); pandoc's pptx writer knows nothing about that, so post-process
the export: restyle every title placeholder and title-case its runs with the
same small-word rules. Mutates the file in place; safe to re-run (title case
is idempotent, styles are set not merged).

Usage: pptx_style.py <deck.pptx> [font] [no-titlecase]

`no-titlecase` keeps the author's capitalization (the deck's frontmatter
said `title-case: off`); the restyle still runs.
"""
import sys

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Pt

FONT = 'Yale 2024'
SIZE_PT = 24
FILL = RGBColor(0x00, 0x35, 0x6B)  # Yale blue
SMALL = {'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'of', 'to', 'in',
         'on', 'at', 'by', 'for', 'with', 'as', 'into', 'upon', 'from', 'vs'}
TRIM = ',;:.!?()“”"\'’‘'
DASHES = {'-', '–', '—'}


def cap_word(w):
    """Capitalize hyphen segments; a segment after an empty one (an --/---
    dash run inside the word) stays lowercase ('2a--c')."""
    segs, out, cap = w.split('-'), [], True
    for s in segs:
        out.append(s if (not s or not cap) else s[0].upper() + s[1:])
        cap = bool(s)
    return '-'.join(out)


def titlecase_run(text, cap_next):
    """Title-case one run's text; cap_next says whether the next word starts
    a capitalizable position (first word, after ':' or a standalone dash)."""
    out = []
    for w in text.split(' '):
        bare = w.strip(TRIM)
        if w and (cap_next or bare.lower() not in SMALL):
            w = cap_word(w)
        cap_next = bool(w) and (set(w) <= DASHES or w.endswith(':'))
        out.append(w)
    return ' '.join(out), cap_next


def main(path, font=FONT, titlecase_on=True):
    prs = Presentation(path)
    n = 0
    for slide in prs.slides:
        title = slide.shapes.title
        if title is None or not title.has_text_frame:
            continue
        cap_next = True
        for para in title.text_frame.paragraphs:
            for run in para.runs:
                if titlecase_on:
                    run.text, cap_next = titlecase_run(run.text, cap_next)
                f = run.font
                f.name, f.size, f.bold = font, Pt(SIZE_PT), True
                f.color.rgb = FILL
        n += 1
    prs.save(path)
    print(f'{path}: styled {n} titles')


if __name__ == '__main__':
    args = sys.argv[1:]
    fonts = [a for a in args[1:] if a != 'no-titlecase']
    main(args[0], fonts[0] if fonts else FONT, 'no-titlecase' not in args[1:])
