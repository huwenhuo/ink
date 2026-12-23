#!/usr/bin/env bash
#SBATCH -p devel
#SBATCH -c 1
#SBATCH --mem=2G
#SBATCH --time=8:00:00
#SBATCH -o /home/wh523/repos/ink/output/ink-job-%j.log
#
# Ink as a standalone service (the JupyterLab analogy): this runs the editor
# in its OWN Slurm job, independent of any agent session or browser tab —
# it lives until the walltime or until you scancel it.
#
#   mkdir -p ~/repos/ink/output
#   sbatch ~/repos/ink/scripts/ink-job.sbatch
#   squeue -u $USER                      # wait for RING, note the NODELISTS
#   # URL (replace <node>):
#   https://ood-bouchet.ycrc.yale.edu/node/<node>.mghpcc.ycrc.yale.edu/5174/
#
# When the 8 h limit hits, the job resubmits itself — the one difference vs
# Jupyter is that the node, and therefore the URL, may change each cycle;
# `squeue -u $USER` tells you the current node.
# To stop for good:  touch ~/repos/ink/.ink-stop && scancel <jobid>
set -euo pipefail
cd /home/wh523/repos/ink

export PORT=5174
# INK_BASE must be computed on the job's node (the OOD URL embeds the host):
export INK_BASE="/node/$(hostname -f)/$PORT"

bash scripts/run-ink.sh &
INK=$!

# keep the service alive across devel walltimes (drop this block if you
# prefer a fixed end time)
resubmit() {
  [ -f .ink-stop ] || sbatch "$HOME/repos/ink/scripts/ink-job.sbatch"
}
trap resubmit EXIT
wait "$INK"
