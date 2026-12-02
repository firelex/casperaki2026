# Casper Pop – new arrangement (version 12, bridge claps removed)

The owner's approved version of "Casper Pop – new arrangement" (2026-12-02: "Perfect."). `song.json` is song
`41f164512e85dc5b`: the approved song plus its kept random seeds (`renderSeeds`). In the app the project points at
the same song without the seeds (`88414f62950bc034`) until the app runs the engine that reads them; then point it at
`41f164512e85dc5b`.

How it was made: the original "Casper Pop" (song `2f3349f897cce087`) arranged again under the Casperaki Pop rules of
2026-12-02, with its chords, vocal tracks, sung takes and rap kept (`params.chords`). On top of that:
- the verses have trap hi-hats, the rap verse (verse 2) its own trap beat (`sectionDrumStyles`);
- the bridge bass holds one note a bar (`bassHeldSections`);
- the chorus mid fill is the intro's off-beat ghost snare, claps out (`sectionFills`);
- the bridge drums are the original song's, without their clap fills (copied in);
- verse 1's stutter effect is muted.

## Files

| File | What it is |
|---|---|
| `song.json` | The song (canonical brain song), with `renderSeeds`: the engine's seeds of the approved render. |
| `song-with-bridge-claps.json` | Version 12 before the bridge claps were removed (song `76ccfe971f3a4701`). |
| `casper-pop-new-arrangement-12-no-bridge-claps.mp3` | The approved render (mastered). |
| `seed-song.json` | The engine's song.json of version 12: its text seeds the engine's random variation. |
| `mix-config.json` | The mix the render used (the engine's mix-config.json with the song's mix applied). |
| `mix-overrides.json` | The song's own mix settings, as saved in the app. |
| `engine-seed-option.patch` | Adds `CASPERAKI_SEED_SONG` to the engine (see below). |
| `engine-input/` | The song as the engine read it (song.json, inst-N.json, asset-manifest.json): a re-render from here does not depend on later changes to the converter or the sound catalogue. The manifest holds datigator's absolute sample paths. |
| `mastering-reference.json` | The mastering target (Casperaki Pop: "Your Love Is My Drug"). |
| `unmastered.sha256`, `mastered.sha256` | Checksums of the unmastered and mastered renders (24-bit WAV), to check an exact re-render. |

## Render it (current engine)

`song.json` carries the approved render's random seeds (`renderSeeds`), so the engine from commit `b56789d`'s
successor on renders it exactly as approved, in the app too (after a deploy) and by hand:

```sh
R=reference-songs/casper-pop-new-arrangement-12-no-bridge-claps; D=/tmp/casper-pop-ref; mkdir -p $D
export CASPERAKI_SAMPLE_LIBRARY_ROOT="/mnt/d/Scissero Dropbox/Mathias Strasser/datigator-instruments/instruments"
BRAIN_SONG_FILE=$R/song.json OUT_DIR=$D CASPERAKI_VOCAL_TAKES_DIR=~/casperaki-data/vocal-takes \
  node apps/engine-spike/scripts/emit-brain-roundtrip.mjs
CASPERAKI_BITS=24 CASPERAKI_MIX=1 CASPERAKI_MIX_CONFIG=$R/mix-config.json \
  apps/web/wasm/engine/build/casperaki_render $D $D/out-unmastered.wav apps/engine-spike/samples "$CASPERAKI_SAMPLE_LIBRARY_ROOT"
sha256sum $D/out-unmastered.wav   # = unmastered.sha256 (verified 2026-12-02)
```

A later change to the engine's sound (mixing, effects, samplers) changes this render like any other; the old-engine
procedure below stays exact regardless.

## Why a seed file

The engine at the time (commit `31480ad^`) seeded its random variation (note velocities, ±10 ms humanized timing) from
the whole song text, so removing the claps from the song changed the feel of every part. The approved render was made
with that engine and the patch above, seeding from version 12's text (`seed-song.json`); the drums use no random
numbers, so only the claps changed. From commit `31480ad` the engine seeds each instrument's section on its own, so
edits no longer move other parts, but that engine draws different variation than this render: re-render exactly with
the old engine as below.

## Re-render exactly with the engine of the time

Built binaries of the engine below are kept on datigator in
`~/casperaki-data/songs-saved/engine-2026-12-02-seed-option/` (casperaki_render, casperaki_master); with them, skip the
build. Needs the sample library at the paths in `engine-input/asset-manifest.json` (datigator's Dropbox folder) and
the song's vocal takes (`~/casperaki-data/vocal-takes`; named by the hashes in `song.json`'s `aiArtifacts`).

```sh
R=reference-songs/casper-pop-new-arrangement-12-no-bridge-claps   # from the repo root

# engine of commit 31480ad^ with the seed option (or use the kept binaries)
git archive 31480ad^ apps/web/wasm/engine | tar -x -C /tmp/engine-old
(cd /tmp/engine-old && patch -p1 < "$OLDPWD/$R/engine-seed-option.patch")
cmake -S /tmp/engine-old/apps/web/wasm/engine -B /tmp/engine-old/build -DCMAKE_BUILD_TYPE=Release
cmake --build /tmp/engine-old/build --target casperaki_render casperaki_master -j
B=/tmp/engine-old/build

# render from the pinned engine input with version 12's seed, then master
export CASPERAKI_SAMPLE_LIBRARY_ROOT="/mnt/d/Scissero Dropbox/Mathias Strasser/datigator-instruments/instruments"
D=/tmp/casper-pop-ref; mkdir -p $D && cp $R/engine-input/* $D/
CASPERAKI_SEED_SONG=$R/seed-song.json CASPERAKI_BITS=24 CASPERAKI_MIX=1 CASPERAKI_MIX_CONFIG=$R/mix-config.json \
  $B/casperaki_render $D $D/out-unmastered.wav apps/engine-spike/samples "$CASPERAKI_SAMPLE_LIBRARY_ROOT"
$B/casperaki_master $D/out-unmastered.wav $D/out.wav sergree $R/mastering-reference.json
sha256sum $D/out-unmastered.wav $D/out.wav   # compare with unmastered.sha256 and mastered.sha256
ffmpeg -i $D/out.wav -af volume=-2dB -codec:a libmp3lame -q:a 2 casper-pop.mp3
```

To convert `song.json` afresh instead (it gave exactly `engine-input/` at commit `3ffde1c`):
`BRAIN_SONG_FILE=$R/song.json OUT_DIR=$D CASPERAKI_VOCAL_TAKES_DIR=~/casperaki-data/vocal-takes node apps/engine-spike/scripts/emit-brain-roundtrip.mjs`.

The app renders songs with its current engine, so playing or exporting this song in the app does not give this exact
render.
