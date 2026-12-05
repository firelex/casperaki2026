#!/usr/bin/env bash
# A second brain from this checkout for making songs to listen to before anything is deployed: port 16599, demo login, its
# own data under ~/casperaki-data/melody-listening (the live databases are never opened). It uses the running model
# services and the render programs of the live checkout.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$HOME/casperaki-data/melody-listening"
LIVE="$HOME/apps/casperaki"
set -a
# shellcheck disable=SC1091
source "$HOME/.config/casperaki/brain.env"
set +a
unset OIDC_ISSUER_URL OIDC_CLIENT_ID OIDC_CLIENT_SECRET OIDC_REDIRECT_URI OIDC_RESOURCE BRAIN_WEB_DIST_DIR ARTWORK_SERVICE_URL BRAIN_ARTWORK_DIR
export NODE_ENV=development BRAIN_PORT=16599 BRAIN_HOST=127.0.0.1 WEB_ORIGIN=http://127.0.0.1:16599 BRAIN_DEMO_LOGIN=1
export BRAIN_SONGS_DB_PATH="$DATA/songs.sqlite" BRAIN_AUTH_DB_PATH="$DATA/auth.sqlite"
export BRAIN_MELODY_EDITS_PATH="$REPO/packages/arrangement/data/vocals/melody-edits.json"
for name in RENDERS PLAYBACK HUM_LAB VOCAL_TAKES TASK_FILES SINGERS_DATA; do
  dir="$DATA/$(tr 'A-Z_' 'a-z-' <<<"$name")"
  mkdir -p "$dir"
  export "BRAIN_${name}_DIR=$dir"
done
export BRAIN_RENDER_BIN="$LIVE/apps/web/wasm/engine/build/casperaki_render" BRAIN_MASTERING_BIN="$LIVE/apps/web/wasm/engine/build/casperaki_master"
cd "$REPO/apps/brain"
exec ./node_modules/.bin/tsx src/index.ts
