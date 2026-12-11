# Line Takes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A changed lead note greys only the sung line it is in (silent in the take, stand-in piano there), and the user
can re-sing only selected lines, each line kept as its own recording and the section rebuilt from its lines.

**Architecture:** Line grouping, line fingerprints and staleness live in `@casperaki/song-schema` so the brain, the
engine adapter and the web agree. The vocals service writes one raw file per sung line and can sing only some lines
and rebuild a section from kept and new line files. The brain stores line files and a per-take `lines` record, runs
lines-only re-sings, and plays takes with gaps over out-of-date lines.

**Tech Stack:** TypeScript (zod, vitest), Python 3 (numpy, soundfile, pytest), React (@teamsuzie/ui ContextMenu), abcjs.

**Spec:** `docs/superpowers/specs/2026-12-11-line-takes-design.md`

## Global Constraints

- No fallbacks: what cannot be honoured fails loud with a plain message (global CLAUDE.md).
- Sing never changes the mix: a lines re-sing encodes with the take's recorded `gainDb`, no new LUFS match.
- Lines play to their end or are shortened, never faded (END_RAMP_S stays 10 ms).
- Line = `phrase_groups` rule (4-bar block or a rest ≥ 1 beat) on the **sung** notes (after the stress-lengths rule).
- Old takes (no `lines`) keep whole-section staleness; partial re-sing refused with: "Sung before line takes: sing this
  section once to re-sing single lines".
- A tempo or chord change makes the whole take out of date, as today.
- Shared tree: never leave changes staged; commit only your files. Restart svc-vocals after pipeline changes
  (`tmux kill-session -t svc-vocals`, wait for port 16514 to free, `~/apps/casperaki/deploy/datigator/start.sh svc-vocals`).
  Rebuild `packages/song-schema` and `packages/arrangement` dist after src changes (`pnpm -C packages/<p> build`).
- Targeted tests only (owner rule); no local vite build (deploy via `deploy.sh`, run by the owner).

## Review Focus

1. Choruses sharing one take where only one chorus's line changed: re-singing it must leave the other chorus's audio
   untouched (it is split off with the old line files). Test in Task 5.
2. Moving the first note of line k+1 earlier greys line k as well (its last note is fitted against it). Test in Task 2.
3. An old take (no `lines`): the menu item is disabled with the old-take message and the brain answers 409. Tests in
   Tasks 5 and 7.
4. A note change that splits one line into two: only those lines grey, later lines stay fresh (matched by time, not
   number). Test in Task 2.
5. The song changes while a lines re-sing runs: refused as Sing is (`SongChangedError`, "sing again"). Test in Task 5.

---

### Task 1: Sung notes and lines in song-schema

**Files:**
- Create: `packages/song-schema/src/sung-lines.ts`
- Create: `packages/song-schema/test/fixtures/sung-lines.json` (shared table: `[{name, notes:[{start,duration}], groups:number[][]}]`, groups as note indexes; at least: one 4-bar block, a split at a 1-beat rest, no split at 0.99, a block boundary at beat 16, a note crossing beat 16)
- Create: `packages/song-schema/test/sung-lines.spec.ts`
- Create: `apps/models/services/vocals/tests/test_sung_lines_table.py`
- Modify: move `stressGetsTheLength` (`packages/arrangement/src/vocals/stress-lengths.ts`) and the lane reading of `laneNotes` (`apps/brain/src/sing/plan.ts:78`) into song-schema; arrangement and brain re-export / call the moved code (no behaviour change; brain keeps throwing its `SingError` messages by wrapping).

**Interfaces:**
- Produces: `sungLines(notes: readonly {start:number; duration:number}[]): number[][]` (note indexes per line, notes sorted by start); `leadSungNotes(song: Song, segment: string): {phrased: boolean; notes: SungNote[]}` (what `sungNotesOf` returns today); `SungNote` type moved with it.

- [ ] **Step 1: Write the failing tests**: `sung-lines.spec.ts` runs every fixture row through `sungLines` and expects its `groups`; `test_sung_lines_table.py` runs every row through `soulx.phrase_groups` and expects the same groups (indexes).
- [ ] **Step 2: Run** `pnpm -C packages/song-schema exec vitest run test/sung-lines.spec.ts` (FAIL: not defined) and `cd apps/models/services/vocals && .venv/bin/python -m pytest -q tests/test_sung_lines_table.py` (PASS: it pins the Python rule).
- [ ] **Step 3: Implement** `sungLines` as an exact port of `phrase_groups` (`soulx.py:45-58`), and move `leadSungNotes`/`stressGetsTheLength`.
- [ ] **Step 4: Run** both tests plus `apps/brain/test` specs that cover planning (`npx vitest run test/sing-plan*`) and arrangement's stress-lengths spec: PASS.
- [ ] **Step 5: Build** song-schema and arrangement dist; commit.

### Task 2: Line fingerprints, take schema and staleness

**Files:**
- Create: `packages/song-schema/src/line-takes.ts`
- Modify: `packages/song-schema/src/schemas/ai-artifact.ts` (soulx-vocal: optional `lines`, optional `gainDb`)
- Modify: `packages/song-schema/src/vocal-take-input.ts`, `packages/song-schema/src/vocal-takes.ts`
- Test: `packages/song-schema/test/line-takes.spec.ts`

**Interfaces:**
- Consumes: `sungLines`, `leadSungNotes` (Task 1).
- Produces:
  - `TakeLine = {index:number; startBeat:number; endBeat:number; fingerprint:string; uri:string; sha256:string; startSample:number; sampleRate:number}`; artifact `lines?: TakeLine[]` (only kind soulx-vocal, instrument Vocal), `gainDb?: number` (required when `lines` is present).
  - `lineCanonical(notes: SungNote[], fitTo: number | null): string` (stable JSON of the line's notes `{start,duration,midi,word,phonemes}` relative to the section and `fitTo` = the next line's first note start in beats, or for the last line the next section's first sung note in beats from this section's start, `null` when nothing is sung after).
  - `sectionCanonicalForLines(song, segment, track): string`: `{bpm, bars (with chords), lane minus every vocalNote's note/start/duration/word/phonemes}`.
  - `isTakeFresh(song, a)`: takes with `lines` compare `conditioning.hashes[0]` to sha256 of `sectionCanonicalForLines`; others as today.
  - `staleLines(song, take): {stale: Array<{startBeat:number; endBeat:number}>; fresh: TakeLine[]}`: current lines (from `leadSungNotes` + `sungLines`) matched to recorded lines by equal first-note start and end beat; a current line is stale when unmatched or its `lineCanonical` sha256 differs. Sync hashing via `node:crypto` here; export `lineCanonical` so the web hashes with WebCrypto.

- [ ] **Step 1: Write failing tests** in `line-takes.spec.ts` (build a song with `orchestrate` + `applyLyricsFirst` as `packages/arrangement/test/lead-pitch-edit.spec.ts` does, attach a take whose `lines` are made from the current notes):
  - `a pitch change greys only its line`: move one note's midi in line 1 → `stale` has line 1's range only; `isTakeFresh` stays true.
  - `moving the next line's first note greys the line before`: shift line 2's first note start by 0.5 → lines 1 and 2 stale.
  - `a split greys only the lines involved`: insert a 1-beat rest inside line 1 → the two new lines stale, line 3 fresh.
  - `a tempo or chord change makes the whole take stale`: `isTakeFresh` false.
  - `an old take keeps whole-section staleness`: a take without `lines` and an edited note → `isTakeFresh` false.
- [ ] **Step 2: Run** `pnpm -C packages/song-schema exec vitest run test/line-takes.spec.ts`: FAIL.
- [ ] **Step 3: Implement** the interfaces above; schema refine: `lines` only on soulx-vocal, `gainDb` present with `lines`.
- [ ] **Step 4: Run** the spec plus `test/vocal-takes*.spec.ts`: PASS. Build dist; commit.

### Task 3: Vocals service: line files and lines-only singing

**Files:**
- Modify: `apps/models/services/vocals/pipeline/soulx.py` (`Singer.sing`), `pipeline/sing.py` (`check_params`, `_sing`, `run`, sing.json)
- Test: `apps/models/services/vocals/tests/test_soulx_phrases.py`, `tests/test_sing.py`

**Interfaces:**
- Job input per section gains `line_of_note: int[]` (one per note, the brain's `sungLines` index; required), and optional `sing_lines: int[]` with `kept_lines: [{index, file (absolute path, 24 kHz mono wav), start_sample}]` covering every line not in `sing_lines`.
- `Singer.sing(notes, bpm, bars, section, rest_after, only: set[int] | None = None, kept: dict[int, tuple[np.ndarray,int]] | None = None) -> tuple[np.ndarray, list[dict]]`: returns the section buffer and `[{index, start_sample, audio}]` for every line (sung or kept); only lines in `only` are sung; kept lines are added at their `start_sample` unchanged.
- `sing.json` takes of the lead gain `lines: [{index, file, start_sample, sample_rate}]` (files `<seg>_line<k>.wav`, 24 kHz mono, written for every line of the section, kept ones copied).

- [ ] **Step 1: Write failing tests** (stub singer as the existing tests do):
  - `test_line_indexes_must_match_the_service_grouping`: a `line_of_note` that disagrees with `phrase_groups` → `check_params` raises ValueError naming the section and the first differing note.
  - `test_only_chosen_lines_are_sung_and_kept_lines_are_placed_unchanged`: `only={1}`, `kept={0: (a0, s0)}` → `model.infer` called once (line 1); buffer at `s0` equals `a0` sample for sample; returned lines list has both.
  - `test_every_line_is_written_as_its_own_file`: `run` (stubbed singer) writes `<seg>_line0.wav`… and lists them in sing.json with `start_sample` and `sample_rate`.
  - `test_kept_lines_must_cover_every_line_not_sung`: missing kept line → ValueError.
- [ ] **Step 2: Run** `.venv/bin/python -m pytest -q tests/test_soulx_phrases.py tests/test_sing.py`: the new tests FAIL.
- [ ] **Step 3: Implement**: in `Singer.sing`, keep each phrase's final placed audio (after stretch) and its `i0`; skip singing for lines not in `only` and place the kept audio instead. `_sing` passes `only`/`kept` from the section params and writes the line files; tightening, harmonies, formant, chain and levels run unchanged on the rebuilt buffer.
- [ ] **Step 4: Run** the vocals tests (`tests/test_render_phrase.py tests/test_soulx_phrases.py tests/test_sing.py tests/test_sung_lines_table.py`): PASS. Commit. Restart svc-vocals.

### Task 4: Brain: storing line takes

**Files:**
- Modify: `apps/brain/src/sing/singTask.ts` (`singParams`, `SingJsonSchema`, `storeTakes`, `SungTake`), `packages/arrangement/src/edits/vocal-edits.ts` (`applySungVocals`)
- Test: `apps/brain/test/sing-task.spec.ts` (or the existing sing task spec), `packages/arrangement/test/vocal-edits*.spec.ts`

**Interfaces:**
- Consumes: `sungLines`, `lineCanonical`, `sectionCanonicalForLines`, `TakeLine` (Tasks 1-2); sing.json `lines` (Task 3).
- Produces: `SungTake.lines?: TakeLine[]`, `SungTake.gainDb: number`; every new lead take artifact carries `lines`, `gainDb`, and `conditioning.hashes[0] = sha256(sectionCanonicalForLines)`. Line files stored as `<BRAIN_VOCAL_TAKES_DIR>/<sha>.flac` (ffmpeg, lossless), uri `vocal-take:<sha>.flac`. Reused sections get the same `lines` and `gainDb`.

- [ ] **Step 1: Write failing tests**: `singParams` sends `line_of_note` equal to `sungLines` of the sung notes; `storeTakes` stores one `.flac` per line and returns `lines` with fingerprints from `lineCanonical` (fitTo per the spec) and `gainDb` = the job's lead gain; `applySungVocals` writes them onto the artifact and a reused section's artifact.
- [ ] **Step 2: Run** the specs: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the specs and `test/tasks.spec.ts -t sing`: PASS (the pre-existing failures listed in the spec handover stay as they were). Build arrangement dist; commit.

### Task 5: Brain: re-singing lines

**Files:**
- Modify: `apps/brain/src/sing/plan.ts`, `apps/brain/src/sing/singTask.ts`, `apps/brain/src/tasks/tasks.ts` (sing options), `apps/brain/src/vocalFx/vocalFxTask.ts`
- Test: `apps/brain/test/sing-lines.spec.ts`

**Interfaces:**
- Sing task option `lines?: {section: string; indexes: number[]}[]` (indexes into the current `sungLines` of that section; `sections` must then equal the sections named in `lines`).
- Refusals (TaskError 409, codes and messages): `old_take` "Sung before line takes: sing this section once to re-sing single lines"; `section_changed` "The tempo or chords changed: sing the whole section"; `no_line` "No sung line there".
- Plan: per section, the kept line files of the fresh lines (from the take's `lines`, matched as in `staleLines`), `sing_lines` = chosen indexes ∪ none else.
- Chorus reuse: the re-sing applies to every section sharing the take whose current sung notes for the chosen lines equal the re-sung section's; any other sharing section first gets its own artifact (same files, `id` with its segment) and is left out.
- Store: lead and variants encoded with the take's `gainDb`; drop chops cut again (`makeDropChops`) where the genre has drops.
- Effects: after the take goes in, start the vocalFx task with `place` = every effect of the re-sung sections not on a re-sung line (same segment, line, notes, effect, `replaces` its id), allowing `replaces` of an effect whose take was re-sung (extend `placeInputProblem`); effects on re-sung lines: approved ones placed the same way, others dropped (genres with automatic effects then choose again as after Sing).

- [ ] **Step 1: Write failing tests** (`sing-lines.spec.ts`, stub service as the existing sing task spec does):
  - `refuses an old take` (409 old_take), `refuses a tempo change` (409 section_changed), `refuses an index with no line` (409 no_line).
  - `sends only the chosen lines and the kept line files of the others`.
  - `re-sings one chorus without touching a chorus that did not change` (chorus2 changed, chorus1 shares the take: chorus1 keeps an artifact with the old files and output sha).
  - `encodes with the take's gainDb` (no LUFS measurement call).
  - `a song changed while it ran is refused as Sing is` (SONG_CHANGED).
  - `effects off the re-sung lines are placed again with replaces`.
- [ ] **Step 2: Run**: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run test/sing-lines.spec.ts` and the sing/vocalFx task specs: PASS. Commit.

### Task 6: Playback: gaps and the stand-in piano per line

**Files:**
- Modify: `packages/engine-adapter/src/audio-clips.ts` (`buildVocalClipsInsts`), `packages/arrangement/src/edits/vocal-piano.ts` (`wordlessMelodyAsPiano`), `packages/song-schema/src/vocal-takes.ts` (`isVocalFxPlaying`)
- Test: `packages/engine-adapter/test/audio-clips*.spec.ts`, `packages/arrangement/test/vocal-piano*.spec.ts`

**Interfaces:**
- Consumes: `staleLines` (Task 2).
- A lead take with stale lines plays as `TimedAudioClip` windows covering only fresh time, 10 ms crossfades (as `vocalFxClips`); the silent window of a stale line runs from its first note minus `LEAD_REST_SEC` (0.25 s) to the next fresh line's window start. The same windows apply to the section's backing takes.
- The stand-in piano plays the lead notes inside stale-line ranges of sections whose take is otherwise fresh; whole sections as today otherwise.
- `isVocalFxPlaying` is false for an effect whose moment lies in a stale line.

- [ ] **Step 1: Write failing tests**: clips of a take with line 2 stale have a gap over line 2 for lead and backings; the stand-in piano has only line 2's notes in that section; an effect on line 2 does not play, one on line 1 does.
- [ ] **Step 2: Run**: FAIL. **Step 3: Implement.** **Step 4: Run**: PASS. Build dists; commit.

### Task 7: The detail view: grey lines and Re-sing

**Files:**
- Modify: `apps/web/src/editor/singing.ts` (stale lines per section, WebCrypto), `apps/web/src/editor/sequencer/ClipDetail.tsx` (PianoRoll grey notes, Score grey notes, banner, context menu), `apps/web/src/editor/sequencer/Score.tsx` (grey classes on given note beats), `apps/web/src/editor/TimelineView.tsx` (start the task), `apps/web/src/api/tasks.ts` (`startSing` with `lines`)
- Test: `apps/web/test/stale-lines.test.ts`, `apps/web/test/clip-detail-cursor.test.tsx` (menu rule)

**Interfaces:**
- Consumes: `lineCanonical`, `sungLines`, `leadSungNotes` (Tasks 1-2); task option `lines` (Task 5).
- `staleLinesOf(song, segment): Promise<{stale: {startBeat:number; endBeat:number}[]; lineTakes: boolean}>` in singing.ts.
- `resingMenu(sel, stale, lines, opts): {label: string; indexes: number[]; disabled?: string}[]`: with a selection, "Re-sing these lines (K)" (lines the range touches); without, "Re-sing the changed lines (N)" when N > 0; disabled with the old-take message when the take has no `lines`, with "Sing is running" while a task runs on the song.
- Grey: piano roll notes in stale ranges get the grey of `layout.ts` (the clip grey); score notes and words in stale ranges get a grey class. Banner above the view: "N lines changed since they were sung — select them and right-click to re-sing".

- [ ] **Step 1: Write failing tests** for `staleLinesOf` (same cases as Task 2's first two) and `resingMenu` (selection touching 2 lines → K=2; no selection with 1 stale → "Re-sing the changed lines (1)"; old take → disabled with the message; task running → disabled).
- [ ] **Step 2: Run** `npx vitest run test/stale-lines.test.ts test/clip-detail-cursor.test.tsx`: FAIL.
- [ ] **Step 3: Implement**, the menu on right-click in the piano roll's ruler and note area and in the score (the score's drag selection or the cursor's line).
- [ ] **Step 4: Run** the tests and `npx tsc --noEmit -p apps/web`: PASS. Commit.

### Task 8: End to end on the owner's song

- [ ] **Step 1:** Restart svc-vocals; ask the owner to deploy (`~/apps/casperaki/deploy/datigator/deploy.sh`).
- [ ] **Step 2:** On "If I was boss": Sing chorus 1 (makes a line take); in a browser (dev server on another port against the live brain, as in earlier checks), move a note in line 2 of chorus 1: line 2 grey in roll and score, the banner says 1 line; playback has the voice elsewhere and the piano on line 2.
- [ ] **Step 3:** Right-click → "Re-sing the changed lines (1)": the task sings one line (vocals log shows one SoulX line for chorus1); afterwards no grey lines, the other lines' singing unchanged (compare the kept line files' sha256 before/after: equal).
- [ ] **Step 4:** Report to the owner with the scp line for the before/after takes.
