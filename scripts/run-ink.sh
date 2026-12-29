#!/usr/bin/env bash
# Start Ink on Bouchet (outside the agent container): build if needed,
# serve the production bundle with the file API on port 5173.
#
#   ssh -L 5173:<node>:5173 <login>   # from your laptop, then open http://localhost:5173
#
# No SSH key? Run this from a terminal on the node (OOD shell / JupyterLab)
# with the OOD path prefix, then open that same URL in the browser:
#   INK_BASE=/node/$(hostname -f)/5173 bash scripts/run-ink.sh
#   -> https://ood-bouchet.ycrc.yale.edu/node/<host>/5173/
# (Jupyter server-proxy fallback: INK_BASE=<jupyter-prefix>/proxy/5173)
# See docs/jupyter-proxy.md.
#
# For a session that outlives a devel shell, sbatch this:
#   sbatch -p devel -c 1 --mem=2G --time=8:00:00 --wrap scripts/run-ink.sh
set -euo pipefail
cd "$(dirname "$0")/.."

module reset
module load nodejs/22.23.4-GCCcore-13.3.0
# $$ writing assistant (plugins/ink-ask.ts) reads OPENAI_BASE_URL/KEY from
# this module; Ink still starts without it (the assistant reports "off").
module load ycrc-llm 2>/dev/null || echo "note: ycrc-llm not loaded — \$\$ assistant off"

# Roots the /ink-api file bridge may read (Open path…, live reload).
# When ./start.sh DIR … sets INK_ROOTS_ONLY, these defaults are ignored
# entirely (plugins/ink-paths.ts) and the app sees only that folder + inkwell.
export INK_FILE_ROOTS="${INK_FILE_ROOTS:-/nfs/roberts/project/pi_das75/wh523:/nfs/roberts/scratch/pi_das75/wh523:/home/$(whoami)/repos}"
# The inkwell (data folder: refs + doc + figure) may live outside the git
# tree; INK_INKWELL names it. Default: the checkout's own inkwell, else
# ~/repos/inkwell (the moved-outside layout). The server (plugins/ink-paths.ts)
# resolves the same way, so `npm run dev` needs no env at all.
if [ -z "${INK_INKWELL:-}" ]; then
  if [ ! -e "$PWD/inkwell" ] && [ -d "$HOME/repos/inkwell" ]; then
    INK_INKWELL="$HOME/repos/inkwell"
  else
    INK_INKWELL="$PWD/inkwell"
  fi
fi
export INK_INKWELL
# One canonical library. Without this the clip endpoint (and the 📚 default) fall
# back to <first INK_FILE_ROOTS>/inkwell/refs/library.bib, which does not exist —
# and the clipper *creates* what is missing, so the first clip starts a second
# library nobody reads.
export INK_BIB_PATH="${INK_BIB_PATH:-$INK_INKWELL/refs/library.bib}"

[ -d node_modules ] || npm install --no-audit --no-fund
# INK_SERVE=dev runs the vite dev server on the sources instead of a build:
# an edit on disk is what the browser loads next reload, with no rebuild (and
# no stale-bundle debugging) in between. Slower first load; same URL.
DEV="${INK_SERVE:-preview}"
# The base path is baked into dist at build time — rebuild for proxy mode.
if [ "$DEV" != dev ] && { [ -n "${INK_BASE:-}" ] || [ ! -d dist ]; }; then npm run build; fi

echo "Ink serving on port ${PORT:-5173} (host: $(hostname -f))."
if [ -n "${INK_BASE:-}" ]; then
  echo "Jupyter proxy URL: <your-jupyter-host>${INK_BASE%/}/"
fi
# --bypass-lock: vite's per-project lock would block a second instance even
# on another port; start.sh's pidfile is our own guard.
if [ "$DEV" = dev ]; then
  echo "serving sources (vite dev) — a reload picks up every edit on disk."
  exec npx vite --host --port "${PORT:-5173}" --bypass-lock
fi
exec npx vite preview --host --port "${PORT:-5173}" --bypass-lock
