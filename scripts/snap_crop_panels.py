#!/usr/bin/env python3
"""Gutter-snapped panel crops for the journal-club deck.

Boxes are editorial (which panels belong to which slide message); every edge
is SNAPPED to the nearest computed gutter: the whitest row/column (ink < 1.2%
across the group's own span) within +-45 px of the intended edge. That keeps
panel letters inside the crop and cuts only through true white gutters —
eyeballed pixel rows clipped content, and auto-segmentation cuts inside
panels because their internal whitespace is wider than the 3-6 px gutters.

Writes figs/panels/<name>.png and prints a markdown width (percent of the
32 cm slide's content width) sized so the panel fits the ~12.7 cm height
budget under a 30 pt slide title.
"""
import sys
import numpy as np
from PIL import Image
from pathlib import Path

SRC = Path('/home/wh523/repos/inkwell/il4/figs')
OUT = SRC / 'panels'

# name: (approx x0, y0, x1, y1) in the composite's pixels
GROUPS = {
    'fig1.png': {
        'f1a': (0, 0, 861, 272),
        'f1b': (861, 0, 1561, 272),
        'f1c': (0, 272, 500, 535),
        'f1d': (500, 272, 1561, 630),
        'f1e': (0, 536, 500, 721),
        'f1f': (0, 721, 500, 948),
        'f1g': (498, 628, 1050, 948),
        'f1h': (1044, 628, 1223, 948),
        'f1i': (1220, 628, 1561, 948),
        'f1j': (0, 944, 263, 1179),
        'f1k': (263, 944, 1561, 1179),
    },
    'fig2.png': {
        'f2abc': (0, 0, 1216, 360),
        'f2d':   (1216, 0, 1621, 510),
        'f2e':   (0, 358, 795, 652),
        'f2f':   (795, 358, 1218, 652),
        'f2g':   (0, 650, 1621, 1120),
    },
    'fig3.png': {
        'f3abcd': (0, 0, 1648, 298),
        'f3efgh': (0, 298, 1648, 610),
        'f3ijk':  (0, 610, 1648, 920),
    },
    'fig4.png': {
        'f4ab': (0, 0, 1350, 320),
        'f4d':  (0, 320, 1350, 610),
        'f4e':  (0, 610, 1350, 860),
        'f4f':  (0, 860, 1350, 1268),
    },
}

# slide compositions from individual panels:
#   'rows' = list of rows; panels side by side in a row, rows stacked centered
#   'keep' = original relative positions (union box, gaps stay white)
#   'rowsL' = like 'rows' but left-aligned
#   'cols'  = two columns [left, right]; each stacked, columns side by side
# Panel names accept an '@factor' suffix to scale the crop before placing.
COMPOSE = {
    's1bcd':  ([['f1b', 'f1c'], ['f1d']], 'rows'),
    's1efg':  (['f1e', 'f1f', 'f1g'], 'keep'),
    's1hijk': ([['f1h', 'f1i', 'f1j'], ['f1k']], 'rowsL'),
    's2def':  ([['f2d@0.8'], ['f2e', 'f2f']], 'cols'),
    # one image so the pptx export keeps it on a single slide (pandoc gives
    # each image block its own slide); 'keep' preserves the original gutter
    's3abcdefgh': (['f3abcd', 'f3efgh'], 'keep'),
}

def load(p):
    im = Image.open(OUT / f'{p.split("@")[0]}.png')
    if '@' in p:
        s = float(p.split('@')[1])
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    return im

def compose(boxes):
    gap = 24
    for name, (spec, mode) in COMPOSE.items():
        if mode == 'keep':
            ims = [(p, Image.open(OUT / f'{p}.png'), boxes[p]) for p in spec]
            x0 = min(b[0] for _, _, b in ims)
            y0 = min(b[1] for _, _, b in ims)
            W = max(b[2] for _, _, b in ims) - x0
            H = max(b[3] for _, _, b in ims) - y0
            canvas = Image.new('RGB', (W, H), 'white')
            for _, im, b in ims:
                canvas.paste(im, (b[0] - x0, b[1] - y0))
        elif mode == 'cols':
            left, right = ([load(p) for p in col] for col in spec)
            LW, LH = (max(im.width for im in left),
                      sum(im.height for im in left) + gap * (len(left) - 1))
            RW, RH = (max(im.width for im in right),
                      sum(im.height for im in right) + gap * (len(right) - 1))
            W, H = LW + gap + RW, max(LH, RH)
            canvas = Image.new('RGB', (W, H), 'white')
            y = 0
            for im in left:
                canvas.paste(im, (0, y))
                y += im.height + gap
            y = 0
            for im in right:
                canvas.paste(im, (LW + gap, y))
                y += im.height + gap
        else:
            rows = [[(p, load(p)) for p in row] for row in spec]
            rw = [sum(im.width for _, im in r) + gap * (len(r) - 1) for r in rows]
            rh = [max(im.height for _, im in r) for r in rows]
            W, H = max(rw), sum(rh) + gap * (len(rows) - 1)
            canvas = Image.new('RGB', (W, H), 'white')
            y = 0
            for r, w, h in zip(rows, rw, rh):
                x = 0 if mode == 'rowsL' else (W - w) // 2
                for _, im in r:
                    canvas.paste(im, (x, y))
                    x += im.width + gap
                y += h + gap
        canvas.save(OUT / f'{name}.png')
        w_cm = min(27.4, 12.7 * W / H)
        pct = max(20, min(95, round(w_cm / 28.8 * 100)))
        print(f'{name:8s} {W}x{H} width={pct}%')

def snap(ink, approx, lo, hi, tol=45, thresh=0.012):
    """Gutter nearest `approx` within [lo,hi]+-tol: among rows/cols whose ink
    fraction over the group's span is below thresh, the one closest to approx
    (so a thin true gutter beats a merely-emptier row inside a panel)."""
    lo, hi = max(lo, approx - tol), min(hi, approx + tol, len(ink) - 1)
    if hi < lo:
        return approx
    cands = [p for p in range(lo, hi + 1) if ink[p] < thresh]
    if not cands:
        return approx
    return min(cands, key=lambda p: (abs(p - approx), p))

def run(annot_dir=None):
    OUT.mkdir(exist_ok=True)
    rows = []
    boxes = {}
    for fname, groups in GROUPS.items():
        gray = np.asarray(Image.open(SRC / fname).convert('L'))
        ink = gray < 242
        H, W = ink.shape
        annot = None
        if annot_dir:
            annot = np.asarray(Image.open(SRC / fname).convert('RGB')).copy()
        for name, (x0, y0, x1, y1) in groups.items():
            # snap each edge using the ink profile across the OPPOSITE span
            # (recomputed after each snap so edges stay ordered)
            rowf = ink[:, x0:x1].mean(axis=1)
            ys0 = snap(rowf, y0, 0, y0)
            ys1 = snap(rowf, y1, y1, H)
            colf = ink[ys0:ys1, :].mean(axis=0)
            xs0 = snap(colf, x0, 0, x0)
            xs1 = snap(colf, x1, x1, W)
            box = (max(0, xs0 - 2), max(0, ys0 - 2), min(W, xs1 + 2), min(H, ys1 + 2))
            Image.open(SRC / fname).convert('RGB').crop(box).save(OUT / f'{name}.png')
            w, h = box[2] - box[0], box[3] - box[1]
            # slide width: content width 28.8 cm, height budget ~12.7 cm
            w_cm = min(27.4, 12.7 * w / h)
            pct = max(20, min(95, round(w_cm / 28.8 * 100)))
            rows.append((name, box, f'{w}x{h}', pct))
            boxes[name] = box
            if annot is not None:
                annot[box[1]:box[1] + 3, box[0]:box[2]] = (255, 0, 0)
                annot[box[3] - 3:box[3], box[0]:box[2]] = (255, 0, 0)
                annot[box[1]:box[3], box[0]:box[0] + 3] = (255, 0, 0)
                annot[box[1]:box[3], box[2] - 3:box[2]] = (255, 0, 0)
        if annot is not None and annot_dir:
            Path(annot_dir).mkdir(exist_ok=True)
            Image.fromarray(annot).save(Path(annot_dir) / f'snap-{fname}')
    for name, box, size, pct in rows:
        print(f'{name:8s} box={box} {size:12s} width={pct}%')
    compose(boxes)

if __name__ == '__main__':
    run(annot_dir=sys.argv[1] if len(sys.argv) > 1 else None)
