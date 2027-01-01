"""Locate figures in a compiled PDF: which PAGE each landed on, and
where on that page.

The lua filter (ink-figures.lua) writes a manifest of every image figure in
document order — typst numbers them in that same anchor order — so entry N
is "Figure N". Here we find the caption block starting with "Figure N:"
that sits directly under an image (a body-text reference like "see Figure 1"
has no colon and no adjacent image, so it cannot match) and report the
image's page + rect. Unlabeled entries (no caption exists) pair with the
images the labeled pass left over, in reading order, only if the counts
agree exactly.

Usage: python -I ink_figloc.py <pdf> <manifest.json> [wrap=<label>]
Prints JSON: [{"label","page","x","y","w","h"}] (page is 1-based).

Usage: python -I ink_figloc.py <pdf> --lines
Prints JSON: [{"page","x","y","w","h","t"}] — every rendered TEXT LINE with
its rect in pt (page 1-based). The P1 page-edit matcher (plugins/ink-paras.ts)
matches these back against markdown blocks to map paragraphs to page rects.
Lines, not blocks: PyMuPDF merges a heading with the paragraph under it.

With wrap=<label>, also print (instead of the list) one object adding the
L2b solver's verification signals for that figure:
  overlap — any text block (other than the figure's own caption) inside
            the figure's box: the narrow tail ended too high and later
            full-width text flowed into the figure
  gap     — pt between the figure's bottom and the bottom of the lowest
            text block in the narrow column beside it (positive = empty
            band beside the figure; ~0 = the tail filled the band)
"""

import json
import sys

import pymupdf


def dump_lines(doc: pymupdf.Document) -> None:
    out = []
    for i, pg in enumerate(doc):
        for blk in pg.get_text("dict")["blocks"]:
            if blk.get("type") != 0:
                continue
            for ln in blk.get("lines", []):
                text = "".join(s["text"] for s in ln["spans"])
                if not text.strip():
                    continue
                x0, y0, x1, y1 = ln["bbox"]
                out.append({
                    "page": i + 1,
                    "x": round(x0, 1),
                    "y": round(y0, 1),
                    "w": round(x1 - x0, 1),
                    "h": round(y1 - y0, 1),
                    "t": text,
                })
    print(json.dumps(out))


def main() -> None:
    doc = pymupdf.open(sys.argv[1])
    if len(sys.argv) > 2 and sys.argv[2] == "--lines":
        dump_lines(doc)
        return
    entries = json.load(open(sys.argv[2]))
    want_wrap = None
    for a in sys.argv[3:]:
        if a.startswith("wrap="):
            want_wrap = a[5:]
    out = []
    used = []  # (page index, bbox tuple) claimed by a labeled match
    unlabeled = []
    for e in entries:
        if not e.get("label"):
            unlabeled.append(e)
            continue
        want = f"Figure {e['n']}:"
        cap = " ".join((e.get("caption") or "").split())[:24]
        for i, pg in enumerate(doc):
            imgs = [pymupdf.Rect(im["bbox"]) for im in pg.get_image_info()]
            hit = None
            cap_rect = None
            for b in pg.get_text("blocks"):
                t = " ".join(b[4].split())
                if not t.startswith(want) or (cap and cap not in t):
                    continue
                br = pymupdf.Rect(b[:4])
                best, bestd = None, 1e9
                for r in imgs:
                    d = abs(br.y0 - r.y1)
                    if d < bestd:
                        best, bestd = r, d
                if best is not None and bestd < 60:
                    hit, cap_rect = best, br
                    break
                # svg figures embed as vector paths, not images: take the
                # union of sizeable drawing paths sitting right above the
                # caption (text rules/borders are far too thin to qualify)
                dr = [x["rect"] for x in pg.get_drawings()
                      if x["rect"].width > 40 and x["rect"].height > 40
                      and br.y0 - 60 <= x["rect"].y1 <= br.y0 + 2]
                if dr:
                    u = pymupdf.Rect(dr[0])
                    for r in dr[1:]:
                        u |= r
                    hit, cap_rect = u, br
                    break
            if hit:
                used.append((i, (hit.x0, hit.y0, hit.x1, hit.y1)))
                rec = {
                    "label": e["label"],
                    "page": i + 1,
                    "x": round(hit.x0),
                    "y": round(hit.y0),
                    "w": round(hit.width),
                    "h": round(hit.height),
                }
                if want_wrap == e["label"]:
                    fig_box = hit | cap_rect if cap_rect else hit
                    fig_box = pymupdf.Rect(
                        fig_box.x0 + 1, fig_box.y0 + 1, fig_box.x1 - 1, fig_box.y1 - 1
                    )
                    # LINE rects, not blocks: PyMuPDF happily merges the
                    # caption with the adjacent narrow column into one
                    # block, and that merged block always "overlaps" the
                    # figure — lines never span the gutter
                    # caption lines: start with "Figure N:" or sit below the
                    # image within its x span (multi-line captions)
                    def is_caption(r: pymupdf.Rect, text: str) -> bool:
                        if text.startswith(want):
                            return True
                        return r.y0 >= hit.y1 - 2 and r.x0 >= hit.x0 - 6 and r.x1 <= hit.x1 + 6

                    lines = []
                    for blk in pg.get_text("dict")["blocks"]:
                        for ln in blk.get("lines", []):
                            text = "".join(s["text"] for s in ln["spans"]).strip()
                            r = pymupdf.Rect(ln["bbox"])
                            if is_caption(r, text):
                                continue
                            lines.append((r, text))
                    overlap = any(r.intersects(fig_box) for r, _ in lines)
                    # the narrow column: lines confined to the figure's free
                    # side (full-width lines span the figure's edge and are
                    # excluded), reaching into the band vertically
                    if fig_box.x0 > pg.rect.width / 2:  # figure right
                        narrow = [r for r, _ in lines if r.x1 <= fig_box.x0 + 6 and r.y1 >= fig_box.y0 - 6]
                    else:  # figure left
                        narrow = [r for r, _ in lines if r.x0 >= fig_box.x1 - 6 and r.y1 >= fig_box.y0 - 6]
                    gap = fig_box.y1 - max((r.y1 for r in narrow), default=fig_box.y0)
                    rec["overlap"] = overlap
                    rec["gap"] = round(gap, 1)
                    print(json.dumps(rec))
                    return
                out.append(rec)
                break
    if unlabeled:
        # unlabeled figures have no "Figure N:" caption to find: pair them
        # with the images the labeled pass did not claim, in reading order
        # (page, top-down) — which equals md order for inline figures. Only
        # pair when the counts agree exactly: vector (svg) images never show
        # up in get_image_info, and a mispair would drag the wrong picture.
        free = []
        for i, pg in enumerate(doc):
            for im in sorted(pg.get_image_info(), key=lambda m: m["bbox"][1]):
                r = pymupdf.Rect(im["bbox"])
                rt = (r.x0, r.y0, r.x1, r.y1)
                if not any(i == ui and all(abs(a - b) < 1 for a, b in zip(rt, ur)) for ui, ur in used):
                    free.append((i, r))
        if len(free) == len(unlabeled):
            for i, r in free:
                out.append(
                    {
                        "label": "",
                        "page": i + 1,
                        "x": round(r.x0),
                        "y": round(r.y0),
                        "w": round(r.width),
                        "h": round(r.height),
                    }
                )
    if want_wrap:
        # wrap target never landed: report as overlap so the solver backs off
        print(json.dumps({"label": want_wrap, "page": 0, "overlap": True, "gap": 0}))
        return
    print(json.dumps(out))


main()
