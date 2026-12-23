# Drop font files here

Put `.ttf` / `.otf` / `.woff` / `.woff2` files in this folder and restart
the server (`./start.sh stop && ./start.sh`). Each file becomes selectable
in the style panel's font dropdown, and text on screen renders with it.

Family names come from the file name (weights/styles folded in):

- `YaleFranklin.ttf`            → family "Yale Franklin", weight 400
- `YaleFranklin-Bold.ttf`       → same family, weight 700
- `YaleFranklin-LightItalic.ttf`→ same family, weight 300, italic

Caveats:

- Fonts apply in the editor (live SVG uses page fonts). Exported **SVGs**
  only reference the family name — viewers need the font installed, or the
  text should be converted to paths before final delivery.
- PNG/TIFF export (planned) rasterizes in an isolated document that cannot
  see page fonts; we will embed these as data-URIs there (M5).
- Keep licensed fonts (e.g. Yale brand fonts) inside your lab's own repos —
  do not publish them.
