#!/bin/bash
# Usage: flashhead.sh <lite|pro> <audio_16k_mono.wav> <out.mp4>
# Makes Deejay One's talking face from a stretch of the narration track with SoulX-FlashHead (one process per stretch:
# face.ts renderFace cuts the track into windows of at most a minute, since FlashHead keeps every frame in memory).
# The portrait is the avatar picture scaled to 512 px. The Hugging Face token is read from its file here and never
# printed. Fails loudly if FlashHead exits non-zero or writes no file.
set -euo pipefail
[ "$#" -eq 3 ] || { echo "usage: flashhead.sh <lite|pro> <audio_16k_mono.wav> <out.mp4>" >&2; exit 2; }
MODEL_TYPE=$1
AUDIO=$(realpath "$2")
OUT=$(realpath -m "$3")
AVATAR=/home/roli79/casperaki-data/producer/face/host-portrait.png  # the casting show host, cropped from ~/casperaki-data/videos/h3-casting/jordan_model_card.png (owner 2026-12-15)
TOKEN_FILE=$HOME/.cache/huggingface/token
[ -f "$AVATAR" ] || { echo "flashhead.sh: the avatar picture $AVATAR is missing" >&2; exit 1; }
[ -f "$AUDIO" ] || { echo "flashhead.sh: the audio $AUDIO is missing" >&2; exit 1; }
[ -f "$TOKEN_FILE" ] || { echo "flashhead.sh: the Hugging Face token file $TOKEN_FILE is missing" >&2; exit 1; }
mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
ffmpeg -v error -y -i "$AVATAR" -vf scale=512:512:flags=lanczos "$WORK/portrait_512.png"
cd /mnt/d/apps/soulx-avatar
HF_TOKEN=$(cat "$TOKEN_FILE")
export HF_TOKEN
CUDA_VISIBLE_DEVICES=0 /home/roli79/.venvs/soulx-avatar/bin/python generate_video.py \
  --ckpt_dir models/SoulX-FlashHead-1_3B --wav2vec_dir models/wav2vec2-base-960h \
  --model_type "$MODEL_TYPE" --cond_image "$WORK/portrait_512.png" \
  --audio_path "$AUDIO" --audio_encode_mode stream --save_file "$OUT"
[ -s "$OUT" ] || { echo "flashhead.sh: FlashHead wrote no file at $OUT" >&2; exit 1; }
echo "WALL $SECONDS s"
