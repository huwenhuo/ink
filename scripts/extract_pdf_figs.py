#!/usr/bin/env python3
"""Pull the full-page composite figures out of an NIHMS PDF.

Usage: extract_pdf_figs.py <pdf> <outdir> [page ...]
Pages default to the main-figure pages of nihms-1995438 (Fig 1-4).
Writes figN.png named by the legend page order.
"""
import sys
from pathlib import Path

import pymupdf

pdf = Path(sys.argv[1])
outdir = Path(sys.argv[2])
pages = [int(a) for a in sys.argv[3:]] or [30, 31, 32, 34]
outdir.mkdir(parents=True, exist_ok=True)

doc = pymupdf.open(pdf)
for n, pno in enumerate(pages, start=1):
    page = doc[pno - 1]
    imgs = page.get_images(full=True)
    if not imgs:
        print(f'page {pno}: no image, skipped')
        continue
    xref = max(imgs, key=lambda im: im[2] * im[3])[0]  # biggest image on the page
    pix = pymupdf.Pixmap(doc, xref)
    if pix.n - pix.alpha >= 4:  # CMYK -> RGB
        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
    out = outdir / f'fig{n}.png'
    pix.save(out)
    print(f'{out}  {pix.width}x{pix.height}  (page {pno})')
