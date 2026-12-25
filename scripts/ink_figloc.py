"""Locate labeled figures in a compiled PDF: which PAGE each landed on, and
where on that page.

The lua filter (ink-figures.lua) writes a manifest of every image figure in
document order — typst numbers them in that same anchor order — so entry N
is "Figure N". Here we find the caption block starting with "Figure N:"
that sits directly under an image (a body-text reference like "see Figure 1"
has no colon and no adjacent image, so it cannot match) and report the
image's page + rect.

Usage: python -I ink_figloc.py <pdf> <manifest.json>
Prints JSON: [{"label","page","x","y","w","h"}] (page is 1-based).
"""

import json
import sys

import pymupdf


def main() -> None:
    doc = pymupdf.open(sys.argv[1])
    entries = json.load(open(sys.argv[2]))
    out = []
    for e in entries:
        if not e.get("label"):
            continue
        want = f"Figure {e['n']}:"
        cap = " ".join((e.get("caption") or "").split())[:24]
        for i, pg in enumerate(doc):
            imgs = [pymupdf.Rect(im["bbox"]) for im in pg.get_image_info()]
            hit = None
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
                    hit = best
                    break
            if hit:
                out.append(
                    {
                        "label": e["label"],
                        "page": i + 1,
                        "x": round(hit.x0),
                        "y": round(hit.y0),
                        "w": round(hit.width),
                        "h": round(hit.height),
                    }
                )
                break
    print(json.dumps(out))


main()
