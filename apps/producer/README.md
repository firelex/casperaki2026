# The AI producer

Deejay One, an AI producer, makes or rebuilds a song in the real Studio web page by real clicks, narrating as it goes.
The session is recorded (screen and the page's sound) and cut into an episode for YouTube. Nothing is faked: every
change to the song is made by clicking the Studio's own controls, and each click path is checked against the brain's dry
run of the same tool.

## Settings

All four are required; a missing one is an error naming it.

| Variable | What |
| --- | --- |
| `PRODUCER_BRAIN_URL` | The brain that serves the Studio. Episodes that follow a route use the test brain, `http://localhost:16599`. |
| `PRODUCER_CHROME` | The Chromium the Studio runs in, e.g. `~/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome`. |
| `PRODUCER_OUT_DIR` | Where episode folders go (`<date>-<slug>/`), e.g. `~/casperaki-data/producer`. |
| `PRODUCER_SECRET_FILE` | The file holding the brain's producer secret (the same file the brain reads; see below). |

### The producer secret

The brain's producer routes (`/api/producer/*`: tool dry runs, listening, Deejay One's voice, the songs database path)
are mounted only when the brain has a producer secret, and every request must carry it in the `x-producer-secret`
header (403 without it). Without the secret the brain does not mount them at all, so ordinary users, the shared public
demo account included, never reach them. The secret is never in the repo or in git; only its file is named:

- **Test brain:** `~/casperaki-data/producer-test/producer-secret`, made by `scripts/test-brain.sh start` when missing
  (mode 600) and passed to the test brain as `BRAIN_PRODUCER_SECRET_FILE`. Use the same path for
  `PRODUCER_SECRET_FILE`.
- **Live brain:** `~/.config/casperaki/producer-secret` (make it with `(umask 077; openssl rand -hex 32 >
  ~/.config/casperaki/producer-secret)`), named in `~/.config/casperaki/brain.env` as
  `BRAIN_PRODUCER_SECRET_FILE=<full path of that file>` only if the live brain should serve the producer.

The producer signs the Studio in with the public demo account (`studio.ts` `DEMO_LOGIN`, the same credential the
sign-in page offers every visitor): not a secret.

The brain needs `MUSIC_LISTENING_URL` (the listen tool), `SPEECH_SERVICE_URL` (voicing the narration),
`BRAIN_SINGERS_DATA_DIR` and `BRAIN_TASK_FILES_DIR` in `~/.config/casperaki/brain.env`; the test brain reads the same file.

## The test brain

`scripts/test-brain.sh start` builds this checkout's web app, copies the live songs database (read only) to
`~/casperaki-data/producer-test/` and starts a brain on port 16599 (tmux `producer-test-brain`, demo sign-in).
`scripts/test-brain.sh stop` stops it. The live brain and its databases are never written. The web build rewrites
`apps/web/tsconfig.tsbuildinfo`: restore it afterwards (`git checkout apps/web/tsconfig.tsbuildinfo`).

## Rebuilding a finished song (a route)

The route is the list of steps from the template (New song with the finished song's style, key, tempo and seed) to the
finished song, in a producer's order, each with its musical reason (`why`) and whether it is shown in full or is a quick
repeat (`show`: `full` or `batch`).

```sh
PRODUCER_BRAIN_URL=http://localhost:16599 PRODUCER_SECRET_FILE=~/casperaki-data/producer-test/producer-secret \
  PRODUCER_OUT_DIR=~/casperaki-data/producer-test/out \
  pnpm -C apps/producer route -- <finishedProjectId>            # plan + dry run: route.json, finished-song.json
# … --rehearse (with PRODUCER_CHROME) performs the whole route by clicks first (the dress rehearsal)
```

It exits 1 when a step is refused or a difference is left; such a route is refused by the desk too.

## The desk

A local HTTP server (127.0.0.1:16590) that holds the Studio, its one recording and the session log
(`<episode>/session.jsonl`). The producer (a Claude Code session while we test) talks to it through the CLI:

```sh
pnpm -C apps/producer desk -- start --slug nobody-knows --route <route.json> --brief "<the idea>"
pnpm -C apps/producer desk -- start --slug <slug> --song <songId> --brief "<the idea>"   # without a route
pnpm -C apps/producer desk -- persona       # Deejay One's instructions (with a route: the plan, step by step)
pnpm -C apps/producer desk -- route         # the route's steps (exact tool arguments), which are done, the next one
pnpm -C apps/producer desk -- status        # words and listens used, the last step, mutes and solos a resume lost
pnpm -C apps/producer desk -- tools         # the tools and their arguments
pnpm -C apps/producer do <tool> '<json args>'   # one tool; prints its outcome
pnpm -C apps/producer desk -- resume <episodeDir>   # after a crash: goes on with the log (and the route)
```

- `say {text}` is a narration line (at most 40 words; 1100 words and 60 listens per session; every audible change needs a listen before the next). It plays over the next
  thing shown.
- `listen {question, seconds, fromSection?}` plays part of the song on screen and asks a music-listening model.
- `wait_for_jobs {}` waits for running jobs; `finish {}` ends the session (only after `export_audio`).
- `export_audio {}` makes the mastered MP3 in the Export window and downloads it into `<episode>/export/`; it is done
  only once that file is there.
- The page's audio is recorded in 1 s chunks all through the run, across New song; if no chunk comes for 10 s, every
  later call is refused saying so: stop the desk and `desk resume` (a new recording starts).
- With `--route`: the route is copied into the episode folder; the test brain's earlier rehearsal and episode projects
  and the route's template are deleted, and the Studio opens an empty song in the finished song's style, key and tempo.
  The first step is New song with the seed. Each clicked tool that is done is logged as the next route step or as off
  the route (allowed; tools that only read get no verdict); its answer names the next step with its exact arguments and
  its "how" (the controls a viewer uses, written next to each click path in apps/web/src/producer/clickPaths.ts). An
  export goes stale when the song is edited after it. A resume refuses to go on without the route when the log followed
  one. `finish` is refused while steps are left, while
  the song has unsaved edits, or while the saved song differs from the finished song (naming the differences).
- Pro tools (bus and track mix settings) press the mixer's PRO button first when Pro mode is off (logged and shown as
  its own stretch, `pro_mode`).
- Mutes and solos are page state: after `resume` the desk prints, `status` shows (`lostOnResume`), and the first tool
  answer carries (`notice`) which were lost.

## The cut

```sh
pnpm -C apps/producer cut -- <episodeDir>
```

Voices every narration line through the brain, plans the cut from the log and renders `<episodeDir>/episode.mp4`
(1920×1080, 30 fps, H.264 + AAC; `edit.json` beside it is the plan). It reads each recording folder's `recording.json`
(a resumed session has one recording per desk run). It prints the length, the narration's words, the sped-up stretches
and an `scp` line for the Mac. The cut's rules (`src/edit.ts`):

- each line plays over the next action shown; when it is longer, the action's last frame is held;
- the producer's thinking between steps, refused tools and anything off the recording are left out;
- a listen keeps at most 20 s; a wait becomes 2 s at 8×, without music;
- a stretch of clicking with no narration longer than 20 s (one long step, several in a row, or what is left of a step
  after its line) is sped up to last about 15 s, with no page sound; a run longer than 16 minutes (more than 64×)
  throws. Every sped-up clip shows its real speed (e.g. "8×", "50×") in the top left corner while it moves;
- music under narration is ducked by 12 dB;
- the episode must last 300–600 s.

Episode media stays in the episode folder and is never committed.
