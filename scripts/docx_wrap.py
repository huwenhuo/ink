#!/usr/bin/env python3
"""Make DOCX figures float with text wrapping, caption under the figure.

pandoc writes every image as a full-width inline picture with the caption in
the next paragraph; Word wraps text around a figure only when it floats.
This post-processor reads the markdown source for figure attributes
(`width=N% placement=left|right`) and replaces the figure + caption
paragraphs with ONE anchored drawing (wp:anchor, wrapSquare, aligned to the
placement side) whose content is a text box (wps:wsp/txbx) holding the
picture above the caption — exactly what Word itself produces for a
floating "image with caption, square wrap" object. Body text flows around
the pair; the anchor does not drag following paragraphs to the next page
(unlike legacy w:framePr frames). The picture is sized to N% of the text
column. Figures are matched by the image path pandoc stores in
<pic:cNvPr descr="...">; figures without placement are left untouched.

Usage: docx_wrap.py <file.docx> <source.md>
Stdlib only (zipfile + re); exits 0 with a JSON summary on stdout.
"""
import json
import os
import re
import shutil
import sys
import zipfile

EMU_PER_TWIP = 635
EMU_PER_IN = 914400
WPS_NS = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
SHAPE_DATA = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape"


def figures_from_md(md: str):
    """Every braced figure: {path, label, at, pct} from ![...](path){#lab at...}."""
    out = []
    for m in re.finditer(r"!\[[^\]]*\]\(([^)\s]+)\)\{([^}]*)\}", md):
        path, braces = m.group(1), m.group(2)
        at = re.search(r"pos(?:ition)?\s*=\s*([a-z-]+)", braces) or re.search(
            r"placement\s*=\s*(left|right)", braces
        )
        lab = re.search(r"#([\w:.-]+)", braces)
        width = re.search(r"width\s*=\s*(\d+(?:\.\d+)?)%", braces)
        out.append(
            {
                "path": path,
                "label": lab.group(1) if lab else "",
                "at": at.group(1) if at else None,
                "pct": float(width.group(1)) if width else None,
            }
        )
    return out


def style_rules(md_path: str):
    """`figure#label { at: …; width: … }` rules from the doc's stylesheet."""
    try:
        with open(md_path, encoding="utf8") as f:
            md = f.read()
    except OSError:
        return {}
    fm = re.search(r"^---\r?\n([\s\S]*?)\r?\n---", md)
    sheet = re.search(r"^\s*stylesheet:\s*(\S+)", fm.group(1), re.M) if fm else None
    if not sheet:
        return {}
    try:
        with open(os.path.join(os.path.dirname(md_path), sheet.group(1)), encoding="utf8") as f:
            css = f.read()
    except OSError:
        return {}
    rules = {}
    for m in re.finditer(r"figure#([\w:.-]+)\s*\{([^{}]*)\}", css):
        d = {}
        for prop in re.split(r"[;\n]+", m.group(2)):
            if ":" in prop:
                k, v = prop.split(":", 1)
                d[k.strip().lower()] = v.strip().strip("\"'")
        rules[m.group(1)] = d
    return rules


def page_height_emu(doc: str) -> int:
    pg = re.search(r"<w:pgSz [^>]*>", doc)
    if pg:
        m = re.search(r'w:h="(\d+)"', pg.group(0))
        if m:
            return int(m.group(1)) * EMU_PER_TWIP
    return int(11 * 1440 * EMU_PER_TWIP)  # letter


def text_width_emu(doc: str) -> int:
    pg = re.search(r'<w:pgSz [^>]*w:w="(\d+)"', doc)
    mar = re.search(r"<w:pgMar [^>]*>", doc)
    if pg and mar:
        attrs = dict(re.findall(r'w:(left|right)="(\d+)"', mar.group(0)))
        if "left" in attrs and "right" in attrs:
            return (int(pg.group(1)) - int(attrs["left"]) - int(attrs["right"])) * EMU_PER_TWIP
    return int(6.5 * 1440 * EMU_PER_TWIP)  # letter, 1" margins


CAP_RE = re.compile(r'\s*<w:p><w:pPr><w:pStyle w:val="ImageCaption" ?/>')


def caption_height_emu(caption_text: str, figw_emu: int) -> int:
    """Rough italic-10pt wrap estimate: ~14.5 chars per inch of box width."""
    lines = max(1, -(-len(caption_text) // max(10, int(figw_emu / EMU_PER_IN * 14.5))))
    return int(lines * 0.17 * EMU_PER_IN) + int(0.1 * EMU_PER_IN)


def main() -> int:
    docx_path, md_path = sys.argv[1], sys.argv[2]
    with open(md_path, encoding="utf8") as f:
        figs = figures_from_md(f.read())
    rules = style_rules(md_path)
    zin = zipfile.ZipFile(docx_path)
    doc = zin.read("word/document.xml").decode("utf8")
    col = text_width_emu(doc)
    wrapped = []
    # Word has no figure auto-numbering for these captions; pandoc leaves the
    # bare caption text. Prefix "Figure N. " in document order (same order the
    # typst PDF numbers them). Reverse so earlier insertions keep offsets.
    caps = [m.end() for m in re.finditer(r'<w:pStyle w:val="ImageCaption" ?/></w:pPr>', doc)]
    for n, end in reversed(list(enumerate(caps, 1))):
        if re.match(r'\s*<w:r><w:t[^>]*>\s*Figure \d', doc[end:end + 120]):
            continue  # caption already carries its number
        doc = doc[:end] + f'<w:r><w:t xml:space="preserve">Figure {n}. </w:t></w:r>' + doc[end:]
    page_h = page_height_emu(doc)
    # figures may reuse one image path; never re-match an earlier figure
    search_from = 0
    for i, fig in enumerate(figs):
        # effective placement: md braces > figure#label style rule > skip
        rule = rules.get(fig["label"], {})
        at = fig["at"] or rule.get("at")
        if not at:
            continue
        side = "left" if "left" in at else "right" if "right" in at else "center"
        pct = fig["pct"]
        if pct is None and "width" in rule:
            pct = float(rule["width"].rstrip("%"))
        if pct is None:
            pct = 45.0
        path = fig["path"]
        marker = f'descr="{path}"'
        pos = doc.find(marker, search_from)
        if pos < 0:
            continue
        p_start = doc.rfind("<w:p>", 0, pos)
        p_end = doc.find("</w:p>", pos) + len("</w:p>")
        fig_para = doc[p_start:p_end]

        # resize the inline picture to the frame width
        new_cx = round(col * pct / 100)
        m = re.search(r"<wp:inline[^>]*>(.*?)</wp:inline>", fig_para, re.S)
        if not m:
            continue
        ext = re.search(r'<wp:extent cx="(\d+)" cy="(\d+)"', m.group(1))
        cx, cy = int(ext.group(1)), int(ext.group(2))
        new_cy = round(cy * new_cx / cx) if cx else cy
        inner = re.sub(r'(<wp:extent cx=")\d+(" cy=")\d+(")', rf"\g<1>{new_cx}\g<2>{new_cy}\g<3>", m.group(1))
        inner = re.sub(r'(<a:ext cx=")\d+(" cy=")\d+(")', rf"\g<1>{new_cx}\g<2>{new_cy}\g<3>", inner)
        img_para = (
            fig_para[: fig_para.index("<w:r>")]  # keep pPr
            + "<w:r><w:drawing><wp:inline>" + inner + "</wp:inline></w:drawing></w:r></w:p>"
        )

        # the caption paragraph joins the text box under the picture
        cap_para, cap_text = "", ""
        cm = CAP_RE.search(doc, p_end)
        if cm:
            cap_start = p_end + cm.group(0).index("<w:p>")
            cap_end = doc.find("</w:p>", cap_start) + len("</w:p>")
            cap_para = doc[cap_start:cap_end]
            cap_text = " ".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", cap_para))
            splice_end = cap_end
        else:
            splice_end = p_end

        total_cy = new_cy + (caption_height_emu(cap_text, new_cx) if cap_para else 0)
        box = (
            f'<wps:wsp xmlns:wps="{WPS_NS}"><wps:cNvSpPr txBox="1"/><wps:spPr>'
            f'<a:xfrm><a:off x="0" y="0"/><a:ext cx="{new_cx}" cy="{total_cy}"/></a:xfrm>'
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln>'
            "</wps:spPr><wps:txbx><w:txbxContent>"
            + img_para
            + (cap_para or "")
            + "</w:txbxContent></wps:txbx>"
            '<wps:bodyPr rot="0" vert="horz" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0">'
            "<a:spAutoFit/></wps:bodyPr></wps:wsp>"
        )
        # vertical: corners/middle anchor to the PAGE (Word reserves the
        # space — the float semantics typst lacks); plain sides stay
        # paragraph-relative, floating at the anchor's height
        if "top" in at or "bottom" in at or "middle" in at:
            if "top" in at:
                voff = int(EMU_PER_IN)
            elif "bottom" in at:
                voff = max(0, page_h - total_cy - int(EMU_PER_IN))
            else:
                voff = max(0, (page_h - total_cy) // 2)
            posv = f'<wp:positionV relativeFrom="page"><wp:posOffset>{voff}</wp:posOffset></wp:positionV>'
        else:
            posv = '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>'
        drawing = (
            "<w:r><w:drawing>"
            '<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0"'
            f' relativeHeight="{251659264 + i}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
            '<wp:simplePos x="0" y="0"/>'
            f'<wp:positionH relativeFrom="margin"><wp:align>{side}</wp:align></wp:positionH>'
            + posv +
            f'<wp:extent cx="{new_cx}" cy="{total_cy}"/>'
            '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
            '<wp:wrapSquare wrapText="bothSides"/>'
            f'<wp:docPr id="{9000 + i}" name="Figure {i + 1}"/>'
            "<wp:cNvGraphicFramePr/>"
            '<a:graphic><a:graphicData uri="' + SHAPE_DATA + '">' + box + "</a:graphicData></a:graphic>"
            "</wp:anchor></w:drawing></w:r>"
        )
        para = fig_para[: fig_para.index("<w:r>")] + drawing + "</w:p>"
        doc = doc[:p_start] + para + doc[splice_end:]
        search_from = p_start + len(para)
        wrapped.append({"path": path, "pct": pct, "at": at})
    tmp = docx_path + ".tmp"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "word/document.xml":
                data = doc.encode("utf8")
            zout.writestr(item, data)
    zin.close()
    shutil.move(tmp, docx_path)
    print(json.dumps({"wrapped": len(wrapped), "captions": len(caps), "figures": wrapped}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
