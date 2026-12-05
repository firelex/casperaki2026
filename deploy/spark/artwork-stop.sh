#!/usr/bin/env bash
# Stops the song artwork model on spark-fa14 (artwork-start.sh): Ctrl-C, then kill after 30 s; fails if it is still there.
set -euo pipefail
SESSION=casperaki-artwork
PORT=16518
if ! tmux has-session -t "=$SESSION" 2>/dev/null; then echo "$SESSION is not running" >&2; exit 1; fi
tmux send-keys -t "=$SESSION" C-c
for _ in $(seq 1 30); do tmux has-session -t "=$SESSION" 2>/dev/null || break; sleep 1; done
tmux kill-session -t "=$SESSION" 2>/dev/null || true
sleep 1
if ss -ltn | grep -q ":$PORT "; then echo "port $PORT is still open after stopping $SESSION" >&2; exit 1; fi
echo "$SESSION: stopped"
