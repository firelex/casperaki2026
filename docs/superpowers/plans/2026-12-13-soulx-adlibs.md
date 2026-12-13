# Ad-libs sung by SoulX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Add ad-libs…" writes an "Ad-libs" vocal note track and has SoulX sing it with a singer of its own. The ad-libs
mostly overlap the singing, in harmony with the main melody, and use the gaps too. They are panned wide, and their
settings are kept for "Edit ad-libs…".

**Architecture:**
- **Arrangement:** a pure edit (packages/arrangement) writes the phrases onto a new Vocal-group lane and keeps the
  settings in the generator params.
- **Vocals service:** a new stage `adlibs` sings that lane with `soulx.Singer.sing`, seeded by the take number, and
  pans each phrase left or right in turn.
- **Brain:** a background task "Sing ad-libs" runs the stage and stores the takes as `soulx-vocal` on "Ad-libs".
  A synchronous route asks DeepSeek for lines.
- **Web:** the dialog drives all of it.

**Tech Stack:** TypeScript (zod, vitest), React, Python (numpy, soundfile, pytest), SoulX-Singer.

**Spec:** `docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md`

## Global Constraints

- The track name is exactly `Ad-libs`. Takes are kind `soulx-vocal`, attached `{scope:'segment', segment, instrument:'Ad-libs'}`.
- The settings are generator param `adlibs`, shaped `{lines: string[], sections: string[], singerId: string, take: int ≥ 1}`.
- No fallbacks: a missing chord, singer, lead line or model throws with a clear message (owner's global rule).
- Sing never changes the ad-libs' takes, and Sing ad-libs never changes the lead's or the backings' takes.
- Ad-lib takes are stored at `LEAD_TAKE_LUFS - 9` LUFS (the backings' -9 dB under the lead).
- Phrase pans alternate `-0.8` / `+0.8`, starting left in each section.
- Run only the targeted spec files.
- Commit only this plan's files, never leave anything staged, push to `feat/full-flow`.
- Restart svc-vocals only when it is idle.

## Review Focus

1. **A chorus where no harmony note fits the lead:** every candidate note clashes (a busy chromatic line). It gets no
   ad-lib there, and the task says which chorus had no room. It does not fail the whole run unless every chorus is
   empty.
2. **An ad-lib word not in the dictionary:** the dialog names it before anything is made, the same way the lyric
   editor refuses unknown words.
3. **Re-singing the lead (Sing, or a lines re-sing) after ad-libs exist:** the Ad-libs takes stay, and stay fresh.
4. **Editing the lead's notes after ad-libs were written:** the ad-lib lane is not rewritten by itself, its takes
   stay fresh until the Ad-libs lane changes, and Edit ad-libs → Apply re-places them on the new gaps.
5. **A song without the chosen singer** (deleted singer): Sing ad-libs refuses, naming the singer.

---

### Task 1: The ad-lib phrases (arrangement)

**Files:**
- Create: `packages/arrangement/src/edits/adlibs.ts`
- Modify: `packages/arrangement/src/index.ts` (exports)
- Modify: `packages/song-schema/src/index.ts` and a new `packages/song-schema/src/adlibs.ts`
  (`ADLIBS_TRACK`, `ADLIBS_PARAM = 'adlibs'`, `AdlibsSettingsSchema`, `type AdlibsSettings`, `adlibsOf(song)`)
- Test: `packages/arrangement/test/adlibs.spec.ts`

**Interfaces:**
- Produces:
  - `writeAdlibs(song: Song, settings: AdlibsSettings): { song: Song; empty: string[] }`. `empty` lists the
    sections that had no room.
  - `removeAdlibs(song: Song): Song`, which drops the lane, the definition, the param and every Ad-libs take.
  - `adlibsOf(song): AdlibsSettings | undefined`.
  - `ADLIBS_TRACK`.

**How the phrases are placed** (owner 2026-12-13: "Ad-libs should generally overlap with the singing voice, not just
sing in the breaks. The melody needs to work with the main melody of course."):
- **Slots:** per chosen section, from the lead's notes (`leadSungNotes`), every lead note of 1 beat or more (a held
  note), and every lead rest of 1 beat or more (after a line, up to the next line or the section's end).
- **Filling:** the settings' lines go into the slots in turn, across all sections in song order. Of the slots in a
  line, about two in three take a phrase. The rng is `createRng(\`${seed}/adlibs/${take}\`)`. Over a held note the
  phrase starts half a beat after the held note's start, so the lead's word is heard first.
- **Rhythm:** each syllable gets 0.5 beat and the last one 1 beat. A phrase that does not fit its slot (to the slot's
  end, plus half a beat) is not placed there, and the next slot tries the next line.
- **Pitch:** this is how the melody works with the main melody.
  - Each ad-lib note is a note of the chord under it (`songStructure[..].bars[..].chords[beat]`).
  - Against every lead note sounding during it, it forms a consonant interval: 3, 4, 7, 8, 9, 12, 15 or 16
    semitones: thirds, fifths, sixths, octaves and the compound thirds. Never 0, 1, 2, 5, 6, 10, 11 or 13, 14 semitones.
  - The phrase stays above the lead (MIN 3 semitones above the highest lead note it overlaps), within the lead's
    range + 9 semitones.
  - Among the allowed notes, the first note is the one nearest the lead's note + 4. Each next note is the allowed note
    nearest the previous one, by step.
  - Over a lead rest, the notes only need to be chord notes and within range.
  - A phrase with a note that has no allowed pitch is not placed there.
- **Words:** syllables and phonemes come from the written-lyrics helpers (`pronounceLine` and the syllabifier the
  lyric editor uses). An unknown word throws `TrackEditError(400, 'unknown_word', …)` naming it.
- **The lane:** a Vocal-group `instrumentDefinitions` entry (as `Backing vocals 1`) plus per-section
  `overrides['Ad-libs'].bars` with `vocalNote` events (`fullWord`, `vocaloidPhonemes`, `endOfPhrase` on each phrase's
  last note).

- [ ] Step 1: Write the failing tests in `adlibs.spec.ts`. The song is the one `lyric-syllables.spec.ts` builds.
  - `most phrases overlap the lead's singing (over its held notes), the rest sit in its rests`
  - `every ad-lib note against every lead note sounding with it is a third, fifth, sixth or octave (3, 4, 7, 8, 9, 12, 15 or 16 semitones), above the lead`
  - `the same settings give the same notes; another take gives other notes`
  - `every ad-lib note sits on a note of the chord under it`
  - `a chorus with no room is listed in empty`
  - `an unknown word is refused, naming it`
  - `removeAdlibs leaves the song as before writeAdlibs (parseSong-equal, the takes gone)`
  - `the settings round-trip through adlibsOf`
- [ ] Step 2: Run `npx vitest run test/adlibs.spec.ts` in packages/arrangement. Expected: FAIL (module missing).
- [ ] Step 3: Implement `song-schema/src/adlibs.ts` and `arrangement/src/edits/adlibs.ts`. Build song-schema, then
  arrangement.
- [ ] Step 4: Run the tests again. Expected: PASS.
- [ ] Step 5: Commit.

### Task 2: Sing keeps the ad-libs (arrangement)

**Files:**
- Modify: `packages/arrangement/src/edits/vocal-edits.ts` (`applySungVocals`'s `replaced` filter)
- Create: `applyAdlibTakes(song, takes: SungTake[]): Song` in `adlibs.ts`. It replaces only the Ad-libs takes of
  their sections, fingerprinted with `vocalTakeFingerprint(song, seg, 'Ad-libs')`.
- Test: `packages/arrangement/test/adlibs.spec.ts` (add)

- [ ] Step 1: Write the failing tests.
  - `Sing's result (partial or full) leaves the Ad-libs takes in place`
  - `applyAdlibTakes replaces only Ad-libs takes and they are fresh`
- [ ] Step 2: Run them. Expected: FAIL on the first.
- [ ] Step 3: Change `replaced` to skip `attachedTo.instrument === ADLIBS_TRACK`. Implement `applyAdlibTakes`.
- [ ] Step 4: Run `adlibs.spec.ts`, `played-melody-edit.spec.ts` and `sung-melody.spec.ts`. Expected: PASS.
- [ ] Step 5: Commit.

### Task 3: The `adlibs` stage (vocals service)

**Files:**
- Create: `apps/models/services/vocals/pipeline/adlibs.py`
- Modify: `apps/models/services/_serving/adapters/vocals.py` (dispatch `stage == "adlibs"`, add it to `STAGES`)
- Test: `apps/models/services/vocals/tests/test_adlibs.py`

**Interfaces:**
- Params:
  ```
  {stage:'adlibs', bpm, seed: int, voice:{audio, meta}, formant_semitones,
   sections:[{segment, section_bars, rest_after_beats, notes:[{start,duration,midi,word,phonemes}], phrase_starts:[beat…]}]}
  ```
- Writes `adlibs.json`, shaped `{takes:[{segment, track:'Ad-libs', kind:'soulx-vocal', file, durationSeconds, variants:{dry}}]}`.
- `phrase_pans(phrase_starts, n_samples, sr, bpm) -> np.ndarray` returns a per-sample pan, alternating -0.8 / +0.8
  from each phrase's start, with a 20 ms ramp between.

- [ ] Step 1: Write the failing pytest cases. No GPU is needed.
  - `check_params` refuses a missing voice, unsorted phrase starts and a note without phonemes.
  - `phrase_pans` alternates and ramps.
  - A panned stereo take keeps its loudness (the equal-power check, as `panned`).
- [ ] Step 2: Run `pytest tests/test_adlibs.py`. Expected: FAIL.
- [ ] Step 3: Implement `run()`:
  - `torch.manual_seed(seed)`;
  - `Singer.sing(notes, bpm, bars, segment, rest_after)` per section;
  - the formant shift, then `chain.process`;
  - pan per phrase;
  - `levels.fit` to `bars * bar_s + tail`;
  - a dry variant as `sing.py` makes them;
  - the job steps named `soulx:<segment>`, `chain:Ad-libs:<segment>` and `levels`.
- [ ] Step 4: Run the tests again. Expected: PASS.
- [ ] Step 5: Commit. Restart svc-vocals when idle, then check `curl -sf http://127.0.0.1:16514/health`.

### Task 4: The Sing ad-libs task (brain)

**Files:**
- Create: `apps/brain/src/sing/adlibsTask.ts` (`runAdlibs`)
- Modify: `apps/brain/src/tasks/tasks.ts` (kind `adlibs`: start, run, apply via `applyAdlibTakes`)
- Modify: `apps/brain/src/routes/tasks.ts`, adding
  `z.object({kind: z.literal('adlibs'), songId, song, singerId: z.string().min(1)}).strict()`
- Test: `apps/brain/test/adlibs-task.spec.ts` (a fake vocals client, as `sing-task` does)

What it does:
- Reads the Ad-libs lane per section through `laneSungNotes(song, seg, 'Ad-libs')`.
- Takes the phrase starts from `endOfPhrase`.
- Uses `singerVoice(owner, singerId)` for the voice and formant, and refuses an unknown singer, naming it.
- Sends `seed` = settings.take.
- Stores the takes at `LEAD_TAKE_LUFS - 9`, refusing takes nobody asked for.
- Its `checkUnchanged` covers the Ad-libs lane.

- [ ] Step 1: Write the failing tests.
  - `sends the Ad-libs notes, phrase starts, the chosen singer and the take as seed`
  - `stores the takes 9 dB under the lead's level and applies them fresh, the lead untouched`
  - `refuses an unknown singer`
  - `refuses a song without ad-libs`
- [ ] Step 2: Run `npx vitest run test/adlibs-task.spec.ts`. Expected: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Run the tests again, plus `test/tasks.spec.ts` if it lists the task kinds. Expected: PASS.
- [ ] Step 5: Commit.

### Task 5: Lines from DeepSeek, and the edits route (brain)

**Files:**
- Create: `apps/brain/src/sing/adlibLines.ts`, with
  `suggestAdlibLines(chat: ChatModel, song: Song): Promise<string[]>` (4-6 lines of 1-4 words, every word in the
  dictionary; one correction round, then throw)
- Modify: `apps/brain/src/routes/uploads.ts` or a new `routes/adlibs.ts`, adding `POST /api/adlibs/suggest {song}` →
  `{lines}`, with the `chatReady` / `modelFailed` pattern of `routes/avatars.ts`
- Modify: `apps/brain/src/routes/tracks.ts`, adding the ops `setAdlibs {settings}` (`writeAdlibs`, answering
  `empty`) and `removeAdlibs`
- Test: `apps/brain/test/adlib-lines.spec.ts` (a fake ChatModel), plus `test/tracks.spec.ts` (the ops)

The prompt, in plain English: "Here are the chorus lyrics of a pop song. Write 5 short ad-libs a backing singer could
call out between the lead singer's lines: 1 to 4 words each, in the song's mood, no line repeating the lyrics word for
word. Answer in JSON: {"lines": ["…"]}."

- [ ] Step 1: Write the failing tests.
  - `asks once and returns the lines`
  - `a line with an unknown word is sent back once, then refused`
  - `the setAdlibs op writes the lane and answers the empty choruses`
  - `removeAdlibs removes it`
- [ ] Step 2: Run them. Expected: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Run them again. Expected: PASS.
- [ ] Step 5: Commit.

### Task 6: The dialog and the menu (web), and the assistant

**Files:**
- Rewrite: `apps/web/src/editor/sequencer/AdlibsDialog.tsx`
- Modify: `apps/web/src/editor/TimelineView.tsx` (vocal column: "Add ad-libs…" / "Edit ad-libs…", "Sing ad-libs again"
  when stale, "Remove ad-libs")
- Modify: `apps/web/src/api/tasks.ts` (`startSingAdlibs(songId, song, singerId)`), `apps/web/src/api/tracks.ts`
  (ops, `suggestAdlibLines`)
- Modify: `apps/brain/src/assistant/tools.ts` (`add_adlibs` → setAdlibs + the adlibs task)
- Test: `apps/web/test/adlibs-dialog.test.ts`

The dialog's fields:
- the lines (a textarea, filled by "Suggest lines" through DeepSeek; on open, the stored lines when editing);
- the choruses (the final ones ticked first, or the stored ones);
- the singer (a select from the singers list, defaulting to the first singer whose id is not the lead takes'
  `singerId`);
- the take number (a number input; "Another take" adds 1 and applies).

Apply runs `setAdlibs`, shows any empty choruses, then starts `adlibs`. The old ACE ad-libs path and its menu entry
go; `AceLayerDialog` keeps filtering `adlibs`.

- [ ] Step 1: Write the failing tests: the default singer differs from the lead's; the stored settings fill the
  dialog; Apply sends `setAdlibs` then starts the task.
- [ ] Step 2: Run `npx vitest run test/adlibs-dialog.test.ts`. Expected: FAIL.
- [ ] Step 3: Implement. Then check: `npx tsc --noEmit -p .` and a scratchpad build
  (`npx vite build --outDir /tmp/claude-1000/s/406992455142/scratchpad/webcheck --emptyOutDir`).
- [ ] Step 4: Run the tests again. Expected: PASS. In a headless browser on a dev server (port 5199), open the dialog
  on "If I was boss" without applying.
- [ ] Step 5: Commit, push, and tell the owner to deploy.
