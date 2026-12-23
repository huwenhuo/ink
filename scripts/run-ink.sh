#!/usr/bin/env bash
# Start Ink on Bouchet (outside the agent container): build if needed,
# serve the production bundle with the file API on port 5173.
#
#   ssh -L 5173:<node>:5173 <login>   # from your laptop, then open http://localhost:5173
#
# For a session that outlives a devel shell, sbatch this:
#   sbatch -p devel -c 1 --mem=2G --time=8:00:00 --wrap scripts/run-ink.sh
set -euo pipefail
cd "$(dirname "$0")/.."

module reset
module load nodejs/22.23.4-GCCcore-13.3.0

# Roots the /ink-api file bridge may read (Open path…, live reload).
export INK_FILE_ROOTS="${INK_FILE_ROOTS:-/nfs/roberts/project/pi_das75/wh523:/nfs/roberts/scratch/pi_das75/wh523:/home/$(whoami)/repos}"

[ -d node_modules ] || npm install --no-audit --no-fund
[ -d dist ] || npm run build

exec npx vite preview --host --port "${PORT:-5173}"
