# Casper Pop – new arrangement (version 12, bridge claps removed)

The owner's approved version of "Casper Pop – new arrangement" (2026-12-02: "Perfect."). In the app it is song
`88414f62950bc034` (owner `demo-user`).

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
| `song.json` | The song as the app stores it (canonical brain song). |
| `song-with-bridge-claps.json` | Version 12 before the bridge claps were removed (song `76ccfe971f3a4701`). |
| `casper-pop-new-arrangement-12-no-bridge-claps.mp3` | The approved render (mastered). |
| `seed-song.json` | The engine's song.json of version 12: its text seeds the engine's random variation. |
| `mix-config.json` | The mix the render used (the engine's mix-config.json with the song's mix applied). |
| `mix-overrides.json` | The song's own mix settings, as saved in the app. |
| `engine-seed-option.patch` | Adds `CASPERAKI_SEED_SONG` to the engine (see below). |
| `unmastered.sha256` | Checksum of the unmastered render, to check an exact re-render. |

## Why a seed file

The engine at the time (commit `31480ad^`) seeded its random variation (note velocities, ±10 ms humanized timing) from
the whole song text, so removing the claps from the song changed the feel of every part. The approved render was made
with that engine and the patch above, seeding from version 12's text (`seed-song.json`); the drums use no random
numbers, so only the claps changed. From commit `31480ad` the engine seeds each instrument's section on its own, so
edits no longer move other parts, but that engine draws different variation than this render: re-render exactly with
the old engine as below.

## Re-render exactly

Needs the sample library (`datigator-instruments/instruments`) and the song's vocal takes
(`~/casperaki-data/vocal-takes` on datigator; the take files are named by the hashes in `song.json`'s `aiArtifacts`).

```sh
# engine of commit 31480ad^ with the seed option
git archive 31480ad^ apps/web/wasm/engine | tar -x -C /tmp/engine-old
(cd /tmp/engine-old && patch -p1 < "$OLDPWD/engine-seed-option.patch")
cmake -S /tmp/engine-old/apps/web/wasm/engine -B /tmp/engine-old/build -DCMAKE_BUILD_TYPE=Release
cmake --build /tmp/engine-old/build --target casperaki_render -j

# lower the song for the engine (from the repo root, at commit 31480ad)
export CASPERAKI_SAMPLE_LIBRARY_ROOT=".../datigator-instruments/instruments"
D=/tmp/casper-pop-ref; mkdir -p $D
BRAIN_SONG_FILE=reference-songs/casper-pop-new-arrangement-12-no-bridge-claps/song.json OUT_DIR=$D \
  CASPERAKI_VOCAL_TAKES_DIR=~/casperaki-data/vocal-takes node apps/engine-spike/scripts/emit-brain-roundtrip.mjs

# render with version 12's seed, then master as the app does for Casperaki Pop
R=reference-songs/casper-pop-new-arrangement-12-no-bridge-claps
CASPERAKI_SEED_SONG=$R/seed-song.json CASPERAKI_BITS=24 CASPERAKI_MIX=1 CASPERAKI_MIX_CONFIG=$R/mix-config.json \
  /tmp/engine-old/build/casperaki_render $D $D/out-unmastered.wav apps/engine-spike/samples "$CASPERAKI_SAMPLE_LIBRARY_ROOT"
sha256sum $D/out-unmastered.wav   # compare with unmastered.sha256
apps/web/wasm/engine/build/casperaki_master $D/out-unmastered.wav $D/out.wav sergree \
  apps/brain/data/mastering-references/your-love-is-my-drug.json
ffmpeg -i $D/out.wav -af volume=-2dB -codec:a libmp3lame -q:a 2 casper-pop.mp3
```

The app renders songs with its current engine, so playing or exporting this song in the app does not give this exact
render.
