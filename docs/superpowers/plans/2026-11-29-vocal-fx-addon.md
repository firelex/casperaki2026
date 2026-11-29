# Add vocal FX add-on Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five more vocal effects:
- an in-word stutter;
- a lead-in stutter that can cross into the previous section;
- band stop;
- echo;
- reverb throw.

Plus a per-genre wetter chorus.

**Architecture:** This extends the built "Add vocal FX" pipeline. The brain chooses moments, the Python `fx` stage
renders patches, `vocal-fx` artifacts store them, and the engine adapter plays them. The wetter chorus is a mix setting
lowered by the engine adapter.

**Tech Stack:** As the base plan: TypeScript (zod, vitest), Python 3.10 (numpy, scipy, pedalboard, librosa,
python-stretch), React with `@teamsuzie/ui`.

**Spec:** `docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md` (and the base
`docs/superpowers/specs/2026-11-29-vocal-fx-design.md`).

## Global Constraints

Everything in the base plan's Global Constraints (`docs/superpowers/plans/2026-11-29-vocal-fx.md`) still holds. In
addition:

- **New effect ids, exact:**
  - `wordStutter` (replace), `bandStop` (replace), `echo` (add), `reverbThrow` (add);
  - `stutter` changes from replace to add.
- **List names:** Stutter (`wordStutter`), Lead-in stutter (`stutter`), Band stop, Echo, Reverb throw.
- **Timing:** every timing rule uses the sung end of notes (the fix round's helper that mirrors SoulX's phrase-end
  extension).
- **Variety caps:** at most 3 of the 10 suggestions and at most 2 of the 6 ticked per effect id.
- **Wetter chorus:**
  - The setting is `vocalSendLiftDb: { reverb, delay }` per section type in the genre data.
  - Casperaki Pop and Bright Pop: chorus +4 / +3 dB, preChorus +2 / 0 dB.
  - Every other genre: chorus +3 / +2 dB.
  - No engine C++ change unless no adapter-only way exists.

## Review Focus

1. **A lead-in stutter whose beat lies in the previous section.** The previous section's take must be silent there,
   SoulX's sung extension included. The patch plays over that take without being cut off at the section line.
2. **An echo whose gap ends inside the next section.** It must not run over the next line's first word.
3. **`wordStutter` on a word whose first note is shorter than the slices it repeats.** The rule must refuse it, and
   the service must never get such a word.
4. **Mute and solo on a vocal track whose choruses play on a second lane.** The whole track must go silent, and stay
   one strip in the mixer and the stem export.
5. **Old songs whose `vocal-fx` artifacts carry `stutter` with mode `replace`.** Parsing must not crash the editor.
   Such an artifact is refused with a clear message, and the row shows it is out of date and must be run again.

---

### Task A1: Song data and Python effects

**Files:**
- Modify:
  - `packages/song-schema/src/vocal-fx.ts`: the ids, modes, and the old `stutter`/`replace` handling (Review Focus 5);
  - `apps/models/services/vocals/pipeline/fx.py`: the new effect functions and their `run`/`_apply` wiring;
  - the brain's effect-id mapping, if there is one (`SERVICE_EFFECT`);
  - the web's names (`vocalFxList.ts`).
- Test: `packages/song-schema/test/vocal-fx.spec.ts`, `apps/models/services/vocals/tests/test_fx.py`.

**Interfaces (Python, as for the existing effects; samples × channels, sr = 44100):**
- `word_stutter(take, sr, word_start_s, word_end_s, bpm) -> (patch, start_s, end_s)`: replace.
  - The patch covers [word_start − X, word_end + X].
  - The first 1/16 slice is played `repeats` = 3 times, or 2 when the first note is under 3/4 of a beat.
  - Then the whole word is time-compressed with python_stretch, as one call over the whole word, so it ends at
    word_end.
  - Raises if the first note is shorter than the slices.
- `stutter(...)` (lead-in) becomes add: the patch is the slices only, over [word_start − 1 beat, word_start]. Its
  start may be negative, as the reverse swell's can.
- `band_stop(x, sr) -> x`: a replace on `span(...)`. The notch sweeps 300 Hz → 3 kHz → 300 Hz across the span, with Q
  about 4. Level matched.
- `echo(take, sr, words_start_s, words_end_s, gap_start_s, bpm) -> (patch, start_s)`: add.
  - The copied words are band-passed 400 Hz–5 kHz, panned 30% on a stereo take, −4 dB, and given a short reverb.
  - They start at the first beat-grid 1/8 at or after `gap_start_s`.
- `reverb_throw(take, sr, word_start_s, word_end_s, bpm) -> (patch, start_s, end_s)`: add, wet only, a 3 s decay
  faded out to silence by the patch end, which the moment gives.
- Stage params: an echo moment carries `words_start_s` and `gap_start_s`. A moment carries `gap_end_s` for echo and
  reverb throw, and their patches must end by it (raise otherwise).

- [ ] Write the failing tests: one per effect's defining property, as listed in the spec's Tests section. Also: old
  `stutter`/`replace` artifacts are refused with a message naming them; `run` handles each new effect.
- [ ] Run them and see them fail.
- [ ] Implement.
- [ ] Run them and see them pass. Run `pnpm -C packages/song-schema build && pnpm -C packages/song-schema test`, plus
  the Python `tests/test_fx.py`.
- [ ] Commit.

### Task A2: Brain: rules, prompt, variety, service params

**Files:**
- Modify: `apps/brain/src/vocalFx/moments.ts`, `cues.ts`, `vocalFxTask.ts`.
- Test: `apps/brain/test/vocal-fx-moments.spec.ts`, `vocal-fx-cues.spec.ts`, `vocal-fx-task.spec.ts`.

**What to build:**
- The rules from the spec's "Who suggests what". Each is checked in `fitsMelody` with the slack constants (onset
  slack, sung ends).
- The lead-in stutter may use the previous section's time when that section's sung end leaves at least 1 beat plus
  the onset slack before the word. Extents work in song time, as they already do.
- The prompt gains the five effects in plain English, plus `echoWords` (1–3, echo only, validated and re-asked when
  wrong).
- The task sends the new params (`words_start_s`, `gap_start_s`, `gap_end_s`) in take time.

- [ ] Write the failing tests: one rule test per effect, firing and not firing; Review Focus 1–3; the cue schema with
  `echoWords`; the variety caps; the service params for echo and reverb throw.
- [ ] Run them and see them fail.
- [ ] Implement.
- [ ] Run them and see them pass, plus `tsc --noEmit`.
- [ ] Commit.

### Task A3: The wetter chorus

**Files:**
- Modify: `packages/song-schema/src/genres.ts`, `packages/engine-adapter/src/audio-clips.ts`, and, if a second lane is
  used, `apps/web/src/audio/vocalLanes.ts` plus anything else that groups lanes by track (find them with grep on
  `WET_SUFFIX` and `trackOfLane`, and the brain's stem export).
- Test: `packages/engine-adapter/test/audio-clips.spec.ts`, and the web lane tests.

**What to build:** first look for a way the engine can vary send levels per section (Mixer.h, Resolver.h, the
`signalProcessors` automation) and use it if there is one. Otherwise use a second wet lane with the lifted sends,
grouped as the same track everywhere. Patches follow their take's lane.

- [ ] Write the failing tests:
  - a chorus clip gets the lifted sends and a verse clip the base ones;
  - mute, solo, the strip and the stem treat the track as one (Review Focus 4);
  - a patch plays on its take's lane.
- [ ] Run them and see them fail.
- [ ] Implement.
- [ ] Run them and see them pass.
- [ ] Render a section pair natively, with `casperaki_render` as Task 3's split check did, and report that the
  chorus's reverb return is about 4 dB higher.
- [ ] Commit.

### Task A4: Ship

- [ ] Run the full suites (the known old failures are listed in the ledger).
- [ ] Merge `origin/feat/full-flow`, push, then run `deploy/datigator/deploy.sh` from `~/apps/casperaki` after a
  fast-forward pull.
- [ ] Restart svc-vocals when no vocals job is running.
- [ ] Run Add vocal FX on the owner's song `55b55a42a533db91` through the brain API (as the owner, the demo-user, on
  the local brain at 127.0.0.1:16500), and report what was placed, plus any failure.
