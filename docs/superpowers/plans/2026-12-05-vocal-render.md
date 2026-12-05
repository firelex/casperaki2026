# Slower singing, phrase releases, Tightening and Dry: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the four approved pieces:
- SoulX sings at no more than 100 bpm, and the take is stretched back to the song's tempo;
- every phrase ends with a 250 ms release, never a chop;
- a saved Tightening switch;
- a listening-only Dry switch that removes every vocal effect.

**Architecture:**
- **Vocals service:** sings slower, adds releases, and writes four versions of every take: put on the beat or as
  sung (tight or loose), each with or without the chain.
- **Brain:** stores the versions as `variants` on the take artifact.
- **song-schema:** one function, `takeOutputAsHeard`, decides which file plays.
- **Engine adapter:** uses it, and leaves out the vocal FX clips when dry.
- **Player:** asks for a dry playback payload and tells the WASM engine to drop the vocal sends and bypass the
  vocals bus.

**Tech Stack:** Python 3 (numpy, soundfile, python_stretch / Signalsmith, pytest), TypeScript ESM (zod, vitest,
express), C++17 to WASM (emcc), React.

**Spec:** `docs/superpowers/specs/2026-12-05-vocal-render-design.md`

## Global Constraints

- `SING_BPM = 100`. The singer sings at `min(bpm, SING_BPM)`. The stored song bpm never changes.
- `RELEASE_FADE_S = 0.25`, a raised cosine from the last note's written end, measured at song tempo.
- `RELEASE_ROOM_S = 0.6`, the `<SP>` after each phrase at sung tempo. It replaces `RELEASE_SEC`.
- `MIN_LAST_NOTE_FACTOR = 0.6`: a last note is compressed to no less than 60% of its length.
- Stretching uses `python_stretch` (Signalsmith). Never Rubber Band.
- Variants are `dry`, `loose` and `looseDry`. `loose` and `looseDry` exist only when `tighten` is true. Backings get
  all of them too; loose backings are re-pitched from the loose lead (owner, 2026-12-05).
- The dry versions are matched to their processed sibling's loudness within 0.5 LU.
- Tightening is a saved song field, `vocals.tightening` (absent = on). Dry is a playback flag only, never saved and
  never in renders or exports.
- Old songs and takes are unchanged: no variants means the buttons are greyed out with "Sing again to use this".
- No fallbacks:
  - every missing required value throws with a message that names it;
  - a take without the variant asked for plays its stored version. That is the defined rule for mixed songs
    (Ruling R1), and the buttons show it.
- Never build or edit in `~/apps/casperaki`. Work in `~/apps/casperaki-vocalrender`.
- Do not run `vite build` in any shared tree.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A section whose last phrase releases past the section end.** The take's tail (`TAIL_S`, `tail_beats`) must hold
   the release, with no chop at the section cut.
2. **Two phrases with a gap shorter than the fade.** The last note is compressed; the next phrase's first sound is
   untouched.
3. **A song with some sections re-sung (variants) and others not, with Tightening off or Dry on.** Each take plays
   its own best version, and nothing throws.
4. **Dry on while vocal FX patches exist, including telephone and underwater patches that silence the backings.** In
   dry mode the backings play whole, since no patch is playing.
5. **Toggling Dry during playback.** The sends and the bus bypass come back exactly as they were when Dry goes off.

---

### Task 1: Slower singing and releases in `Singer.sing`

**Files:**
- Modify: `apps/models/services/vocals/pipeline/soulx.py`
- Create: `apps/models/services/vocals/pipeline/render_phrase.py`, pure numpy and python_stretch helpers that a CPU
  test can drive.
- Test: `apps/models/services/vocals/tests/test_render_phrase.py`

**Interfaces:**
- Produces, in `render_phrase.py`:
  - `sung_bpm(bpm: float) -> float`, which returns `min(bpm, SING_BPM)`.
  - `release(audio: np.ndarray, sr: int, written_end_s: float, fade_s: float) -> np.ndarray`: the audio cut at
    `written_end_s + fade_s`, with a raised-cosine fade over `[written_end_s, written_end_s + fade_s]`.
  - `fit_last_note(audio, sr, note_start_s, written_end_s, fade_s, next_start_s: float | None) -> tuple[np.ndarray, float]`.
    - Returns the audio and the new written end.
    - When `next_start_s` is not None and `written_end_s + fade_s > next_start_s`, the span from `note_start_s` to
      the written end is compressed (pitch kept) so the end plus the fade meets `next_start_s`.
    - The factor is never below `MIN_LAST_NOTE_FACTOR`.
  - `stretch_to(audio, sr, n_out) -> np.ndarray`: one `python_stretch` call, like `fx._stretch`. It raises when the
    output is short.
- `Singer.sing(notes, bpm, bars, section, rest_after)` keeps its signature and returns audio at the song's tempo,
  `bars*4*60/bpm + TAIL_S` long.

- [ ] **Step 1: Write the failing tests** in `test_render_phrase.py`:
  - `test_sung_bpm_caps_at_100`: `sung_bpm(118) == 100` and `sung_bpm(90) == 90`.
  - `test_release_fades_over_250ms`: a 1 kHz sine with written end 1.0 s. The output length is
    `int(1.25*sr) ± 1`; the RMS of the last 5 ms is below -60 dB of the peak; the output equals the input up to 1.0 s.
  - `test_last_note_compressed_before_a_close_next_phrase`: note 0.5–1.5 s, next phrase at 1.6 s. The new end plus
    0.25 is 1.6 ± 0.01; the audio before 0.5 s is unchanged.
  - `test_last_note_compression_stops_at_60_percent`: note 0.5–1.5 s, next phrase at 1.0 s. The new end is
    0.5 + 0.6 ± 0.01.
  - `test_no_compression_when_room`: next phrase at 3.0 s leaves the audio and the end unchanged.
  - `test_stretch_keeps_click_positions`: clicks every 0.6 s, stretched by 100/118. Each click is within 10 ms of
    its scaled time.
  - `test_sing_places_phrases_on_song_tempo`: a stub `Singer.model.infer` returns a click at sample 0 followed by a
    sustained tone for the score length plus the room. `Singer.sing` at 118 bpm puts every phrase's click within
    10 ms of its beat at 118 bpm, and the output length is `bars*4*60/118 + TAIL_S` seconds. Build the `Singer`
    with `object.__new__` and set `sr`, `model`, `prompt`, `dp` and `config` stubs; `test_sing.py` shows the
    stubbing style.
- [ ] **Step 2:** Run `cd apps/models/services/vocals && .venv/bin/python -m pytest tests/test_render_phrase.py -q`.
  Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `render_phrase.py` and rewrite `Singer.sing`. Lay out the phrases with
  `phrases(notes, sung_bpm(bpm), ...)`. Render each with `RELEASE_ROOM_S` of `<SP>`. Apply `fit_last_note` (the next
  phrase's start in sung seconds, or None) and then `release`, with a fade of `RELEASE_FADE_S * bpm / sung`. Sum the
  phrases into a buffer of `bars*4*60/sung + TAIL_S*bpm/sung` seconds, and `stretch_to` the song-tempo length when
  `sung < bpm`.
  - Remove `RELEASE_SEC`.
  - Keep `test_soulx_phrases.py` green, since `phrases()` is unchanged.
- [ ] **Step 4:** Run `.venv/bin/python -m pytest tests -q`. Expected: all pass (`test_render_phrase.py`,
  `test_soulx_phrases.py`, `test_sing.py` and the rest).
- [ ] **Step 5: Commit** `feat(vocals): sing at most 100 bpm and stretch back; phrases end in a 250 ms release`.

### Task 2: Four versions of every take in the sing stage

**Files:**
- Modify: `apps/models/services/vocals/pipeline/sing.py`
- Test: `apps/models/services/vocals/tests/test_sing.py`

**Interfaces:**
- Consumes: Task 1's `Singer.sing`.
- Produces: in `sing.json`, each take gains `"variants": {"dry": file, "loose": file, "looseDry": file}`.
  - The loose keys are present only when `tighten` is true.
  - `file` stays the default: tight and processed, or loose and processed without tightening.
  - Every variant is a 44.1 kHz float stereo WAV, as long as `file`, and listed among the levels step's files.

- [ ] **Step 1: Write the failing tests** in `test_sing.py`, extending `test_a_whole_run_with_the_models_stubbed`:
  - `test_takes_have_dry_and_loose_variants_when_tightened`: with `tighten: True`, every take in `sing.json` (lead
    and backing) has `dry`, `loose` and `looseDry`; each file exists, has the same frame count as `file` and the
    same rate (44100).
  - `test_untightened_takes_have_only_dry`: with `tighten: False`, `variants == {"dry": ...}`.
  - `test_dry_variant_matches_processed_loudness`: the integrated loudness of `dry` is within 0.5 LU of `file`, via
    `levels`' own loudness function.
  - `test_loose_backing_is_repitched_from_the_loose_lead`: the stub Converter records the lead audio it was given.
    It was called once with the tightened lead and once with the loose lead, per backing.
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_sing.py -q`. Expected: the 4 new tests FAIL.
- [ ] **Step 3:** Implement:
  - `_sing` returns both the tight and the loose lead per tag when tightening.
  - `_harmonies` re-pitches each backing from both.
  - The chain and levels loops run per version. A dry version skips `chain.process` and is matched with
    `levels.match(dry, processed, 0)`. Backing loudness matches its own version's lead.
  - The output names are `<take>`, `<take stem>_dry.wav`, `_loose.wav` and `_loose_dry.wav`.
- [ ] **Step 4:** Run `.venv/bin/python -m pytest tests -q`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(vocals): sing writes dry and loose versions of every take`.

### Task 3: Schema: tightening, variants, and which take plays

**Files:**
- Modify: `packages/song-schema/src/schemas/song.ts` (top-level `vocals`)
- Modify: `packages/song-schema/src/schemas/ai-artifact.ts` (`variants`)
- Modify: `packages/song-schema/src/vocal-takes.ts` (new functions)
- Test: `packages/song-schema/test/vocal-variants.spec.ts`

**Interfaces:**
- Produces:
  - `SongSchema.vocals: z.object({ tightening: z.boolean() }).strict().optional()`.
  - `AIArtifactSchema.variants: z.object({ dry: AIArtifactOutputSchema, loose: AIArtifactOutputSchema, looseDry: AIArtifactOutputSchema }).partial().strict().optional()`.
    A refine allows it only on `soulx-vocal` artifacts.
  - `isTighteningOn(song: Song): boolean`, true when `vocals` is absent.
  - `takeOutputAsHeard(song: Song, take: AIArtifact, o: { dry: boolean }): AIArtifactOutput`. It picks
    `looseDry`, `loose`, `dry` or `output` from tightening and dry. A take without the needed variant gives
    `output` (Ruling R1). With dry and tightening off, a take that has only `dry` gives `dry`.
  - `vocalSwitchesAvailable(song: Song): { tightening: boolean; dry: boolean }`: whether any unmuted lead SoulX take
    has `loose` (respectively `dry`).
- Export all of them from the package index.

- [ ] **Step 1: Write the failing tests:**
  - `old songs parse and have tightening on`.
  - `variants on a non-soulx artifact are refused`.
  - The 8-row table of `takeOutputAsHeard`: tightening on or off × dry on or off × with or without variants.
  - `switches unavailable on old takes`.
  - `switches available when one lead take has variants`.
- [ ] **Step 2:** Run `pnpm -C packages/song-schema exec vitest run test/vocal-variants.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Then run `pnpm -C packages/song-schema build`, since the downstream packages read
  `dist`.
- [ ] **Step 4:** Run `pnpm -C packages/song-schema exec vitest run`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(song-schema): vocal take variants and the tightening switch`.

### Task 4: Brain stores the variants

**Files:**
- Modify: `apps/brain/src/sing/singTask.ts` (`SingJsonSchema`, `SungTakeSchema`, `storeTakes`)
- Modify: `packages/arrangement/src/edits/vocal-edits.ts` (`SungTake`, `applySungVocals`)
- Test: `apps/brain/test/sing-task.spec.ts`, `packages/arrangement/test/` (the spec that covers `applySungVocals`)

**Interfaces:**
- Consumes: Task 2's `sing.json` variants; Task 3's `variants` schema.
- Produces:
  - `SungTake.variants?: { dry?: { sha256; durationSeconds }; loose?: ...; looseDry?: ... }`.
  - `applySungVocals` writes `artifact.variants[k] = { uri: 'vocal-take:<sha>.ogg', sha256, durationSeconds }`.
  - Reused sections copy the variants.
  - Each variant is encoded with the same `gainDb` as the default file.

- [ ] **Step 1: Write the failing tests:**
  - `stores every variant of a take with the lead's gain`: the fake service writes variants. The stored takes carry
    the variants' sha256 values, and those `.ogg` files exist.
  - `a sing.json variant that is not among the files is an error`.
  - `applySungVocals writes the variants onto the take artifacts`.
  - `a reused section's takes keep the variants`.
- [ ] **Step 2:** Run `pnpm -C apps/brain exec vitest run test/sing-task.spec.ts`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Build arrangement (`pnpm -C packages/arrangement build`).
- [ ] **Step 4:** Run the brain sing tests and `pnpm -C packages/arrangement exec vitest run test/<applySung spec>`.
  Expected: pass. Then run the whole brain suite; only the known 30 old failures remain.
- [ ] **Step 5: Commit** `feat(brain): store the dry and loose versions of every sung take`.

### Task 5: The engine adapter and the playback route play the chosen version

**Files:**
- Modify: `packages/engine-adapter/src/audio-clips.ts`, `packages/engine-adapter/src/index.ts` (option `dryVocals`)
- Modify: `apps/brain/src/routes/playback.ts`, `apps/brain/src/render/playbackService.ts`
- Test: `packages/engine-adapter/test/` (the audio-clips spec), `apps/brain/test/playback.spec.ts`

**Interfaces:**
- Consumes: Task 3's `takeOutputAsHeard`.
- Produces:
  - `buildVocalClipsInsts(song, { ..., dryVocals: boolean })`. Every take's file and duration come from
    `takeOutputAsHeard(song, a, { dry: dryVocals })`. With `dryVocals`, there are no `vocalFxClips` and no
    `silencedClips`; each take plays whole.
  - Adapter options gain `dryVocals?: boolean`, default false. Renders and exports never set it.
  - `GET /api/songs/:id/playback?dry=1` and `POST /api/playback { song, dry: true }` lower the song with
    `dryVocals`. The payload gains `dryVocals: boolean`. Its `songId` and `versionKey` differ from the non-dry
    payload, so the player never mixes the two up: add `dry` to the hashed input.
  - The payload also carries `vocalSwitches: vocalSwitchesAvailable(song)`.

- [ ] **Step 1: Write the failing tests:**
  - `tightening off plays the loose take`.
  - `dry plays the dry take and no FX patches`.
  - `dry with a telephone patch leaves the backings whole`.
  - `a take without variants plays its stored file in every mode`.
  - `playback ?dry=1 gives a different versionKey and dryVocals true`.
  - `the playback payload lists the available switches`.
- [ ] **Step 2:** Run the adapter and playback specs. Expected: FAIL.
- [ ] **Step 3:** Implement. Build the engine-adapter.
- [ ] **Step 4:** Run `pnpm -C packages/engine-adapter exec vitest run` and
  `pnpm -C apps/brain exec vitest run test/playback.spec.ts`. Expected: pass.
- [ ] **Step 5: Commit** `feat(playback): tightening and dry choose each take's version`.

### Task 6: WASM: a dry switch for a group bus

**Files:**
- Modify: `apps/web/wasm/engine/src/audio/Mixer.h`, `apps/web/wasm/engine/src/main_render_wasm.cpp`,
  `apps/web/wasm/engine/build-wasm.sh` (export list)
- Modify: `apps/web/public/worklets/casperaki-render-worklet.js` (message `dryGroup`)
- Test: `apps/web/wasm/engine/test/audio_clips_test.cpp`, with a new case

**Interfaces:**
- Produces:
  - `Mixer::setGroupDry(const std::string& groupBus, bool on)`: while on, the lanes routed to that group bus send
    nothing to the aux buses (reverb, delay, chorus), and the group bus's plugins are bypassed (its input passes
    straight to its output and fader).
  - Off restores exactly the previous sends and plugins, since the stored send values are untouched.
  - An unknown bus name throws.
  - The export is `int mixer_set_group_dry(const char* bus, int len, int on)`, returning 1, or 0 with the last error.
  - The worklet message is `{ type: 'dryGroup', bus: Uint8Array (utf8), on: boolean }`.
  - Ruling R2: one export instead of the spec's separate send changes plus bus bypass, so turning Dry off cannot
    lose the Pro-mode send values.

- [ ] **Step 1: Write the failing test** `group dry drops sends and bypasses the bus`. A vocal lane with a -8 dB
  reverb send renders three ways:
  - dry on: the reverb bus peak is 0, and the vocals bus output equals its input (bit-exact, plugins bypassed);
  - dry off again: the output equals the first render;
  - unknown bus: it throws.
- [ ] **Step 2:** Build and run the test with CMake, the way `audio_clips_test` is built (`CMakeLists.txt`).
  Expected: FAIL to compile (missing method).
- [ ] **Step 3:** Implement. Add `_mixer_set_group_dry` to `build-wasm.sh`. Run `build-wasm.sh` into the worktree's
  own `apps/web/public/wasm` (gitignored; never the live tree).
- [ ] **Step 4:** Run the test. Expected: PASS. `build-wasm.sh` prints "built".
- [ ] **Step 5: Commit** `feat(wasm): dry switch for a group bus (no sends, plugins bypassed)`.

### Task 7: Web: the Tightening and Dry buttons

**Files:**
- Modify: `apps/web/src/audio/livePlayer.ts` (`setDryVocals`)
- Modify: `apps/web/src/api/playback.ts` (the `dry` flag)
- Modify: `apps/web/src/editor/sequencer/Mixer.tsx` (two buttons on the Vocal strip)
- Test: `apps/web/test/vocal-switches.test.tsx`

**Interfaces:**
- Consumes:
  - Task 5's payload `dryVocals` and `vocalSwitches`;
  - Task 6's `dryGroup` message;
  - the group bus name of the vocals group, taken from the payload's mix config. Find it the way Pro mode finds the
    vocals bus for `busParam`.
- Produces:
  - `livePlayer.setDryVocals(on: boolean)`. It fetches the dry (or normal) payload for the current song, swaps it
    in through the existing swap path at the play position (`live-player-swap`), then posts `dryGroup` for the
    vocals bus. It is not saved; it resets to off when a different song opens.
  - Tightening toggles `song.vocals.tightening` through the editor's normal song edit (saved, undoable), which
    triggers the normal re-fetch.
- The buttons:
  - labelled "Tightening" and "Dry" (small, like Mute and Solo), only on the Vocal track's strip;
  - Tightening is shown only for produced-vocal genres, via the brain's `producedVocals`, or simply when
    `vocalSwitches.tightening` is true;
  - each is disabled with the title "Sing again to use this" when its switch is unavailable;
  - each is lit when on.

- [ ] **Step 1: Write the failing tests:**
  - `Dry button calls setDryVocals and lights`.
  - `Tightening button edits the song`.
  - `both greyed with the tooltip on old takes`.
  - `setDryVocals fetches the dry payload and posts dryGroup`, using the fakes of `live-player-swap.test.ts`.
- [ ] **Step 2:** Run `pnpm -C apps/web exec vitest run test/vocal-switches.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm -C apps/web exec vitest run` and `pnpm -C apps/web exec tsc --noEmit`. Expected: pass
  (any old failures listed by name).
- [ ] **Step 5: Commit** `feat(web): Tightening and Dry buttons on the vocal strip`.

### Task 8: Listening songs

**Files:** none in the repo.

- [ ] **Step 1:** Restart the vocals service from this worktree on a spare port (the way the listening brain on
  16599 points at it), plus the listening brain from this worktree.
- [ ] **Step 2:** Make three songs with `scripts/listening-songs.mjs` into
  `~/casperaki-data/melody-listening/vocal-render`: Bright Pop at 118, Dance near 128, and one at 150 bpm or more.
- [ ] **Step 3:** For each phrase end, check the take level. The last 5 ms before the next phrase or the take end
  is under -60 dB of the phrase peak, except where the 60% limit applied; count those.
- [ ] **Step 4:** Add the songs to the owner's app (`scripts/songs-to-app.mjs`) and give scp lines.

## Rulings

- **R1:** a take without the asked-for variant plays its stored version. Mixed songs (some sections re-sung) must
  play, and the buttons say when nothing can change. Cost if wrong: the owner hears a mix of dry and wet sections in
  a partly re-sung song.
- **R2:** a single WASM group-dry switch instead of separate send writes plus a bus bypass. Cost if wrong: none to
  sound; one more export.
