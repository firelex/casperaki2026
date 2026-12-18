#!/usr/bin/env bash
# Starts Casperaki's services on datigator, each in its own tmux session. A session that already
# exists is left alone, so running this twice is harmless. Run at boot by the @reboot crontab line
# (see docs/66-deployment.md). Sessions are named exactly (-t =name).
#
#   casperaki-auth   open_teamsuzie platform auth (OIDC issuer, shared-auth), port 16505
#   casperaki-brain  brain: /api + the built web app, port 16500
#   svc-hum          hum transcription model service (hum to song), port 16510
#   svc-amt          melody completion model service (hum to song), port 16511
#   svc-vocals       sing and transcribe model service (SoulX-Singer, BS-RoFormer; models load per job), port 16514
#   svc-artwork      song artwork image service (Z-Image-Turbo), port 16513
#   svc-ace          add one instrument part to a song (ACE-Step 1.5 lego, ace-layer adapter), port 16515
#   svc-speech       spoken lines in described voices and singers' speaking voices (Breeze TTS 2), port 16516
#   svc-avatars      realistic avatars built in Blender (MakeHuman; avatar-builder adapter), port 16517
#   tunnel-ace-music ssh tunnel to ACE Music Flash on the Spark (New song's Creativity "AI"), port 16519
#
# At boot the Windows task "Start WSL at boot" starts WSL; systemd starts cron, whose @reboot line runs this
# (crontab: @reboot $HOME/apps/casperaki/deploy/datigator/start.sh >> $HOME/casperaki-data/boot.log 2>&1).
# The Cloudflare tunnel and gateway that serve casperaki.com are started by ~/bin/start-services.sh (firelex/gateway).
#
# With session names as arguments (start.sh svc-hum svc-amt) it starts only those: this is how the gateway's
# models page starts one model service. Then a name that is not a session of this script, or one that is
# already running, is an error (exit 1).
#
# Configuration and secrets live outside the repos in ~/.config/casperaki (auth/.env, brain.env);
# data in ~/casperaki-data. Postgres for auth is the docker container casperaki-pg (restarts itself).
set -uo pipefail
export PATH=$HOME/.local/bin:$PATH
CONF=$HOME/.config/casperaki
DATA=$HOME/casperaki-data
TS=$HOME/apps/open_teamsuzie
CA=$HOME/apps/casperaki
mkdir -p "$DATA"
ONLY=" $* "  # the sessions asked for by name; "  " when none, which means all of them
KNOWN=""
FAILED=0
start() { # start <session> <command>
  KNOWN="$KNOWN $1 "
  if [ $# -ne 2 ]; then echo "start: needs a session and a command" >&2; exit 2; fi
  if [ "$ONLY" != "  " ] && [[ $ONLY != *" $1 "* ]]; then return 0; fi
  if tmux has-session -t "=$1" 2>/dev/null; then
    echo "$1: already running"
    if [ "$ONLY" != "  " ]; then FAILED=1; fi
  elif tmux new-session -d -s "$1" "$2"; then echo "$1: started"
  else echo "$1: tmux could not start it" >&2; FAILED=1; fi
}
echo "=== $(date '+%F %T') casperaki start"
# At boot Docker may still be starting: wait for it (5 minutes at most), then fail loudly.
timeout 300 bash -c 'until docker info >/dev/null 2>&1; do sleep 3; done' || { echo "docker is not running after 5 minutes" >&2; exit 1; }
docker start casperaki-pg >/dev/null 2>&1 || { echo "casperaki-pg: docker container would not start" >&2; exit 1; }
# The auth service runs from source (tsx): its tsc build does not copy src/migrations into dist/,
# so the built server would skip its migrations (and never create the oidc_models table).
start casperaki-auth "cd $CONF/auth && exec $TS/apps/platform/auth/node_modules/.bin/tsx $TS/apps/platform/auth/src/bootstrap.ts 2>&1 | tee -a $CONF/auth/serve.log"
start casperaki-brain "cd $CA/apps/brain && set -a && . $CONF/brain.env && set +a && exec node_modules/.bin/tsx src/index.ts 2>&1 | tee -a $DATA/brain.log"
# Model services for hum to song (apps/models/services/_serving harness; GPU).
SERVING=$CA/apps/models/services/_serving
start svc-hum "cd $SERVING && exec python3 harness.py --adapter hum --port 16510 2>&1 | tee -a run/svc-hum.log"
start svc-amt "cd $SERVING && exec python3 harness.py --adapter amt --port 16511 2>&1 | tee -a run/svc-amt.log"
# Song artwork (apps/brain/src/artwork; brain.env ARTWORK_SERVICE_URL + BRAIN_ARTWORK_DIR).
start svc-artwork "cd $SERVING && exec python3 harness.py --adapter z-image --port 16513 --models-dir /mnt/d/casperaki-models 2>&1 | tee -a run/svc-artwork.log"
# Sing and transcribe (vocals adapter; own venv at apps/models/services/vocals/.venv).
start svc-vocals "cd $SERVING && exec python3 harness.py --adapter vocals --port 16514 2>&1 | tee -a run/svc-vocals.log"
# Add ACE layer (ace-layer adapter: ACE-Step 1.5 base model, lego; runs in ACE-Step's venv at apps/models/services/ace-step/.venv).
start svc-ace "cd $SERVING && exec python3 harness.py --adapter ace-layer --port 16515 --models-dir /mnt/d/casperaki-models 2>&1 | tee -a run/svc-ace.log"
# Speech (speech adapter: Breeze TTS 2, its code, weights and venv in ~/breeze-tts-2; brain.env SPEECH_SERVICE_URL).
start svc-speech "cd $SERVING && exec python3 harness.py --adapter speech --port 16516 2>&1 | tee -a run/svc-speech.log"
# Realistic avatars (avatar-builder adapter: Blender + MakeHuman in ~/apps/blender; brain.env AVATAR_BUILDER_URL, AVATAR_LIBRARY_FILE).
start svc-avatars "cd $SERVING && BLENDER_BIN=$HOME/apps/blender/blender-4.5.17-linux-x64/blender exec python3 harness.py --adapter avatar-builder --port 16517 2>&1 | tee -a run/svc-avatars.log"
# The AI songwriter: ACE Music Flash runs on the Spark (spark-fa14, port 23765) and answers only to a loopback host, so
# the brain reaches it through this tunnel (brain.env ACE_MUSIC_URL=http://127.0.0.1:16519). ssh exits when the link
# drops; the loop opens it again.
start tunnel-ace-music "while true; do ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:16519:127.0.0.1:23765 spark; echo \"\$(date '+%F %T') tunnel closed (exit \$?); reopening in 5 s\"; sleep 5; done 2>&1 | tee -a $DATA/tunnel-ace-music.log"
for name in $ONLY; do
  if [[ $KNOWN != *" $name "* ]]; then echo "$name: not a session this script starts" >&2; FAILED=1; fi
done
exit $FAILED
