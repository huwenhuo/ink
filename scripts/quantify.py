#!/usr/bin/env python3
"""Gel / Western-blot densitometry with a JSON truth file.

    quantify.py gel.png --lanes 4 --labels A,B,C,D [--crop x0,y0,x1,y1]
    quantify.py gel.png --regions gel.regions.json [--json]

The truth file <stem>.regions.json is the record: crop, lane x-ranges, band
windows, knobs.  Detection WRITES it; the Ink gel overlay EDITS it; rerunning
with --regions reads it back and measures exactly those windows.

  <stem>.regions.json  the truth (only written in detect mode)
  <stem>.bands.csv     one row per lane x band: volume, position, fraction
  <stem>.overlay.png   image with lanes/bands drawn on it — the human CONFIRM

Method: invert to signal, split the crop into N lanes, and per lane subtract
a rolling-minimum baseline (handles tilted backgrounds and gradients) before
integrating.  Detection finds windows by thresholding that baseline-subtracted
profile; --regions mode just integrates the windows it is given.

--json prints {"ok", "regions", "rows", ...} on stdout (logs go to stderr)
so the Ink server can pipe it straight to the browser.
"""

import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SMOOTH = 9       # px, lane-profile smoothing
MERGE_GAP = 6    # px, band fragments closer than this are one band
CSV_FIELDS = ["lane", "band", "y_center_px", "height_px", "volume", "peak", "frac_of_max"]


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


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


def lane_profile(inv: np.ndarray, x0: int, x1: int) -> np.ndarray:
    return smooth(inv[:, x0:x1].mean(axis=1), SMOOTH)  # along y: bands are rows


def signal(prof: np.ndarray, baseline_win: int) -> np.ndarray:
    return np.clip(prof - rolling_min(smooth(prof, SMOOTH), baseline_win), 0, None)


def measure(inv: np.ndarray, x: list, y: list, baseline_win: int) -> dict:
    """Integrate the baseline-subtracted profile over one window."""
    y0, y1 = max(0, int(y[0])), min(inv.shape[0], int(y[1]))
    if y1 <= y0:
        return {"volume": 0.0, "peak": 0.0, "y_center": float(y[0])}
    sig = signal(lane_profile(inv, int(x[0]), int(x[1])), baseline_win)[y0:y1]
    ys = np.arange(y0, y1)
    total = float(sig.sum())
    return {
        "volume": total,
        "peak": float(sig.max()),
        "y_center": float((ys * sig).sum() / max(total, 1e-9)),
    }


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


def detect_bands(sig: np.ndarray, thresh: float, exclude: list[tuple[int, int]]) -> list[list[int]]:
    """Contiguous regions above thresh * peak, merged across small gaps.
    `exclude` zones (y ranges) are zeroed first — that is where a human's
    "that's a wrinkle, not a band" lives until the GUI draws it."""
    sig = sig.copy()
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
            if k - j <= MERGE_GAP and k < len(above):
                j = k
            else:
                break
        bands.append([int(i), int(j)])
        i = j
    return bands


def rows_for(inv: np.ndarray, regions: dict) -> list[dict]:
    """Measure every band window in the regions file. Raw volumes; load-
    equal normalization is a downstream decision, we only add frac_of_max."""
    bw = int(regions["params"].get("baseline_win") or 0) or max(15, inv.shape[0] // 3)
    rows = []
    for lane in regions["lanes"]:
        for bi, band in enumerate(lane["bands"], 1):
            m = measure(inv, lane["x"], band["y"], bw)
            rows.append(
                {
                    "lane": lane["name"],
                    "band": bi,
                    "y_center_px": round(m["y_center"], 1),
                    "height_px": int(band["y"][1]) - int(band["y"][0]),
                    "volume": round(m["volume"], 1),
                    "peak": round(m["peak"], 2),
                }
            )
    vmax = max((r["volume"] for r in rows), default=0.0)
    for r in rows:
        r["frac_of_max"] = round(r["volume"] / vmax, 4) if vmax else 0.0
    return rows


def write_outputs(image: str, regions: dict, rows: list[dict]) -> tuple[Path, Path]:
    stem = Path(image).with_suffix("")
    csv_path = stem.with_suffix(".bands.csv")
    with open(csv_path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
        w.writeheader()
        w.writerows({k: r.get(k) for k in CSV_FIELDS} for r in rows)

    crop = tuple(regions["crop"])
    ov = Image.open(image).convert("RGB").crop(crop)
    d = ImageDraw.Draw(ov)
    for z in regions["params"].get("exclude", []):
        d.rectangle([0, z[0], crop[2] - crop[0], z[1]], outline=(150, 150, 150), width=2)
    for lane in regions["lanes"]:
        x0, x1 = lane["x"]
        d.line([(x0, 0), (x0, ov.height)], fill=(80, 160, 255), width=2)
        for b in lane["bands"]:
            d.rectangle([x0 + 4, b["y"][0], x1 - 4, b["y"][1]], outline=(255, 90, 60), width=2)
        d.text((x0 + 6, 6), lane["name"], fill=(80, 160, 255))
    png_path = stem.with_suffix(".overlay.png")
    ov.save(png_path)
    return csv_path, png_path


def detect(args: argparse.Namespace) -> dict:
    img = Image.open(args.image).convert("L")
    crop = [0, 0, img.width, img.height]
    if args.crop:
        crop = [int(v) for v in args.crop.split(",")]
    inv = 255.0 - np.asarray(img.crop(crop), dtype=float)
    h = inv.shape[0]
    ev = [int(v) for v in args.exclude.split(",")] if args.exclude else []
    labels = args.labels.split(",") if args.labels else []
    regions = {
        "source": Path(args.image).name,
        "crop": crop,
        "params": {
            "baseline_win": args.baseline_win or max(15, h // 3),
            "threshold": args.threshold,
            "exclude": [list(z) for z in zip(ev[::2], ev[1::2])],
        },
        "lanes": [],
    }
    colprof = smooth(inv.mean(axis=1), max(5, inv.shape[1] // 40))
    for li, (x0, x1) in enumerate(detect_lanes(inv.shape[1], args.lanes, colprof)):
        sig = signal(lane_profile(inv, x0, x1), regions["params"]["baseline_win"])
        regions["lanes"].append(
            {
                "name": labels[li] if li < len(labels) else f"lane{li + 1}",
                "x": [x0, x1],
                "bands": [{"y": b} for b in detect_bands(sig, args.threshold, regions["params"]["exclude"])],
            }
        )
    return regions


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("image")
    ap.add_argument("--crop", help="detect: x0,y0,x1,y1 of the gel panel (default: whole image)")
    ap.add_argument("--lanes", type=int, default=4, help="detect: number of lanes")
    ap.add_argument("--labels", default="", help="detect: comma-separated lane names")
    ap.add_argument("--threshold", type=float, default=0.25, help="detect: band cutoff as a fraction of the strongest band")
    ap.add_argument("--baseline-win", type=int, default=0, help="rolling-minimum window px (default: height/3)")
    ap.add_argument("--exclude", default="", help="detect: y zones to ignore, e.g. 0,32 (wrinkles, border bleed)")
    ap.add_argument("--regions", help="measure mode: read windows from this regions.json instead of detecting")
    ap.add_argument("--json", action="store_true", help="machine output on stdout (logs move to stderr)")
    args = ap.parse_args()

    try:
        if args.regions:
            regions = json.loads(Path(args.regions).read_text())
            regions.setdefault("params", {})
            if not regions.get("crop"):
                img = Image.open(args.image)
                regions["crop"] = [0, 0, img.width, img.height]
            inv = 255.0 - np.asarray(Image.open(args.image).convert("L").crop(tuple(regions["crop"])), dtype=float)
        else:
            regions = detect(args)
            inv = 255.0 - np.asarray(Image.open(args.image).convert("L").crop(tuple(regions["crop"])), dtype=float)
            regions_path = Path(args.image).with_suffix(".regions.json")
            regions_path.write_text(json.dumps(regions, indent=2) + "\n")
            log(f"wrote {regions_path.name}")

        rows = rows_for(inv, regions)
        csv_path, png_path = write_outputs(args.image, regions, rows)
    except Exception as exc:  # the server turns this into a red status line
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        return 1

    if args.json:
        print(json.dumps({"ok": True, "regions": regions, "rows": rows, "csv": str(csv_path), "overlay": str(png_path)}))
    else:
        print(f"{len(rows)} bands in {len(regions['lanes'])} lanes")
        for r in rows:
            print(f"  {r['lane']:>8} band{r['band']}  y={r['y_center_px']:>6}  vol={r['volume']:>9}  frac={r['frac_of_max']}")
        print(f"wrote {csv_path.name}, {png_path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
