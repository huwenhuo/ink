# Ink

Modular browser-based SVG plot editor — an Inkscape-lite for figures
exported from R/ggplot2 and matplotlib, plus a lab-centralized reference
library service. Design: `2026-12-23_design.md`; log: `LAB_NOTEBOOK.md`.

## Run

On Bouchet (recommended):

```bash
scripts/run-ink.sh                       # builds if needed, serves :5173
# keep it alive beyond a shell:
sbatch -p devel -c 1 --mem=2G --time=8:00:00 --wrap scripts/run-ink.sh
```

From your laptop, port-forward to whatever node runs it
(`squeue`/`scontrol` to find the node):

```bash
ssh -L 5173:<node>.mghpcc.ycrc.yale.edu:5173 <netid>@bouchet-login.ycrc.yale.edu
```

then open http://localhost:5173.

Development mode (hot reload): `npm run dev -- --host`
(on the agent container add `npm_config_cache=/tmp/npm-cache` to installs).

Then: drag-drop an SVG, or **Open path…** with an absolute path under
`INK_FILE_ROOTS` — the editor watches that file and refreshes in place
when R re-exports it. **Ctrl+S** saves back to the linked file. Press
**`** to focus the command bar; `help` lists commands.

## Scripts

- `npm run dev` / `npm run build` / `npm run preview` / `npm test`
- `node scripts/gen_stress.mjs` — regenerate the 20k-element fixture

## Status

M0 viewer + live file link: done. See `2026-12-23_design.md` for the
milestone list (selection/edits, resize, text, images, export/publish,
refs service).
