#!/usr/bin/env bash
# Ink launcher — run on any Bouchet node (OOD shell, JupyterLab terminal,
# or an sbatch --wrap). Starts the editor server in the background and
# prints the browser URL; the tab may close afterwards, the server stays.
#
#   ./start.sh                    start (background); prints the OOD URL
#   ./start.sh FIG.svg [FIG2.svg …]  ...and open them all as tabs in one URL
#   ./start.sh DIR [FILE …]       DIR (an existing folder) becomes the ONLY
#                                 folder Ink can open/save (plus its inkwell
#                                 data folder); files after it may be named
#                                 relative to it:
#     ./start.sh ~/repos/inkwell il4/il4.md figure/001_spider.svg
#   ./start.sh status             is it running?
#   ./start.sh stop               stop it
#   ./start.sh --fg               foreground (Ctrl+C stops)
#   ./start.sh --host H           OOD node hostname (default: hostname -f)
#   ./start.sh --jupyter PFX      serve through JupyterLab server-proxy,
#                                 PFX = your JupyterLab URL up to /lab
# Env: PORT (default 5173), INK_FILE_ROOTS, INK_INKWELL (see scripts/run-ink.sh).
#
# Restarting from a coding-agent session — pin the node, or the URL changes
# under the open tab every time (the OOD URL carries the hostname). Use
# `hostname -s`: Slurm node names are short, and the FQDN fails with
# "Invalid node name specified". --fg matters: an srun step (or a backgrounded
# start inside one) is killed when the step exits, so the job's own process
# must be the server.
#   sbatch -p day -w "$(hostname -s)" -c 1 --mem=2G -t 1-00:00:00 \
#     --output="$PWD/.ink-server-sbatch.out" --wrap="cd $PWD && ./start.sh --fg"
# Never run it *inside* the agent container: the repo bind there is read-only,
# so saving a file fails with EROFS. A Slurm job runs outside that sandbox.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-5173}"
PIDFILE=".ink-server.pid"
LOG=".ink-server.log"

running() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

FG=0 HOST="" JPREFIX=""
DATA_DIR=""   # first positional arg, if it is a directory: extra file-API root
OPENFILES=()
while [ $# -gt 0 ]; do
  case "$1" in
    stop)
      if running; then
        kill -- "-$(cat "$PIDFILE")" 2>/dev/null || kill "$(cat "$PIDFILE")" 2>/dev/null || true
        echo "Ink stopped."
      else
        echo "Ink not running."
      fi
      rm -f "$PIDFILE"; exit 0 ;;
    status)
      # The pidfile only covers a backgrounded start, so also ask the port —
      # both addresses, because a coding-agent container has its own network
      # namespace and reaches the node's server only by FQDN, never localhost.
      if ! running \
        && ! curl -sf -o /dev/null "http://localhost:$PORT/" \
        && ! curl -sf -o /dev/null "http://$(hostname -f):$PORT/"; then
        echo "not running"; exit 0
      fi
      PID="$(cat "$PIDFILE" 2>/dev/null || true)"
      echo "running${PID:+ (pid $PID)}; log: $(pwd)/$LOG"
      if [ -f .ink-server.url ]; then
        echo "  $(cat .ink-server.url)?v=$(date +%s)" # ?v= busts stale caches
      fi
      exit 0 ;;
    --fg) FG=1; shift ;;
    --host) HOST="$2"; shift 2 ;;
    --jupyter) JPREFIX="$2"; shift 2 ;;
    -h|--help) sed -n '2,/^# Env/p' "$0"; exit 0 ;;
    *)
      if [ "${1#-}" = "$1" ]; then
        if [ -z "$DATA_DIR" ] && [ -d "$1" ]; then
          DATA_DIR="$(realpath "$1")"
        else
          OPENFILES+=("$1")
        fi
        shift
      else echo "unknown argument: $1 (see ./start.sh --help)"; exit 1; fi ;;
  esac
done

if running; then
  echo "Already running (pid $(cat "$PIDFILE")). Use ./start.sh stop first."
  exit 1
fi

if [ -n "$JPREFIX" ]; then
  BASE="${JPREFIX%/}/proxy/$PORT"
else
  HOST="${HOST:-$(hostname -f)}"
  # OOD's /node/ URLs use the mghpcc FQDN; map it if the local hostname differs.
  case "$HOST" in
    *mghpcc.ycrc.yale.edu) : ;;
    *) alt="$(getent hosts "$(hostname)" 2>/dev/null | awk '{print $2}' \
         | grep -m1 'mghpcc\.ycrc\.yale\.edu' || true)"
       [ -n "$alt" ] && HOST="$alt" ;;
  esac
  BASE="/node/$HOST/$PORT"
fi
URL="https://ood-bouchet.ycrc.yale.edu$BASE/"
# the live link, for `./start.sh status` and for anyone (or any agent) asking
# "what is the URL" — the node is in it, so it is only true while this server
# lives. Gitignored, and rewritten on every start.
printf '%s\n' "$URL" > .ink-server.url
encode() { printf '%s' "$1" | sed -e 's/%/%25/g' -e 's/ /%20/g'; }

# the folder named on the command line: the ONLY thing Ink can open or save
# (plus its inkwell data folder), and the anchor for the relative file names
# below. Without a folder the app keeps the wide roots (repo + INK_FILE_ROOTS).
[ -n "$DATA_DIR" ] && export INK_ROOTS_ONLY="$DATA_DIR"
export INK_BASE="$BASE" PORT
# &v= busts stale browser caches (index.html keeps pointing at old hashed JS).
CACHEBUST="v=$(date +%s)"
if [ ${#OPENFILES[@]} -gt 0 ]; then
  # The list goes to a file the server serves (/ink-api/launch), NOT into the
  # URL: a long URL wraps in the terminal and a click then only carries the
  # first line. The bare ?open is short enough to stay one clickable piece.
  mkdir -p .ink-build
  LIST=""
  for f in "${OPENFILES[@]}"; do
    # a relative name is relative to the folder given on the command line
    [ "${f#/}" = "$f" ] && f="${DATA_DIR:+$DATA_DIR/}$f"
    esc="$(realpath -m "$f" | sed 's/\\/\\\\/g; s/"/\\"/g')"
    LIST="${LIST:+$LIST,}\"$esc\""
  done
  printf '[%s]\n' "$LIST" > .ink-build/launch.json
  echo "Browser URL (every file opens as a tab in the one editor):"
  echo "  $URL?open&$CACHEBUST"
elif [ -f .ink-build/launch.json ]; then
  rm .ink-build/launch.json # a stale list must not resurrect files on an old ?open link
  echo "Browser URL: $URL?$CACHEBUST"
fi

if [ "$FG" = 1 ]; then
  exec bash scripts/run-ink.sh
fi

setsid bash scripts/run-ink.sh >"$LOG" 2>&1 &
echo $! > "$PIDFILE"
for _ in $(seq 1 90); do
  if curl -sf -o /dev/null "http://localhost:$PORT$BASE/"; then
    echo "Serving (pid $(cat "$PIDFILE")). Log: $(pwd)/$LOG"
    exit 0
  fi
  running || { echo "Failed to start — last log lines:"; tail -5 "$LOG"; rm -f "$PIDFILE"; exit 1; }
  sleep 1
done
echo "Started (pid $(cat "$PIDFILE")) but not answering after 90 s — check $LOG"
