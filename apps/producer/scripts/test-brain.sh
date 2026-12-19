#!/usr/bin/env bash
# A test brain for the producer's live tests (pnpm -C apps/producer test:live), from this checkout: port 16599, demo
# login, the web app built here, and a copy of the live songs database (taken with sqlite's backup API, so it is
# consistent while the live brain writes). Every folder it writes is its own under ~/casperaki-data/producer-test
# (database, auth, renders, playback, task files, takes, artwork, sample cache), so neither brain's storage clean-up
# (apps/brain/src/retention.ts) can delete the other's files: start copies the live takes and transcoded samples in as hard links (no extra
# space; a take is never changed in place). It reads the live sample library and model services, and uses the live
# checkout's render programs (this checkout does not build them). The live brain (16500) and its folders are never
# written.
#
#   scripts/test-brain.sh start   builds the web app, copies the database, starts the brain in tmux `producer-test-brain`
#   scripts/test-brain.sh stop    stops it
#
# The producer routes (/api/producer/*) need the producer's secret: start makes it once, in $DATA/producer-secret (mode
# 600, never in git), and the brain reads it from there; the producer reads the same file (PRODUCER_SECRET_FILE).
#
# Then: PRODUCER_BRAIN_URL=http://localhost:16599 PRODUCER_SECRET_FILE=~/casperaki-data/producer-test/producer-secret \
#   PRODUCER_CHROME=… PRODUCER_OUT_DIR=… pnpm -C apps/producer test:live
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DATA="$HOME/casperaki-data/producer-test"
LIVE="$HOME/apps/casperaki"
SECRET_FILE="$DATA/producer-secret"
SESSION=producer-test-brain
PORT=16599

case "${1:-}" in
  start)
    if tmux has-session -t "$SESSION" 2>/dev/null; then echo "tmux session $SESSION is already running" >&2; exit 1; fi
    # The web build needs the WASM engine (git-ignored build output, made with emscripten). This checkout does not build
    # it: it takes the live checkout's, and only when the engine's source is the same in both.
    for f in engine-render.wasm engine-resolve.js engine-resolve.wasm lame.wasm; do
      if [ ! -f "$REPO/apps/web/public/wasm/$f" ]; then
        if ! git -C "$REPO" diff --quiet "$(git -C "$LIVE" rev-parse HEAD)" HEAD -- apps/web/wasm || [ -n "$(git -C "$LIVE" status --porcelain -- apps/web/wasm)" ]; then
          echo "apps/web/public/wasm/$f is missing and the engine source differs from the live checkout: build it (apps/web/wasm/engine/build-wasm.sh)" >&2
          exit 1
        fi
        cp "$LIVE/apps/web/public/wasm/$f" "$REPO/apps/web/public/wasm/$f"
      fi
    done
    pnpm -C "$REPO/apps/web" build
    mkdir -p "$DATA"
    rm -f "$DATA/songs.sqlite" "$DATA/songs.sqlite-wal" "$DATA/songs.sqlite-shm"
    python3 -c "import sqlite3, sys; src = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True); dst = sqlite3.connect(sys.argv[2]); src.backup(dst); dst.close(); src.close()" \
      "$HOME/casperaki-data/songs.sqlite" "$DATA/songs.sqlite"
    # The takes the copied songs play: hard links to the live ones (same disk, no extra space).
    mkdir -p "$DATA/vocal-takes"
    cp -al -n "$HOME/casperaki-data/vocal-takes/." "$DATA/vocal-takes/"
    # The transcoded samples likewise (written once per sample id, never changed): slow to make again.
    mkdir -p "$DATA/sample-cache"
    cp -al -n "$HOME/casperaki-data/sample-cache/." "$DATA/sample-cache/"
    if [ ! -f "$SECRET_FILE" ]; then
      (umask 077; openssl rand -hex 32 > "$SECRET_FILE")
      echo "made the producer secret in $SECRET_FILE"
    fi
    tmux new-session -d -s "$SESSION" "$REPO/apps/producer/scripts/test-brain.sh run 2>&1 | tee $DATA/brain.log"
    for _ in $(seq 1 120); do
      if curl -sf "http://localhost:$PORT/healthz" >/dev/null; then echo "test brain up on http://localhost:$PORT"; exit 0; fi
      sleep 1
    done
    echo "the test brain did not answer on port $PORT within 120 s; see $DATA/brain.log" >&2
    exit 1
    ;;
  run)
    set -a
    # shellcheck disable=SC1091
    source "$HOME/.config/casperaki/brain.env"
    set +a
    unset OIDC_ISSUER_URL OIDC_CLIENT_ID OIDC_CLIENT_SECRET OIDC_REDIRECT_URI OIDC_RESOURCE
    export BRAIN_PORT=$PORT WEB_ORIGIN="http://localhost:$PORT" BRAIN_DEMO_LOGIN=1
    export BRAIN_SONGS_DB_PATH="$DATA/songs.sqlite" BRAIN_WEB_DIST_DIR="$REPO/apps/web/dist"
    export BRAIN_PRODUCER_SECRET_FILE="$SECRET_FILE"
    export BRAIN_AUTH_DB_PATH="$DATA/auth.sqlite" BRAIN_RENDERS_DIR="$DATA/renders" BRAIN_PLAYBACK_DIR="$DATA/playback"
    export BRAIN_TASK_FILES_DIR="$DATA/task-files" BRAIN_VOCAL_TAKES_DIR="$DATA/vocal-takes" BRAIN_ARTWORK_DIR="$DATA/artwork"
    export BRAIN_SAMPLE_CACHE_DIR="$DATA/sample-cache"
    mkdir -p "$DATA/renders" "$DATA/playback" "$DATA/task-files" "$DATA/vocal-takes" "$DATA/artwork" "$DATA/sample-cache"
    export BRAIN_RENDER_BIN="$LIVE/apps/web/wasm/engine/build/casperaki_render" BRAIN_MASTERING_BIN="$LIVE/apps/web/wasm/engine/build/casperaki_master"
    exec pnpm -C "$REPO/apps/brain" start
    ;;
  stop)
    tmux kill-session -t "$SESSION"
    ;;
  *)
    echo "usage: $0 start|stop" >&2
    exit 2
    ;;
esac
