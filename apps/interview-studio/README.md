# Interview studio (Marbox)

Live, full-duplex voice interviews with Casperaki's AI singer Marbox, turned into a side-by-side podcast video: the
host's real camera on one side, Marbox rendered by MiniMax-H3 on the other, lip-synced to the voice she spoke with.

## Pieces

| Where | What |
| --- | --- |
| Mac: `studio_server.py` | serves the interview page on http://localhost:8091, keeps takes in `~/Movies/marbox-studio/`, runs the pipeline |
| Mac: `studio/index.html` | the interview page: persona, voice, noise gate, headphones mode, recording, "Make video" |
| Mac: `mac/her_words.py` | her words with their times (faster-whisper), run through `uv` |
| RTX: `rtx/make_episode.py` | one take in, `episode.mp4` out: H3 shots on casdgx01, then `rtx/compose.py` |
| RTX: Sophon server | `~/apps/sophon-realtime/flash`, tmux `sophon`, port 8000 (see below) |

Data stays out of git: takes on the Mac in `~/Movies/marbox-studio/`, on the RTX in
`~/casperaki-data/videos/h3-marbox-interview/takes/`; her studio still in that folder's `stills/studio.png`.

## Running an interview

1. On the RTX, the voice model must be up: `ssh -t roli79@datigator tmux attach -t sophon`
   (start: `cd ~/apps/sophon-realtime/flash && CONFIG=sophon_4b_rtx_shared.yaml MPS=0 GPU=0 PORT=8000 bash start.sh`).
2. On the Mac, the tunnel to it: `ssh -N -L 8000:127.0.0.1:8000 roli79@datigator`.
3. On the Mac, in `apps/interview-studio` of the Casperaki clone: `python3 studio_server.py`, then open http://localhost:8091.
4. Start the interview with headphones, talk, hang up: the take is saved. Press **Make video**: about 20 minutes later
   the episode plays on the page and a copy is in `~/Downloads`.

This folder lives in the Casperaki repo (`apps/interview-studio`). Its RTX scripts run from Casperaki's master copy on the
RTX (`~/apps/casperaki`); on the Mac, run `studio_server.py` from the Mac clone after `git pull`.

Tests: `python3 -m unittest discover -s tests` (shot cutting).

## The pipeline behind "Make video"

1. **clean** the host's voice: DeepFilterNet3, then high-pass, presence boost, compression, loudness to -16 LUFS.
2. **words**: her words and times from her voice track.
3. **send** the take to the RTX.
4. **render** on the RTX: her side cut into shots of at most 15 s at gaps between her words, each rendered by
   MiniMax-H3 from her studio still with her voice and exact words (needs `H3_ENCODER_URL`); then the layout:
   title card over "The Grand Entrance", the two panels with name tags and a border round whoever speaks,
   "Poised and Ready" low underneath, an end card over the casting outro.
5. **fetch** the episode back to the Mac.
