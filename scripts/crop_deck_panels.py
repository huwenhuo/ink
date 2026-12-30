#!/usr/bin/env python3
"""Panel crops for the journal-club deck (coordinates read off the composites)."""
from PIL import Image
from pathlib import Path

SRC = Path('/home/wh523/repos/inkwell/il4/figs')
OUT = SRC / 'panels'
OUT.mkdir(exist_ok=True)

CROPS = {
    'fig1.png': {
        'f1ab':  (0, 0, 1561, 300),
        'f1cd':  (0, 300, 1561, 710),
        'f1ef':  (0, 505, 520, 950),
        'f1ghi': (515, 700, 1561, 965),
        'f1jk':  (0, 950, 1561, 1179),
    },
    'fig2.png': {
        'f2abc': (0, 0, 1216, 360),
        'f2d':   (1216, 0, 1621, 510),
        'f2ef':  (0, 360, 1216, 650),
        'f2g':   (0, 650, 1621, 1120),
    },
    'fig3.png': {
        'f3abcd': (0, 0, 1648, 250),
        'f3efgh': (0, 250, 1648, 610),
        'f3ijk':  (0, 610, 1648, 920),
    },
    'fig4.png': {
        'f4ab': (0, 0, 1350, 320),
        'f4d':  (0, 320, 1350, 610),
        'f4e':  (0, 610, 1350, 860),
        'f4f':  (0, 860, 1350, 1268),
    },
}
for fname, panels in CROPS.items():
    im = Image.open(SRC / fname)
    for name, box in panels.items():
        im.crop(box).save(OUT / f'{name}.png')
        print(name, box[2] - box[0], 'x', box[3] - box[1])
