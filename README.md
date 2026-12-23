# Ink

Modular browser-based SVG plot editor — an Inkscape-lite for figures
exported from R/ggplot2 and matplotlib, plus a lab-centralized reference
library service. Design: `2026-12-23_design.md`; log: `LAB_NOTEBOOK.md`.

## Run

```bash
npm install                          # once (add npm_config_cache=/tmp/npm-cache on Bouchet)
INK_FILE_ROOTS=/path/to/figures npm run dev
```

Open http://localhost:5173 (port-forward from your laptop on Bouchet),
then drag-drop an SVG, or **Open path…** with an absolute path under
`INK_FILE_ROOTS` — the editor watches that file and refreshes in place
when R re-exports it. **Ctrl+S** saves back to the linked file.

## Scripts

- `npm run dev` / `npm run build` / `npm run preview` / `npm test`
- `node scripts/gen_stress.mjs` — regenerate the 20k-element fixture

## Status

M0 viewer + live file link: done. See `2026-12-23_design.md` for the
milestone list (selection/edits, resize, text, images, export/publish,
refs service).
