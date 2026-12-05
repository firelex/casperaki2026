#!/usr/bin/env bash
# Starts Casperaki's song artwork model (Z-Image-Turbo, the serving harness's z-image adapter) on spark-fa14, in the
# tmux session `casperaki-artwork`, on port 16518 for the whole network (datigator's brain calls it: ARTWORK_SERVICE_URL
# in ~/.config/casperaki/brain.env). Returns at once; the model answers http://spark-fa14:16518/health once loaded
# (the first start installs its venv and downloads the weights, about 20 GB, to ~/models).
# The checkout: ~/apps/casperaki on the Spark, fetched from datigator (git fetch; the Spark has no GitHub access).
set -euo pipefail
SESSION=casperaki-artwork
PORT=16518
SERVING="$HOME/apps/casperaki/apps/models/services/_serving"
LOG="$HOME/apps/casperaki/apps/models/services/z-image.log"
if tmux has-session -t "=$SESSION" 2>/dev/null; then echo "$SESSION is already running" >&2; exit 1; fi
tmux new-session -d -s "$SESSION" "cd $SERVING && exec python3 harness.py --adapter z-image --port $PORT --host 0.0.0.0 --models-dir \$HOME/models 2>&1 | tee -a $LOG"
echo "$SESSION: started (log $LOG)"
