#!/usr/bin/env bash
# Starts Music Flamingo (the serving harness's music-flamingo adapter: written notes about a song's audio) on spark-fa14,
# in the tmux session `music-flamingo`, on port 8196 for the whole network. Returns at once; the model answers
# http://spark-fa14:8196/health only once it is loaded (the first start creates the venv next to this script and
# downloads the weights, about 16.5 GB, to ~/models). Log: music-flamingo.log next to this script.
# The checkout: ~/apps/casperaki on the Spark, fetched from datigator (git fetch; the Spark has no GitHub access).
set -euo pipefail
SESSION=music-flamingo
PORT=8196
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVING="$HERE/../_serving"
LOG="$HERE/music-flamingo.log"
if tmux has-session -t "=$SESSION" 2>/dev/null; then echo "$SESSION is already running" >&2; exit 1; fi
if ss -ltn | grep -q ":$PORT "; then echo "port $PORT is already in use" >&2; exit 1; fi
tmux new-session -d -s "$SESSION" "cd '$SERVING' && exec /usr/bin/python3 harness.py --adapter music-flamingo --port $PORT --host 0.0.0.0 --models-dir \$HOME/models 2>&1 | tee -a '$LOG'"
echo "$SESSION: started (log $LOG)"
