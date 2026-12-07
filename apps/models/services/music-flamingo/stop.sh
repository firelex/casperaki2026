#!/usr/bin/env bash
# Stops Music Flamingo on spark-fa14 (start.sh): Ctrl-C, then kill after 30 s; fails if the process or port 8196 is
# still there.
set -euo pipefail
SESSION=music-flamingo
PORT=8196
if ! tmux has-session -t "=$SESSION" 2>/dev/null; then echo "$SESSION is not running" >&2; exit 1; fi
tmux send-keys -t "=$SESSION:" C-c  # "=name:" (the session's pane): a bare "=name" is not a pane target
for _ in $(seq 1 30); do tmux has-session -t "=$SESSION" 2>/dev/null || break; sleep 1; done
tmux kill-session -t "=$SESSION" 2>/dev/null || true
sleep 2
if pgrep -f "harness.py.*--adapter music-flamingo" >/dev/null; then
  echo "the music-flamingo harness process is still running after stopping $SESSION" >&2; exit 1
fi
if ss -ltn | grep -q ":$PORT "; then echo "port $PORT is still open after stopping $SESSION" >&2; exit 1; fi
echo "$SESSION: stopped"
