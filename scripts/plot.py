#!/usr/bin/env python3
"""Quick fixed plots from a CSV/TSV — the spec file is the truth.

    plot.py data.csv [--spec data.plot.json] [--json]

Reads long-format data (one row per observation, header row required),
draws per the spec, and writes <stem>.plot.png + <stem>.plot.pdf +
<stem>.plot.svg beside the csv — publication-sized (figure width, 7 pt
fonts), so the PDF drops straight into the doc pipeline. The SVG keeps
text as <text> (svg.fonttype=none), so it opens in Ink's figure editor
with real, editable labels.

The spec is the record — the Ink table editor writes it, vim/AI can too:

  {"plot": "bar|scatter|line", "x": "col", "y": "col", "group": "col|null",
   "error": "sem|sd|ci95|none", "log_x": false, "log_y": false,
   "xlabel": "", "ylabel": "", "title": "", "ylim": null,
   "width": 4.0, "height": 3.2, "dpi": 200, "colors": null,
   "lw": 1.0, "ms": 3.0, "backend": null,
   "xtick_vals": null, "xtick_lbls": null, "xtick_n": null, "xangle": 0,
   "ytick_vals": null, "ytick_lbls": null, "ytick_n": null, "yangle": 0,
   "tick_fs": null, "group_gap": 0.2, "bar_gap": 0.08, "point_size": 14}

width/height are inches — or strings with a unit: "8.9cm", "90mm", "3.5in".

Resizing: width/height change the canvas, FONTS stay (7 pt everywhere, so
multi-size figures set consistently), and strokes — line widths, markers,
caps — scale with the figure (factor sqrt(w*h / 4.0*3.2), lw/ms give the
base weights at the reference size). Illustrator-style "scale strokes".

bar: mean ± error per (x category, group); ci95 = 1.96*sem (large-sample —
fine for a quick plot, use R for the exact t). scatter: raw points.
line: x numeric sorted, one line+markers per group. `backend` is reserved
for the future ggplot2 rung and ignored here.

Ticks & spacing: {x,y}tick_vals explicit tick positions, xtick_lbls labels
(bar: labels only, positions auto), {x,y}tick_n max tick count,
{x,y}angle rotation degrees, tick_fs label size pt; bar slots split by
group_gap/bar_gap (fractions of one category slot); scatter dots take
point_size. The Ink plot panel edits these; so can you, in the json.

Provenance: the plot svg carries its full effective spec (+ the csv path as
_csv) in a <metadata> element, so the figure is self-describing — an AI
assistant handed only the svg can replot it, and
    plot.py --from-svg fig.plot.svg
does exactly that (refreshes png/pdf beside the csv; the svg itself, which
may hold hand edits from Ink, is left alone). The same protection applies
to plain renders: the svg carries a _rendered stamp in its metadata, and if
its mtime is later than that stamp it is taken as hand-edited — kept
untouched (png/pdf still redraw), reported as "svg_kept": true. Delete the
svg if you really want it re-drawn.
"""

import argparse
import csv
import json
import re
import sys
import tempfile
import time
from pathlib import Path

import numpy as np


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


DEFAULTS = {
    "plot": "bar",
    "x": None,
    "y": None,
    "group": None,
    "error": "sem",
    "log_x": False,
    "log_y": False,
    "xlabel": "",
    "ylabel": "",
    "title": "",
    "ylim": None,
    "width": 4.0,
    "height": 3.2,
    "dpi": 200,
    "colors": None,
    "lw": 1.0,
    "ms": 3.0,
    "xtick_vals": None,
    "xtick_lbls": None,
    "xtick_n": None,
    "xangle": 0,
    "ytick_vals": None,
    "ytick_lbls": None,
    "ytick_n": None,
    "yangle": 0,
    "tick_fs": None,
    "group_gap": 0.2,
    "bar_gap": 0.08,
    "point_size": 14,
}


def read_table(path: Path) -> tuple[list[str], list[dict]]:
    delim = "\t" if path.suffix.lower() in (".tsv", ".tab") else ","
    with open(path, newline="") as f:
        rows = list(csv.reader(f, delimiter=delim))
    rows = [r for r in rows if any(c.strip() for c in r)]  # drop blank lines
    if not rows:
        raise ValueError("no rows")
    headers = [h.strip() for h in rows[0]]
    out = []
    for r in rows[1:]:
        r = list(r) + [""] * (len(headers) - len(r))
        out.append({h: (v or "").strip() for h, v in zip(headers, r)})
    return headers, out


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if np.isfinite(f) else None


def to_in(v, fallback: float) -> float:
    """Figure size in inches: 3.5, "3.5", "9cm", "89mm", "3.5in" — journals
    spec in mm/cm, matplotlib draws in inches; the spec keeps whatever you
    wrote, this converts at draw time."""
    if isinstance(v, str):
        m = re.match(r"^\s*([\d.]+)\s*(in|inch|inches|cm|mm)?\s*$", v, re.I)
        if m:
            n = float(m.group(1))
            unit = (m.group(2) or "in").lower()
            if n > 0:
                return n / 25.4 if unit == "mm" else n / 2.54 if unit == "cm" else n
    try:
        f = float(v)
    except (TypeError, ValueError):
        return fallback
    return f if f > 0 else fallback


def guess_spec(headers: list[str], rows: list[dict]) -> dict:
    """First text column -> x, first numeric column -> y; group: a second
    text column when one exists (bar loves it)."""
    def is_num(col):
        vals = [num(r[col]) for r in rows if r[col] != ""]
        return bool(vals) and all(v is not None for v in vals)

    text_cols = [h for h in headers if not is_num(h)]
    num_cols = [h for h in headers if is_num(h)]
    spec = dict(DEFAULTS)
    spec["x"] = text_cols[0] if text_cols else headers[0]
    spec["y"] = num_cols[0] if num_cols else headers[-1]
    if len(text_cols) > 1:
        spec["group"] = text_cols[1]
    return spec


def stat_err(vals: np.ndarray, mode: str) -> float:
    n = len(vals)
    if n < 2 or mode == "none":
        return 0.0
    sd = float(np.std(vals, ddof=1))
    sem = sd / np.sqrt(n)
    return {"sd": sd, "sem": sem, "ci95": 1.96 * sem}[mode]


def colors(spec: dict, n: int) -> list:
    if spec.get("colors"):
        return [spec["colors"][i % len(spec["colors"])] for i in range(n)]
    import matplotlib.pyplot as plt

    cmap = plt.get_cmap("tab10")
    return [cmap(i % 10) for i in range(n)]


def extract_spec(svg_text: str) -> dict:
    """The spec plot.py embedded in a plot svg's <metadata> (see main)."""
    m = re.search(r"<metadata[^>]*>(.*?)</metadata>", svg_text, re.S)
    if not m:
        raise ValueError("no <metadata> spec in this svg (rendered by an older plot.py?)")
    txt = m.group(1).strip().replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
    spec = json.loads(txt)
    if not isinstance(spec, dict):
        raise ValueError("embedded metadata is not a spec object")
    return spec


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("csv", nargs="?", help="the data file (long format)")
    ap.add_argument("--spec", help="spec json (default: <stem>.plot.json if it exists, else guessed)")
    ap.add_argument("--from-svg", metavar="SVG",
                    help="replot the spec embedded in a plot svg; refreshes png/pdf beside "
                         "the original csv and leaves the svg (possibly hand-edited) alone")
    ap.add_argument("--json", action="store_true", help="machine output on stdout (logs move to stderr)")
    args = ap.parse_args()

    from_svg = bool(args.from_svg)
    if from_svg:
        try:
            payload = extract_spec(Path(args.from_svg).read_text())
        except Exception as exc:
            print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
            return 1
        args.csv = payload.pop("_csv", None)
        payload.pop("_rendered", None)  # provenance keys, not spec
        if not args.csv:
            print(json.dumps({"ok": False, "error": "embedded spec carries no _csv path"}))
            return 1
        tmp = tempfile.NamedTemporaryFile("w", suffix=".plot.json", delete=False)
        json.dump(payload, tmp)
        tmp.close()
        args.spec = tmp.name
    elif not args.csv:
        ap.error("give a csv, or --from-svg")

    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt

        csv_path = Path(args.csv)
        headers, rows = read_table(csv_path)
        # strip only the data suffix: gelB.bands.csv -> gelB.bands.* (a second
        # with_suffix would eat ".bands" instead of appending)
        base = str(csv_path.with_suffix(""))
        spec_path = Path(args.spec) if args.spec else Path(base + ".plot.json")
        if args.spec or spec_path.exists():
            spec = {**DEFAULTS, **json.loads(Path(args.spec or spec_path).read_text())}
        else:
            spec = guess_spec(headers, rows)
            log(f"no spec — guessed x={spec['x']!r} y={spec['y']!r} group={spec['group']!r}")
        for col in ("x", "y"):
            if spec[col] not in headers:
                raise ValueError(f"column {spec[col]!r} not in {headers}")

        plt.rcParams.update(
            {
                "font.size": 7,
                "axes.titlesize": 8,
                "axes.labelsize": 7,
                "legend.fontsize": 6.5,
                "svg.fonttype": "none",  # <text>, not glyph paths — editable in Ink
            }
        )

        W = to_in(spec["width"], 4.0)
        H = to_in(spec["height"], 3.2)
        # strokes scale with the canvas (fonts above do not): the reference
        # 4.0x3.2 in figure carries lw/ms as authored; halves shrink them
        s = ((W * H) / (4.0 * 3.2)) ** 0.5
        lw = float(spec["lw"]) * s
        ms = float(spec["ms"]) * s
        cap = 2.5 * s

        gcol = spec["group"] if spec.get("group") in headers else None
        groups = list(dict.fromkeys(r[gcol] for r in rows if r[gcol] != "")) if gcol else [""]
        pal = colors(spec, max(1, len(groups)))
        fig, ax = plt.subplots(figsize=(W, H))

        kind = spec["plot"]
        if kind == "bar":
            cats = list(dict.fromkeys(r[spec["x"]] for r in rows if r[spec["x"]] != ""))
            if not cats:
                raise ValueError(f"no values in x column {spec['x']!r}")
            # group_gap: share of each category slot left empty between
            # groups; bar_gap: empty space between bars inside a group
            span = 1.0 - float(spec.get("group_gap", 0.2))
            w = span / len(groups)
            bw = w * (1.0 - float(spec.get("bar_gap", 0.08)))
            for gi, g in enumerate(groups):
                means, errs = [], []
                for c in cats:
                    vals = [
                        num(r[spec["y"]])
                        for r in rows
                        if r[spec["x"]] == c and (gcol is None or r[gcol] == g) and num(r[spec["y"]]) is not None
                    ]
                    arr = np.array(vals, dtype=float)
                    means.append(float(arr.mean()) if arr.size else np.nan)
                    errs.append(stat_err(arr, spec["error"]) if arr.size else 0.0)
                xs = np.arange(len(cats)) + (gi - (len(groups) - 1) / 2) * w
                ax.bar(xs, means, width=bw, yerr=errs, capsize=cap, color=pal[gi],
                       label=g if gcol else None, edgecolor="black", linewidth=0.4 * s)
            ax.set_xticks(np.arange(len(cats)))
            ax.set_xticklabels(cats)
            ax.set_xlabel(spec["xlabel"] or spec["x"])
        elif kind in ("scatter", "line"):
            for gi, g in enumerate(groups):
                pts = [
                    (num(r[spec["x"]]), num(r[spec["y"]]))
                    for r in rows
                    if (gcol is None or r[gcol] == g) and num(r[spec["x"]]) is not None and num(r[spec["y"]]) is not None
                ]
                if not pts:
                    continue
                pts.sort(key=lambda p: p[0])
                xs, ys = zip(*pts)
                label = g if gcol else None
                if kind == "scatter":
                    ax.scatter(xs, ys, s=float(spec.get("point_size", 14)) * s, color=pal[gi],
                               label=label, edgecolors="none")
                else:
                    ax.plot(xs, ys, "-o", ms=ms, lw=lw, color=pal[gi], label=label)
            ax.set_xlabel(spec["xlabel"] or spec["x"])
        else:
            raise ValueError(f"unknown plot type {kind!r} (bar|scatter|line)")

        ax.set_ylabel(spec["ylabel"] or spec["y"])
        if spec["title"]:
            ax.set_title(spec["title"])
        if spec["log_x"]:
            ax.set_xscale("log")
        if spec["log_y"]:
            ax.set_yscale("log")
        if spec.get("ylim"):
            lo, hi = spec["ylim"]
            ax.set_ylim(None if lo is None else lo, None if hi is None else hi)

        # ticks: explicit values/labels, a max count, rotation, font size —
        # the left panel's fields; unknown combos just leave mpl's auto ticks
        from matplotlib.ticker import MaxNLocator

        def ticks(axis: str) -> None:
            vals, lbls = spec.get(f"{axis}tick_vals"), spec.get(f"{axis}tick_lbls")
            n, ang = spec.get(f"{axis}tick_n"), spec.get(f"{axis}angle") or 0
            if vals:
                pos = [float(v) for v in vals]
                (ax.set_xticks if axis == "x" else ax.set_yticks)(pos, labels=lbls if lbls else None)
            elif lbls and axis == "x" and kind == "bar":
                ax.set_xticks(range(len(lbls)), labels=lbls)
            elif n:
                loc = MaxNLocator(int(n))
                (ax.xaxis if axis == "x" else ax.yaxis).set_major_locator(loc)
            if ang:  # after any locator change, so the labels exist to rotate
                plt.setp(ax.get_xticklabels() if axis == "x" else ax.get_yticklabels(),
                         rotation=ang, ha="right" if axis == "x" else "center")

        ticks("x")
        ticks("y")
        if spec.get("tick_fs"):
            ax.tick_params(labelsize=float(spec["tick_fs"]))
        if gcol:
            ax.legend(frameon=False)
        ax.spines["top"].set_visible(False)
        ax.spines["right"].set_visible(False)
        fig.tight_layout()

        png = Path(base + ".plot.png")
        pdf = Path(base + ".plot.pdf")
        svg = Path(base + ".plot.svg")
        # conflict check (the VS Code pattern): the svg is hand-edited if it
        # changed after plot.py last wrote it. That moment rides in the
        # embedded metadata as _rendered (a pdf-mtime rule would misfire:
        # after one kept render the fresh pdf outdates the kept svg).
        # Svgs from an older plot.py fall back to "newer than the pdf".
        def hand_edited() -> bool:
            if from_svg or not svg.exists():
                return False
            m = svg.stat().st_mtime
            try:
                stamp = float(extract_spec(svg.read_text())["_rendered"])
                return m > stamp + 1.0
            except Exception:
                return pdf.exists() and m > pdf.stat().st_mtime + 0.5

        svg_kept = hand_edited()
        fig.savefig(png, dpi=spec["dpi"])
        fig.savefig(pdf)
        if from_svg:
            svg = None  # --from-svg must not clobber the svg it came from
        elif not svg_kept:
            fig.savefig(svg)
            # self-describing figure: the effective spec + data path ride
            # along, so the svg alone is enough to replot (AI or human)
            text = svg.read_text()
            i = text.index(">", text.index("<svg")) + 1
            payload = dict(spec)
            payload["_csv"] = str(csv_path.resolve())
            payload["_rendered"] = time.time()  # conflict check, see hand_edited()
            blob = json.dumps(payload, ensure_ascii=False)
            blob = blob.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            svg.write_text(text[:i] + "\n<metadata>" + blob + "</metadata>" + text[i:])
        plt.close(fig)
    except Exception as exc:  # the server turns this into a red status line
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        return 1

    if args.json:
        print(json.dumps({"ok": True, "png": str(png), "pdf": str(pdf),
                          "svg": str(svg) if svg else None, "svg_kept": svg_kept, "spec": spec}))
    else:
        made = f"{png.name}, {pdf.name}" + (
            " (hand-edited svg kept)" if svg_kept else f", {svg.name}" if svg else " (svg left alone)")
        print(f"wrote {made}  ({kind}, x={spec['x']}, y={spec['y']}, group={spec['group']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
