# Playing the Lead Melody In with a MIDI Keyboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Studio's detail view of the lead vocal, a cursor, step entry and live recording from a USB MIDI keyboard, with Solo, a scale lock, and Detect chords.

**Architecture:** A played melody is stored like a sung one: a new generator param `playedMelody` (section name → notes, the `sungMelody` schema) that the generator attaches as the section's lead, so backing vocals follow, old takes go stale by their fingerprint, and regenerating keeps it. The brain gets one new track edit (`setLeadMelody`), one chord-fit query and one chord edit (`setSectionChords`, writing the existing `params.chords`). The web app gets pure note-entry functions (snap, step, take, scale), the Piano School's MIDI and piano code moved to shared places, and the controls in `ClipDetail.tsx`.

**Tech Stack:** TypeScript, React, zod, vitest, Web MIDI, Web Audio; packages `@casperaki/song-schema`, `@casperaki/arrangement`; apps `brain` (Express) and `web` (Vite).

**Spec:** `docs/superpowers/specs/2026-12-11-midi-keyboard-note-entry-design.md`

## Global Constraints

- Only the lead vocal (track `Vocal`, `LEAD_VOCAL_TRACK`) is editable; every other track's detail view keeps its behaviour (the cursor and Play-from-cursor apply to every pitched track).
- No fallbacks, no silent catches: a missing keyboard, a refused MIDI permission, a refused edit is shown in plain words (owner's global rule).
- Grids are the view's `GRIDS = [4, 8, 16, 32]` (notes per bar); a grid step is `4 / grid` beats.
- Edits change every section of the same type whose lead is identical to the shown one by default ("All matching sections" switch, on); differing sections are named, never changed.
- Old sung takes of an edited section must not play (they go stale through `vocalTakeFingerprint`; the engine adapter already skips stale takes).
- Scale notes only: off by default. Solo: remembered between visits (localStorage `casperaki.clipDetail.solo`).
- Downstream code imports built `dist/`: run `pnpm -C packages/song-schema build` and `pnpm -C packages/arrangement build` after changing them.
- Work in a git worktree on branch `feat/midi-melody` (the main tree is shared with other sessions; never leave anything staged there). Run targeted specs only; full suites only before merging.
- Ship only through `deploy.sh`; never run a local web build in the shared tree.
- Browser support: Chrome and Edge (Web MIDI). Safari shows "This browser cannot read a MIDI keyboard: use Chrome or Edge."

## Review Focus

1. **Notes that would run past the section end** (a key held at the end of a take, a step at the last grid step): clipped to the section end, never refused by `attachSungMelody`. → test in Task 4 (`applyTake` clips) and Task 1 (edit refuses only malformed input).
2. **Notes played together in step entry or overlapping in a take**: the lead stays one voice (highest key in step entry; the earlier note cut at the later start in a take). → tests in Task 4.
3. **A section with no syllables yet (lyrics never written) or with more notes than syllables**: the edit succeeds; notes without words have no `word`/`phonemes`. → test in Task 2.
4. **Sing after a played melody** keeps the played notes as the lead and records what was sung as `sungAs`; Write melody / New melody on that type drops `playedMelody`. → tests in Task 2.
5. **Undo after a take** brings back the old melody and its takes play again (fingerprint matches again). → test in Task 2 (`isTakeFresh` true on the original song, false on the edited one) plus the browser check in Task 11.

---

### Task 1: `playedMelody` param, attached by the generator

**Files:**
- Modify: `packages/song-schema/src/sung-melody.ts` (add the param and reader)
- Modify: `packages/arrangement/src/vocals/index.ts:155-170` (attach it), `packages/arrangement/src/vocals/sung-melody.ts` (re-export), `packages/arrangement/src/index.ts:406` (export)
- Test: `packages/arrangement/test/played-melody.spec.ts`

**Interfaces:**
- Produces: `PLAYED_MELODY_PARAM = 'playedMelody'`; `playedMelodyOf(params: Readonly<Record<string, unknown>> | undefined): SungMelody` (same schema as `sungMelody`, empty when absent).

- [ ] **Step 1: Write the failing tests** in `played-melody.spec.ts`, using an orchestrated fixture song as the existing `sung-melody.spec.ts` does:
  - `the played melody is the section's lead`: params with `playedMelody: { chorus1: [{start:0,duration:1,midi:64},{start:1,duration:2,midi:67}] }` → the `Vocal` override of `chorus1` has exactly those two `vocalNote` events (pitches 64, 67, durations 1, 2).
  - `backing vocals follow the played melody`: the backing tracks in `chorus1` differ from the song without the param.
  - `a section with both a played and a sung melody is an error`: throws with a message naming `chorus1`.
- [ ] **Step 2: Run** `pnpm -C packages/arrangement exec vitest run test/played-melody.spec.ts` → FAIL (`playedMelodyOf` missing).
- [ ] **Step 3: Implement.** In `vocals/index.ts` read `playedMelodyOf(ctx.params.params)`, check its sections exist (same error style as the sung melody check), throw when a section is in both, and attach with `attachSungMelody` with the precedence played → sung → written.
- [ ] **Step 4: Run** the spec → PASS; also `vitest run test/sung-melody.spec.ts` → PASS.
- [ ] **Step 5: Commit** `feat(vocals): a played melody (params.playedMelody) is a section's lead`.

### Task 2: `setLeadMelody` edit, and the other vocal edits respect it

**Files:**
- Create: `packages/arrangement/src/edits/played-melody.ts`
- Modify: `packages/arrangement/src/edits/vocal-edits.ts` (`paramsWithoutSung` line 103, `rewriteMelody` lines 182 and 195, `applySungVocals` line 392, `applyWrittenLyrics`/`setLyricLines` for played sections), `packages/arrangement/src/index.ts`
- Test: `packages/arrangement/test/played-melody-edit.spec.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces: `setLeadMelody(working: Song, edit: { sections: readonly string[]; notes: readonly { start: number; duration: number; midi: number }[] }): Song` — `notes` in beats from the section start; throws `TrackEditError` (400) on bad input.

Rules (from the spec): every listed section exists, has a lead, is of one type and has the same length; notes are within the section, durations > 0, no two overlap. The section's current syllables (each lead note's `fullWord` + `vocaloidPhonemes`, in time order, from the first listed section) go onto the new notes in order; spare notes get none; extra syllables are dropped. `playedMelody[s]` is set for every listed section and `sungMelody[s]` / `sungAs[s]` removed; the vocal tracks are regenerated and spliced in those sections only (as `applySungVocals` does: `spliceTrack` per vocal track, then `refollow`); the params are recorded (`recordParams`).

- [ ] **Step 1: Write the failing tests:**
  - `writes the notes as the lead of every listed section` (two choruses → both `Vocal` overrides have the new pitches).
  - `syllables go onto the new notes in order` (old lead `Hel- lo world`, 4 new notes → words `Hel-`, `lo`, `world`, none).
  - `extra syllables are dropped` (3 syllables, 2 notes → 2 words).
  - `a section without lyrics takes notes without words`.
  - `refuses overlapping notes`, `refuses a note past the section end`, `refuses sections of different types` (each `TrackEditError` with status 400).
  - `the edited section's sung takes go stale`: a song with a take on `chorus1` → `isTakeFresh(edited, take) === false`, `isTakeFresh(original, take) === true`.
  - `Sing keeps the played melody`: `applySungVocals(edited, sung, { keepWritten: true })` → `playedMelody.chorus1` unchanged, `sungAs.chorus1` set.
  - `Transcribe replaces it`: `applySungVocals(edited, sung, {})` → `sungMelody.chorus1` set, no `playedMelody.chorus1`.
  - `Write melody for that type drops it`: `writeMelody(edited, ['chorus'])` → no `playedMelody` entry for choruses.
  - `editing the words keeps the played notes`: `editLyricSyllables(edited, 'chorus1', [...])` → same pitches and starts, new words.
- [ ] **Step 2: Run** `pnpm -C packages/arrangement exec vitest run test/played-melody-edit.spec.ts` → FAIL.
- [ ] **Step 3: Implement** `setLeadMelody` in `played-melody.ts`. Add `PLAYED_MELODY_PARAM` to the keys dropped in `paramsWithoutSung` and `rewriteMelody`. In `applySungVocals`, sections in `playedMelody` count as written: with `keepWritten` they go to `sungAs`; without it their `playedMelody` entry is removed. For word edits on played sections, put the new syllables (with their phonemes, as `applyWrittenLyrics` computes them) onto the played notes in order instead of dropping the played melody.
- [ ] **Step 4: Run** the new spec and `vitest run test/sung-melody.spec.ts test/written-lyrics.spec.ts test/lyrics-first-edits.spec.ts` → PASS.
- [ ] **Step 5: Build** `pnpm -C packages/song-schema build && pnpm -C packages/arrangement build`.
- [ ] **Step 6: Commit** `feat(vocals): setLeadMelody writes a played melody; Sing, word edits and Write melody respect it`.

### Task 2b: Words on played notes only when the user refits them (owner, 2026-12-11)

Replaces the "syllables go onto the new notes in order" rule of Task 2 and the word-edit rulings R4–R6 for played
sections.

**Files:**
- Modify: `packages/arrangement/src/edits/played-melody.ts`, `packages/arrangement/src/edits/vocal-edits.ts`, `apps/brain/src/routes/tracks.ts`, `apps/brain/src/sing/` (the Sing start check), `apps/web/src/api/tracks.ts`
- Test: `packages/arrangement/test/played-melody-edit.spec.ts`, `apps/brain/test/tracks.spec.ts`

**Interfaces:**
- `setLeadMelody` stores the played notes with no `word`/`phonemes`; the section's recorded lyrics (written-lyrics param, recut rhythms) are left exactly as they were.
- Produces: `refitLyrics(working: Song, sections: readonly string[]): { song: Song; dropped: number }` — the first section's lyrics (its recorded lyric lines; the lead's current words when none are recorded) split into syllables the way the written-lyrics path does (`syllablesForNotes`), put onto the played notes of every listed section in order; spare notes get none; `dropped` = syllables left over. Every listed section must have a played melody (400 `not_played`).
- TrackEdit `{ kind: 'refitLyrics'; section: string; sections: readonly string[] }` (section must be in sections, as R1), refused while singing like setLeadMelody.
- `editLyricSyllables` on a played section: the syllables go onto that section's played notes (and the same notes of every played section with an identical played melody); recorded lyrics untouched; no line-count judgement. `setLyricLines` (Lyrics window) changes only the recorded lyrics, judged on the written melody as before; played notes keep their own words.
- Sing on a section whose played notes have no words: refused with 400 `refit_lyrics_first`, message "Press Refit lyrics first: the melody you played in <section> has no words yet."

- [ ] **Step 1: Write the failing tests:** `setLeadMelody leaves the lyrics alone` (written-lyrics param and recut unchanged; played notes have no words); `refitLyrics puts the lyrics on the played notes in order` ("every day" on 3 notes as the written path splits it); `refitLyrics reports dropped syllables`; `refitLyrics refuses a section that is not played`; `note-by-note words on a played section change only the played notes` (no 400 when the played notes make fewer lines than the written melody; recorded lyrics unchanged); `New melody after a played section with refitted words succeeds`; brain: `refitLyrics route`, `Sing refuses a played section without words`.
- [ ] **Step 2: Run** the specs → FAIL. **Step 3: Implement**, removing the code of R4–R6 that is no longer needed (keep R7: Write lyrics never drops a played melody). **Step 4: Run** `played-melody-edit`, `played-melody`, `written-lyrics`, `lyrics-first-edits`, `catchy-edits` and brain `tracks` specs → PASS; rebuild arrangement.
- [ ] **Step 5: Commit** `feat(vocals): played notes get words only from Refit lyrics; note-by-note words change only the played notes`.

### Task 3: Brain routes: `setLeadMelody`, chord fit, `setSectionChords`

**Files:**
- Modify: `apps/brain/src/routes/tracks.ts` (zod union near line 76, dispatch near line 185, header comment), `apps/web/src/api/tracks.ts` (`TrackEdit` union, `tracksApi.chordFit`)
- Create: `packages/arrangement/src/edits/section-chords.ts`; `apps/brain/src/hum/sectionChords.ts`
- Test: `apps/brain/test/tracks.spec.ts` (extend), `packages/arrangement/test/section-chords.spec.ts`

**Interfaces:**
- Consumes: Task 2 `setLeadMelody`; `harmonize`, `chordSymbol`, `chordFromId` (`packages/arrangement/src/hum`); `hum.loadChordFitModel()`; `CHORDS_PARAM`.
- Produces:
  - `TrackEdit` `{ kind: 'setLeadMelody'; section: string; sections: readonly string[]; notes: readonly { start: number; duration: number; midi: number }[] }` (response `{ song, track: 'Vocal' }`; refused while the song is being sung, as `editLyrics` is at line 175).
  - `POST /api/tracks/chord-fit { song, section }` → `{ bars: string[][] }` (one chord list per bar of the section, two chords a bar as the fitter's half-bar slots; a bar whose two halves agree has one chord). Client: `tracksApi.chordFit(song: Song, section: string, signal?: AbortSignal): Promise<{ bars: string[][] }>`.
  - `sectionChords(melody: readonly BeatNote[], bars: number, key: string): string[][]` in `apps/brain/src/hum/sectionChords.ts`: fits 8-bar windows in turn (a last window shorter than 8 bars fits with `melodyBars` = what is left); a minor key fits in its relative major (as `withChordLoop` does).
  - `TrackEdit` `{ kind: 'setSectionChords'; sections: readonly string[]; bars: readonly (readonly string[])[] }` → `setSectionChords(working: Song, sections: readonly string[], bars: readonly (readonly string[])[]): Song` in `section-chords.ts`: writes `params.chords[s] = bars` for each section, orchestrates, and splices every track of those sections (as `newMelody` does with `spliceSectionsOfType`); the lead keeps its notes.

- [ ] **Step 1: Write the failing tests:**
  - arrangement `section-chords.spec.ts`: `the sections get the chords` (each bar's `chords` equal the given lists); `the lead keeps its notes`; `the bass follows the new chords` (bass notes in `chorus1` change when the chords change); `refuses a bar count that does not match`.
  - brain `tracks.spec.ts`: `setLeadMelody edits the lead` (POST returns a song whose `chorus1` lead has the posted pitches); `chord-fit returns one chord list per bar` (8-bar chorus → `bars.length === 8`, each list 1–2 symbols); `chord-fit on C-E-G whole notes in C major starts on C`.
- [ ] **Step 2: Run** `pnpm -C packages/arrangement exec vitest run test/section-chords.spec.ts` and `pnpm -C apps/brain exec vitest run test/tracks.spec.ts` → FAIL.
- [ ] **Step 3: Implement** the three pieces above; rebuild `packages/arrangement`.
- [ ] **Step 4: Run** both specs → PASS.
- [ ] **Step 5: Commit** `feat(brain): setLeadMelody, chord-fit and setSectionChords track edits`.

### Task 4: Pure note-entry functions (web)

**Files:**
- Create: `apps/web/src/editor/sequencer/noteEntry.ts`
- Test: `apps/web/test/note-entry.test.ts`

**Interfaces:**
- Produces (all beats from the section start, `Note = { start: number; duration: number; midi: number }`):
  - `gridStep(grid: 4 | 8 | 16 | 32): number` → `4 / grid`.
  - `snapBeat(beat: number, grid, exact: boolean, sectionBeats: number): number` (clamped to `[0, sectionBeats]`).
  - `stepInsert(notes: readonly Note[], cursor: number, pitches: readonly number[], grid, sectionBeats): { notes: Note[]; cursor: number }` — highest pitch only, one grid step long (clipped to the section end), replacing a note starting at the cursor and cutting one that sounds through it; cursor moves on one grid step (not past `sectionBeats`).
  - `stepBackspace(notes, cursor, grid): { notes: Note[]; cursor: number }` — removes the note starting at `cursor - gridStep`, cursor moves there; at 0 nothing changes.
  - `takeNotes(events: readonly { beat: number; midi: number; on: boolean }[], grid, sectionBeats): Note[]` — pairs on/off, snaps starts, rounds lengths to the grid (at least one step), cuts overlaps (earlier note ends at the later start), clips at the section end, drops notes still open with their end at the last event's beat.
  - `applyTake(old: readonly Note[], take: readonly Note[], range: { start: number; end: number }, overdub: boolean): Note[]` — without overdub, old notes starting inside the range are removed and ones sounding into it are cut at `range.start`; with overdub, only old notes overlapping a take note are removed or cut; result sorted, one voice.
  - `loopTakeEvents(events, range): events` — for a looped selection: the events of the last full pass, shifted into the range.
  - `scaleSnap(midi: number, key: string): number` — `key` as `song.key` writes it (e.g. `"A minor"`, `"C major"`); nearest scale note, ties go up.
  - `matchingSections(sections: readonly { name: string; type: string; lead: readonly Note[]; beats: number }[], shown: string): { same: string[]; differ: string[] }`.
  - `droppedSyllables(syllables: number, notes: number): number` → `max(0, syllables - notes)`.

- [ ] **Step 1: Write the failing tests**, one `it` per function, with these cases at least: snap 1.13 at grid 16 → 1.25, with `exact` → 1.13; `stepInsert` of [60, 64] at cursor 2, grid 8 → one note `{start:2,duration:0.5,midi:64}`, cursor 2.5; `stepInsert` at the last step of a 16-beat section → note clipped to end at 16, cursor 16; `stepBackspace` at cursor 2.5 grid 8 removes the note at 2; `takeNotes` with overlapping 60 (0→1.2) and 62 (1→2) at grid 16 → 60 ends at 1; a note held past the section end is clipped; `applyTake` replace over range 4–8 keeps notes before 4, removes 4–8, keeps after 8, cuts a note at 3 lasting 2 to end at 4; overdub keeps non-overlapping old notes; `scaleSnap(61, 'C major')` → 62, `scaleSnap(66, 'C major')` → 67, `scaleSnap(68, 'A minor')` → 69; `matchingSections` names a chorus with one different note in `differ`.
- [ ] **Step 2: Run** `pnpm -C apps/web exec vitest run test/note-entry.test.ts` → FAIL.
- [ ] **Step 3: Implement** `noteEntry.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(web): note-entry functions for the lead (snap, step, take, scale lock, matching sections)`.

### Task 5: Shared MIDI input and key piano

**Files:**
- Move: `apps/web/src/schools/piano/midi.ts` → `apps/web/src/midi/midi.ts`; `apps/web/src/schools/piano/pianoVoice.ts` → `apps/web/src/audio/pianoVoice.ts` (`git mv`, commit at once); update their imports in `schools/piano/*` and tests.
- Test: existing Piano School tests still pass; `apps/web/test/midi.test.ts` (moved or added).

**Interfaces:**
- Produces: `watchMidi`, `parseMidi`, `useMidiKeyboard(onNote): MidiStatus` from `src/midi/midi.ts`; `MidiNote` gains `timeStamp: number` (the Web MIDI event's `timeStamp`, `performance.now()` time) for Task 8. `PianoVoice`, `pianoZones` from `src/audio/pianoVoice.ts`, unchanged.

- [ ] **Step 1:** Add to the MIDI test: `parseMidi` keeps the event time (`parseMidi(data, 1234.5).timeStamp === 1234.5`). Run → FAIL.
- [ ] **Step 2:** Move the files, add the time parameter, update imports. Run `pnpm -C apps/web exec vitest run test/midi.test.ts` and the piano-school tests (`vitest run test/ -t piano`) → PASS; `pnpm -C apps/web exec tsc --noEmit` → no errors.
- [ ] **Step 3: Commit** `refactor(web): MIDI input and the key piano shared outside the Piano School`.

### Task 6: Cursor in the piano roll and score, Play from the cursor

**Files:**
- Modify: `apps/web/src/editor/sequencer/ClipDetail.tsx` (state near line 152, `selectionProps` line 242, `playPattern` line 224, Space handler line 226, `PianoRoll` line 916, the `Score` call line 440), `apps/web/src/editor/sequencer/Score.tsx` (draw the cursor line)
- Test: `apps/web/test/clip-detail-cursor.test.tsx`

**Interfaces:**
- Consumes: `snapBeat`, `gridStep` (Task 4).
- Produces: in `ClipDetail`, `cursor: number | undefined` (beats from the section start) and `setCursor`; `SelectionProps` gains `cursor?: number; onCursor?(beat: number | undefined): void`; `Score` gains `cursorBeat?: number`.

- [ ] **Step 1: Write the failing component tests:** a click without drag on the roll at beat 2.1 with grid 8 shows the cursor at 2 (`data-testid="note-cursor"`, `left` = 2 × pxPerBeat); dragging still makes a selection and hides the cursor; Right arrow moves the cursor by one grid step; Play with a cursor calls `onPlay(cursor, patternBeats)`; a pick in the score (`onPick(3)`) sets the cursor at 3 on a non-lead track (on the lead it still opens the word, as now; the cursor is set as well).
- [ ] **Step 2: Run** `pnpm -C apps/web exec vitest run test/clip-detail-cursor.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** `beginRangeDrag`'s `onClick` sets the snapped cursor (Alt: exact) and clears the selection; a new selection clears the cursor. The cursor is a 2 px white line across the roll; in the score a vertical line at `cursorBeat` (abcjs gives note positions: place it at the note or rest starting at that beat).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(studio): a cursor in the detail view's piano roll and score; Play starts there`.

### Task 7: Step entry on the lead

**Files:**
- Create: `apps/web/src/editor/sequencer/useLeadEntry.ts` (the hook joining MIDI, piano, edits)
- Modify: `ClipDetail.tsx` (toolbar: keyboard status, "All matching sections" switch, messages), `apps/web/src/editor/TimelineView.tsx:1742` (pass `onSetLeadMelody` the way `editLyrics` is passed)
- Test: `apps/web/test/lead-entry.test.tsx`

**Interfaces:**
- Consumes: Task 3 `setLeadMelody`; Task 4 `stepInsert`, `stepBackspace`, `matchingSections`, `droppedSyllables`, `scaleSnap`; Task 5 `useMidiKeyboard`, `PianoVoice`; Task 6 cursor.
- Produces: `useLeadEntry(o: { notes: readonly Note[]; sectionBeats: number; grid; cursor; setCursor; scaleKey: string | undefined; onCommit(notes: Note[]): Promise<void>; piano: PianoVoice | undefined }): { status: MidiStatus; shown: Note[]; recording: boolean; ... }` — `shown` is the notes as edited so far (shown at once, before the brain answers); `scaleKey` set only when Scale notes only is on (Task 10).
- `ClipDetail` prop: `onSetLeadMelody?: (sections: readonly string[], notes: readonly Note[]) => Promise<void>` (present only for the lead), wired in `TimelineView` to `edits.run({ kind: 'setLeadMelody', section, sections, notes }, 'Playing in the melody of <section>', activeSong?.id)`.

- A **Refit lyrics** button (lead only, shown when the section has a played melody) runs `{ kind: 'refitLyrics', section, sections }` and shows the dropped count ("3 syllables dropped").

- [ ] **Step 1: Write the failing tests** with a fake `requestMIDIAccess` (as the Piano School tests do) and a fake `PianoVoice`: keyboard status shows "Keyboard: <name>" / "No keyboard connected" / the browser message; a key-on at cursor 0 (grid 8, no playback) sounds the piano at once, shows the new note at once and calls `onSetLeadMelody` with all matching sections and the full new note list, cursor 0.5; Backspace removes it; switch off → only the shown section is sent; a section that differs is named ("Chorus 3 differs and is left as it is"); Refit lyrics sends `refitLyrics` with the matching sections and shows the dropped count; a refused edit shows its message and the shown notes return to the song's.
- [ ] **Step 2: Run** `pnpm -C apps/web exec vitest run test/lead-entry.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Edits are queued in order (each its own undoable edit, sent after the one before has come back); the view shows "Needs Sing" on the section once its lead changed (its takes are stale: use `hasFreshLeadTake` from `editor/singing.ts`). The piano is loaded from the preview's playback payload with `pianoZones` (the lead preview already plays on that piano: `previewPiano` in TimelineView).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(studio): step entry from a MIDI keyboard into the lead melody`.

### Task 8: Live recording, Overdub

**Files:**
- Modify: `useLeadEntry.ts`, `ClipDetail.tsx` (Record button, Overdub switch), `apps/web/src/editor/sequencer/metronome.ts` (a count-in bar)
- Test: `apps/web/test/lead-recording.test.tsx`

**Interfaces:**
- Consumes: `takeNotes`, `applyTake`, `loopTakeEvents` (Task 4); `MidiNote.timeStamp` (Task 5); the live player's clock.
- Produces: `beatOfMidiTime(timeStamp: number, clock: { ctx: AudioContext; startCtxTime: number; startBeat: number; bpm: number }): number` in `useLeadEntry.ts` — maps a MIDI time to a beat through `ctx.getOutputTimestamp()` (MIDI time and audio clock in the same `performance.now()` domain, minus the output delay `ctx.outputLatency`), so a key pressed with the click lands on the click.

- [ ] **Step 1: Write the failing tests:** `beatOfMidiTime` with a fake clock (output latency 0.05 s, 120 bpm) maps a key pressed 0.55 s after start (heard time 0.5 s) to beat 1; Record with a cursor at 4: one count-in bar of clicks, then playback from beat 4; keys at beats 4, 5, 6 (on/off) and Stop at 7 → `onSetLeadMelody` once with old notes before 4 kept and 4–7 replaced by the three notes; Overdub keeps old notes between them; with a looped selection 0–8 and two passes, the second pass's notes are kept; Space stops recording; during a take without Overdub the lead's own preview is muted.
- [ ] **Step 2: Run** `pnpm -C apps/web exec vitest run test/lead-recording.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** The practice tempo applies: beats are counted at the playing tempo, so the take is stored in beats.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(studio): record the lead melody live from a MIDI keyboard, with Overdub`.

### Task 9: Solo button

**Files:**
- Modify: `ClipDetail.tsx` (button), `TimelineView.tsx` (`playPreview` near line 572: Solo off plays the whole song's section)
- Test: `apps/web/test/clip-detail-solo.test.tsx`

**Interfaces:**
- Produces: `ClipDetail` props `solo: boolean; onSolo(on: boolean): void`; `onPlay(fromBeat, toBeat, resume)` keeps its signature, and TimelineView plays `patternSong` when solo, else the whole song (the player the timeline uses, the same uploaded tracks and fresh takes) looping the section from `fromBeat` to `toBeat`. Stored in localStorage `casperaki.clipDetail.solo` (default on, as today's view plays the track alone).

- [ ] **Step 1: Write the failing tests:** Solo on → `onPlay` path plays the pattern song (as now); Solo off → the whole-song player gets a loop range of the section's seconds from the cursor; the setting survives a remount.
- [ ] **Step 2: Run** `pnpm -C apps/web exec vitest run test/clip-detail-solo.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(studio): Solo in the detail view: the track alone or with the song`.

### Task 10: Scale notes only

**Files:**
- Modify: `ClipDetail.tsx` (switch, off by default), `useLeadEntry.ts` (pass `scaleKey`)
- Test: extend `apps/web/test/lead-entry.test.tsx`

- [ ] **Step 1: Write the failing test:** with Scale notes only on in a C major song, key 61 sounds and is entered as 62; off, 61 stays 61.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (snap before the piano sounds it and before it is stored). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(studio): Scale notes only for keys played into the lead`.

### Task 11: Detect chords, then ship

**Files:**
- Modify: `ClipDetail.tsx` (button on the lead), `apps/web/src/editor/sequencer/ChordLane.tsx` (a proposal shown highlighted with Apply / Cancel), `TimelineView.tsx` (wire `tracksApi.chordFit` and `setSectionChords`)
- Test: `apps/web/test/detect-chords.test.tsx`

**Interfaces:**
- Consumes: Task 3 `tracksApi.chordFit`, `setSectionChords`; Task 4 `matchingSections` (the same sections switch).

- [ ] **Step 1: Write the failing tests:** Detect chords calls `chordFit(song, section)` and shows the proposal in the chord lane; Apply runs `setSectionChords` with the matching sections and the proposed bars (one undoable edit); Cancel sends nothing; an error from the brain is shown.
- [ ] **Step 2: Run** `pnpm -C apps/web exec vitest run test/detect-chords.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(studio): Detect chords from the lead melody`.
- [ ] **Step 6: Before merging:** full suites `pnpm -C packages/arrangement test`, `pnpm -C apps/brain test`, `pnpm -C apps/web test` → all pass; `pnpm -C apps/web exec tsc --noEmit` → clean.
- [ ] **Step 7: Browser check** on the deployed site (deploy via `deploy.sh` after merging into the deploy branch; the gateway header `X-Gateway-Login` for Playwright): with a stubbed `navigator.requestMIDIAccess`, open a song's lead detail view, place the cursor, step in four notes, record a short take, undo it (old melody and its sung take play again), Detect chords and Apply. Then the owner tries it with the real keyboard in Chrome.
- [ ] **Step 8:** Update the memory and the Agent Notes Casperaki page (one line: playing the lead in from a MIDI keyboard, `playedMelody` param).
