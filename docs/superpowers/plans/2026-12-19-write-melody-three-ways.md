# Write melody three ways Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New song offers Casperaki with or without melody; Write melody offers Casperaki, AI (form kept, AI chords taken) and Hum; the AI's rhythm is recut to the words.

**Architecture:** The pure song logic lives in `packages/arrangement` (AI melody storage + recut, fitting an AI section to a song section, applying it with re-generated chord tracks, a hummed melody per kind). The brain runs the AI as a background task on the song (`aiMelody`), whose result goes in through `resultInto` like every task. The web adds the choice to the Write melody dialog; Hum opens the Hum a song page for the song's section kind.

**Tech Stack:** TypeScript, zod, vitest, React, react-query.

**Spec:** docs/superpowers/specs/2026-12-19-write-melody-three-ways-design.md

## Global Constraints

- The UI says "AI", never "ACE".
- No fallbacks: unknown or missing input throws with a message naming it.
- Every section of a kind shares its melody (Write melody semantics).
- Arrangement `dist/` must be rebuilt (`pnpm -C packages/arrangement build`) before brain/web tests that use new exports.
- No local `vite build`; ship with `deploy/datigator/deploy.sh`.

## Review Focus

- A sung section with an odd number of bars (AI form: bridge 9, pre-chorus 5): the recut covers the even bars; the last bar is left without vocal notes, no error.
- A line too long for the recut (over 11 syllables in two bars): the error names the section and line.
- A chosen kind the AI did not write: the task fails at "Fitting it to the song", naming the kind.
- A score in another key than the song's: fails naming both keys.
- Hum page opened for a song section kind whose section is shorter than 8 bars (4): only the first 4 bars go in.

---

### Task 1: AI melody storage and recut to words (arrangement)

**Files:** Create `packages/arrangement/src/vocals/ai-melody.ts`; export from `src/index.ts`. Test `packages/arrangement/test/ai-melody.spec.ts`.

**Produces:**
- `AI_MELODY_PARAM = 'aiMelody'`; `AiMelodySchema`: record section name → `{ bars: int>0, notes: {start, duration>0, midi int}[] }`; `aiMelodyOf(params?: Record<string, unknown>): AiMelody`.
- `wordsOnAiMelody(ai: {bars, notes}, lines: readonly string[], opts: { bpm: number }): PlayedNote[]` — the even bars `bars - bars % 2` cut into lines (`lines.length * 2` must equal them, else throw naming counts); `recutRhythm(notesAsPrecedent('ai', evenBars, notesIn), lines, { bpm, bars: evenBars })`; each recut note's midi = the AI note sounding at its start, else the nearest AI note by start.

- [ ] Tests: 8-bar AI line of 16 eighth notes + 4 lines of 5 syllables → 20 notes, every note's midi is an AI pitch; a 9-bar section with 4 lines → no note starts at or after beat 32; 3 lines for 8 bars throws /3 lines for 8 bars/.
- [ ] Implement, test, commit.

### Task 2: Write lyrics recuts AI sections (arrangement)

**Files:** Modify `packages/arrangement/src/edits/vocal-edits.ts` (`applyLyricsFirst`). Test in `ai-melody.spec.ts`.

- [ ] A type whose sections all have an `aiMelody` entry: each section's words go on `wordsOnAiMelody` of its own entry; those notes become its `playedMelody` (words placed with `refitLyrics`); written lyrics stored as for other types. Test: an AI song's chorus gets new 4 lines → every chorus note carries a syllable, pitches from the AI melody.
- [ ] Commit.

### Task 3: New song AI uses the recut (brain)

**Files:** Modify `apps/brain/src/aiSong/aiSongBuild.ts`; tests `apps/brain/test/ai-song-build.spec.ts`.

- [ ] Sung sections store `aiMelody` (the AI notes) and get `playedMelody` = `wordsOnAiMelody` over `lyricsForScore` lines (lines = (bars - bars%2)/2, cyclic as now). Test: rock-real fixture → no lead note without a word.
- [ ] Commit.

### Task 4: Fitting and applying an AI score to an existing song (arrangement)

**Files:** Create `packages/arrangement/src/edits/ai-melody-edit.ts`; export. Test `packages/arrangement/test/ai-melody-edit.spec.ts`.

**Produces:**
- `AiSectionSchema` `{ type: string; chords: string[][]; vocal: {start,duration,midi}[] }` (chords: one array of 4 per bar).
- `fitAiSection(s: AiSection, bars: number): { chords: string[][]; vocal: Note[] }` — longer: cut at `bars`; shorter: its bars again from its start until full (notes copied with offset; notes crossing the end cut).
- `applyAiMelody(working: Song, ai: { types: string[]; sections: Record<type, AiSection> }): Song` — for each song section of a chosen type: `chords` param and `aiMelody` from `fitAiSection`; words: the section's written lyrics (throws `TrackEditError(400,'no_words',…)` naming a section without words); `playedMelody` via `wordsOnAiMelody`; then orchestrate the new params, and splice into `working`, in those sections only, every track whose regenerated notes differ from `orchestrate(old params)` (hand edits to unchanged tracks stay); `recordParams`.
- [ ] Tests: fit 12→8 bars and 4→8 bars; apply on a generated bright pop song for `chorus` → chorus chords equal the AI's, verse untouched, every chorus vocal note has a word.
- [ ] Commit.

### Task 5: The `aiMelody` task (brain)

**Files:** Create `apps/brain/src/aiSong/aiMelodyTask.ts`; modify `tasks.ts`, `store.ts` (TaskKind), `routes/tasks.ts` (`POST /api/songs/:id/ai-melody` body `{song, types}`). Test `apps/brain/test/ai-melody-task.spec.ts`.

- Steps: `lyrics` 'Writing lyrics' (only when a chosen kind has a section without words: Write lyrics' request for those types, applied with `applyLyricsFirst` to the snapshot), `score` 'AI is writing the melody and chords' (`aceLyricSheet` over the song's form and written lyrics, song key/bpm), `read` 'Reading the score', `fit` 'Fitting it to the song' (first AI section per chosen type; missing type throws "The AI wrote no <kind>"; key ≠ song key throws naming both).
- Result `{ lyrics?: LyricsByType, ai: { types, sections } }`; `resultInto`: `applyLyricsFirst` (when lyrics) then `applyAiMelody`.
- [ ] Tests with fake ACE: result goes in (chorus chords changed); missing kind fails on fit.
- [ ] Commit.

### Task 6: New song: Casperaki with or without melody

**Files:** `apps/brain/src/routes/songs.ts` (`melody?: boolean`), `apps/web/src/editor/GenerateDialog.tsx`, `apps/web/src/api/songs.ts`; tests `apps/web/test/ai-song.test.ts`, brain songs route spec.

- Creativity values `'casperakiMelody' | 'casperaki' | 'ai' | 'hum'`, labels "Casperaki (backing track and melody)" (default) and "Casperaki (backing track only)"; Start empty only under backing only.
- [ ] Test: `melody: true` song shows its vocal melody; absent → empty vocals. Commit.

### Task 7: Write melody dialog with Creativity; AI and Hum from the editor (web)

**Files:** `apps/web/src/editor/sequencer/MelodyDialog.tsx`, `TimelineView.tsx`, `apps/web/src/api/tasks.ts`, `layout/TasksMenu.tsx`.

- Dialog: Creativity select (Casperaki, AI, Hum; AI/Hum per `aiSongOffered`/`humSongOffered`), then kinds (Hum: one kind, radio). Casperaki: today's edit. AI: save then `tasksApi.startAiMelody(songId, song, types)`, progress window from the task's steps (SongProgressDialog), applied when ready like Write lyrics. Hum: save, then navigate `/hum?song=<id>&type=<kind>`.
- Always offered, also on an empty Vocal track.
- [ ] Web test for the dialog's choices; commit.

### Task 8: Hum page for a song's section kind

**Files:** `apps/web/src/pages/HumSongPage.tsx`, `apps/web/src/api/hum.ts`; brain `routes/hum.ts` (`POST /api/songs/:id/hum-melody {type, melody}`); arrangement `applyHummedMelody(working, type, notes)` in `edits/ai-melody-edit.ts`.

- With `?song&type`: tempo = song bpm (fixed), genre hidden; after analysis each version is completed over the song's chords for that kind's first section (16 half bars from its chords, first 8 bars, tiled when shorter) with the hummed bars kept; the chord choices are hidden; the button "Use this melody" posts the version's melody, the brain applies `applyHummedMelody` (every section of the kind: the 8 bars tiled/cut to its length as `playedMelody`, words refitted) and saves a version; the page goes back to `/editor/<id>/timeline`.
- [ ] Arrangement test for `applyHummedMelody` (16-bar section takes the 8 bars twice; 4-bar the first 4); commit.

### Task 9: Docs, deploy notes

- [ ] Update the spec (Hum opens the page), memory, Agent Notes; commit; push.
