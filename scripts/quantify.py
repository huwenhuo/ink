#!/usr/bin/env python3
"""Gel / Western-blot densitometry, code-first.

    python quantify.py gel.png --crop x0,y0,x1,y1 --lanes 4 [--labels a,b,c,d]

Reads a raster gel, finds lanes and bands, and writes three files next to
the image:

  <stem>.regions.yaml  the truth: crop, lane x-ranges, band windows, knobs.
                       Editable by hand — and later by drag-handles in Ink,
                       which is what this file format exists for.
  <stem>.bands.csv     one row per lane x band: volume, baseline, position.
  <stem>.overlay.png   the image with lanes/bands drawn on it, so a human
                       can CONFIRM at a glance (the GUI's whole job).

Method: invert to signal, split the crop into N lanes (equal split, then
each boundary snapped to the nearest column-profile minimum), and per lane
subtract a rolling-minimum baseline (handles tilted backgrounds and
gradients) before integrating contiguous regions above a threshold.

Prototype stage: parameters live in the yaml; the yaml is an OUTPUT here
and an INPUT once the Ink overlay lands (G2).
"""

import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def smooth(a: np.ndarray, win: int) -> np.ndarray:
    if win < 2:
        return a
    k = np.ones(win) / win
    # edge-pad, not zero-pad: zero-padding halves the profile at the edges
    pad = win // 2
    ap = np.pad(a, (pad, win - 1 - pad), mode="edge")
    return np.convolve(ap, k, mode="valid")


def rolling_min(a: np.ndarray, win: int) -> np.ndarray:
    pad = win // 2
    ap = np.pad(a, pad, mode="edge")
    return np.lib.stride_tricks.sliding_window_view(ap, win).min(axis=1)[: len(a)]


def detect_lanes(width: int, n: int, colprof: np.ndarray, snap: float = 0.0) -> list[tuple[int, int]]:
    """Equal split of the width by default. `snap` > 0 optionally nudges
    each interior boundary to a nearby column-profile minimum — off by
    default because a background gradient fools it (a real gel's lanes are
    not darker-on-average than the gaps between them); the confirm-GUI is
    the right place to fix a boundary, not a heuristic."""
    edges = [0]
    for i in range(1, n):
        x = int(width * i / n)
        if snap > 0:
            r = int(width * snap)
            lo, hi = max(1, x - r), min(width - 1, x + r)
            x = lo + int(np.argmin(colprof[lo:hi]))
        edges.append(x)
    edges.append(width)
    return [(edges[i], edges[i + 1]) for i in range(n)]


def detect_bands(prof: np.ndarray, baseline_win: int, thresh: float, exclude: list[tuple[int, int]] = ()) -> list[dict]:
    """Integrate contiguous signal above thresh * peak. Returns band dicts
    with window, centroid, and volume. `exclude` zones (y ranges) are
    zeroed first — that is where a human's "that's a wrinkle, not a band"
    lives, in text, until the GUI can draw it."""
    sig = np.clip(prof - rolling_min(smooth(prof, 9), baseline_win), 0, None)
    for y0, y1 in exclude:
        sig[y0:y1] = 0
    peak = sig.max() if sig.size else 0.0
    if peak <= 0:
        return []
    above = sig > thresh * peak
    bands, i = [], 0
    while i < len(above):
        if not above[i]:
            i += 1
            continue
        j = i
        while j < len(above) and above[j]:
            j += 1
        # merge across small gaps (a band split by noise)
        while j < len(above):
            k = j
            while k < len(above) and not above[k]:
                k += 1
            if k - j <= 6 and k < len(above):
                j = k
            else:
                break
        seg = sig[i:j]
        ys = np.arange(i, j)
        bands.append(
            {
                "y0": int(i),
                "y1": int(j),
                "y_center": float((ys * seg).sum() / max(seg.sum(), 1e-9)),
                "volume": float(seg.sum()),
                "peak": float(seg.max()),
            }
        )
        i = j
    return bands


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("image")
    ap.add_argument("--crop", help="x0,y0,x1,y1 of the gel panel (default: whole image)")
    ap.add_argument("--lanes", type=int, default=4)
    ap.add_argument("--labels", default="", help="comma-separated lane names")
    ap.add_argument("--threshold", type=float, default=0.25, help="band cutoff as a fraction of the strongest band")
    ap.add_argument("--baseline-win", type=int, default=0, help="rolling-minimum window px (default: height/3)")
    ap.add_argument("--exclude", default="", help="y zones to ignore, e.g. 0,32 (wrinkles, border bleed)")
    args = ap.parse_args()

    img = Image.open(args.image).convert("L")
    crop = [0, 0, img.width, img.height]
    if args.crop:
        crop = [int(v) for v in args.crop.split(",")]
        img = img.crop(crop)
    inv = 255.0 - np.asarray(img, dtype=float)
    h = inv.shape[0]
    baseline_win = args.baseline_win or max(15, h // 3)
    labels = args.labels.split(",") if args.labels else []
    ev = [int(v) for v in args.exclude.split(",")] if args.exclude else []
    exclude = list(zip(ev[::2], ev[1::2]))

    colprof = smooth(inv.mean(axis=1), max(5, inv.shape[1] // 40))
    lanes = detect_lanes(inv.shape[1], args.lanes, colprof)

    rows, out_lanes = [], []
    for li, (x0, x1) in enumerate(lanes):
        name = labels[li] if li < len(labels) else f"lane{li + 1}"
        prof = smooth(inv[:, x0:x1].mean(axis=1), 9)  # along y: bands are rows
        bands = detect_bands(prof, baseline_win, args.threshold, exclude)
        out_lanes.append(
            {"name": name, "x": [x0, x1], "bands": [{"y": [b["y0"], b["y1"]]} for b in bands]}
        )
        for bi, b in enumerate(bands, 1):
            rows.append(
                {
                    "lane": name,
                    "band": bi,
                    "y_center_px": round(b["y_center"], 1),
                    "height_px": b["y1"] - b["y0"],
                    "volume": round(b["volume"], 1),
                    "peak": round(b["peak"], 2),
                }
            )

    # normalize: fraction of the strongest band in the panel (load-equal
    # normalization is a downstream decision — the CSV keeps raw volumes)
    vmax = max((r["volume"] for r in rows), default=0.0)
    for r in rows:
        r["frac_of_max"] = round(r["volume"] / vmax, 4) if vmax else 0.0

    stem = Path(args.image).with_suffix("")
    csv_path = stem.with_suffix(".bands.csv")
    with open(csv_path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else ["lane"])
        w.writeheader()
        w.writerows(rows)

    yaml_path = stem.with_suffix(".regions.yaml")
    yaml_path.write_text(
        "# gel regions — the truth file. quantify.py writes it; the Ink"
        " overlay edits it;\n# rerunning with --regions reads it back (G2)."
        f"\nsource: {Path(args.image).name}\ncrop: {json.dumps(crop)}"
        f"\nparams:\n  baseline_win: {baseline_win}\n  threshold: {args.threshold}"
        f"\n  exclude: {json.dumps([list(z) for z in exclude])}"
        "\nlanes:\n"
        + "".join(
            f"  - name: {l['name']}\n    x: {json.dumps(l['x'])}\n"
            + ("    bands:\n" + "".join(f"      - y: {json.dumps(b['y'])}\n" for b in l["bands"]) if l["bands"] else "    bands: []\n")
            for l in out_lanes
        )
    )

    # overlay for the human confirm step
    ov = Image.open(args.image).convert("RGB").crop(tuple(crop))
    d = ImageDraw.Draw(ov)
    for li, l in enumerate(out_lanes):
        x0, x1 = l["x"]
        d.line([(x0, 0), (x0, h)], fill=(80, 160, 255), width=2)
        for b in l["bands"]:
            d.rectangle([x0 + 4, b["y"][0], x1 - 4, b["y"][1]], outline=(255, 90, 60), width=2)
        d.text((x0 + 6, 6), l["name"], fill=(80, 160, 255))
    png_path = stem.with_suffix(".overlay.png")
    ov.save(png_path)

    print(f"{len(rows)} bands in {len(out_lanes)} lanes")
    for r in rows:
        print(f"  {r['lane']:>8} band{r['band']}  y={r['y_center_px']:>6}  vol={r['volume']:>9}  frac={r['frac_of_max']}")
    print(f"wrote {csv_path.name}, {yaml_path.name}, {png_path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
