# Piano school on Beyer — release 1 (+ release-2 prep) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild piano school volume 1 (pre-reading start → first Beyer exercises), with parent notes, drawings,
Learn/Check-up/Recital items, MIDI listening with a score follower and an escalating tutor; prepare Casperaki mode
(line bank, Kokoro voice samples).

**Architecture:** The piano `Exercise` grows a `kind` and lesson texts; the shared `SchoolExercisePage` gains two
optional `School` hooks (a lesson panel and a "listening" mode) so drums/production do not change. Following and
tutoring are pure modules (`follow.ts`, `tutor.ts`) driven by a Web MIDI hook; a small Web Audio piano sampler, built
from the concert grand's samples served for a piano exercise, sounds the child's keys and the tutor's "play it" note.

**Tech Stack:** React 19, TypeScript, vitest, Web MIDI API, Web Audio, abcjs (existing Score), Kokoro TTS (Python),
MiniMax-H3-Image on casdgx01.

**Spec:** `docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md`

## Global Constraints

- Exercises, texts and tutor lines are written by hand by the building agent, item by item; no generator script, no LLM drafting.
- Beyer notes kept exactly (repeat signs written out); credit `source: "Beyer Op. 101, No. N"`; public-domain songs credited as now.
- Nothing from Thompson or Bodenmann (texts, tunes, drawings) is copied.
- No fallbacks: missing data, a missing drawing file named in data, or an unknown MIDI pitch is an error.
- No accompaniment; no count-in; no auto-repeat (existing rules).
- Drums and production schools must not change behaviour (`test/schools-pages.test.tsx`, drum tests stay green).
- Web changes ship only through `deploy/datigator/deploy.sh`; never `vite build` in the shared tree; commit only own files by explicit path, never leave anything staged.
- Run targeted tests (`pnpm -C apps/web exec vitest run test/<file>`), not full suites, per commit.

## Review Focus

1. A child who restarts from bar 1 halfway through the piece — the follower must jump back, not count wrong notes. (Task 2 test `restart from the top`.)
2. Two keys pressed at once by a small hand (a cluster) — at most one wrong note counted, the right key within it accepted. (Task 2 test `cluster containing the right key`.)
3. The MIDI keyboard unplugged mid-exercise — the page leaves listening mode and says so, no crash. (Task 4 test `device removed`.)
4. A browser without Web MIDI (iPad Safari) — page works as today, quiet note "This browser cannot hear a keyboard". (Task 4 test `no requestMIDIAccess`.)
5. The tutor never speaks/shows a correction during a run of right notes, and never repeats the same line within its recent window. (Task 3 tests.)

---

### Task 1: Exercise model and checks for kinds, positions and lesson texts

**Files:**
- Modify: `apps/web/src/schools/piano/exercise.ts`, `apps/web/src/schools/piano/checks.ts`
- Test: `apps/web/test/school-checks.test.ts`

**Interfaces:**
- Produces (exercise.ts):
  - `type ItemKind = 'piece' | 'learn' | 'checkup' | 'recital'`
  - `type Position = { right: Readonly<Record<number, Finger>>; left: Readonly<Record<number, Finger>> }` and exported constants `MIDDLE_C_POSITION` (today's FINGER table) and `blackKeyPosition(...)` helpers as needed by volume 1.
  - `Exercise` gains: `kind: ItemKind`, `position: Position`, `notation: 'fingers' | 'staff'`, `parentNote: string`, `childLine: string`, `drawing?: string` (file name under `/schools/piano/drawings/`, only when approved), `paragraphs?: readonly string[]` (learn), `keys?: readonly number[]` (learn: keys lit on the keyboard), `tasks?: readonly CheckupTask[]` (checkup).
  - `interface CheckupTask { readonly say: string; readonly notes: readonly SchoolNote[] }` (the notes that tick it when heard).
  - `Allowed` gains `blackKeys: boolean`.
- `checkExercise(e, previousPlayable)`; `checkVolume` passes the last item with notes as `previous`.

- [ ] Step 1: Tests: position from `e.position` (a black-key position with `blackKeys:true` passes; a black key with `blackKeys:false` fails "black key"); a `learn` item with `notes: []`, `paragraphs` non-empty passes and is skipped for "one new thing"; a `learn` item with no paragraphs fails "learn item needs paragraphs"; `checkup` with no tasks fails; every item needs non-empty `parentNote` and `childLine`; `drawing` must match `/^[a-z0-9-]+\.webp$/`.
- [ ] Step 2: Run, see them fail.
- [ ] Step 3: Implement; `FINGER` lookups become `e.position[hand][pitch]`; notes-only rules (bars filled, leaps, syllables) run only when `notes.length > 0`.
- [ ] Step 4: Run `school-checks.test.ts`; PASS (old volume-1 test will be replaced in Task 6).
- [ ] Step 5: Commit.

### Task 2: Score follower (pure)

**Files:** Create `apps/web/src/schools/piano/follow.ts`; Test `apps/web/test/piano-follow.test.ts`

**Interfaces:**
- `interface Expected { readonly index: number; readonly pitches: readonly number[]; readonly bar: number }` — one step per onset (notes starting together form one step).
- `function expectedSteps(notes: readonly SchoolNote[], meter: 3 | 4): Expected[]`
- `interface FollowState { readonly at: number /* next step index */; readonly done: boolean; readonly missesHere: number }`
- `type FollowEvent = { kind: 'right'; step: number } | { kind: 'wrong'; step: number; played: number } | { kind: 'restart'; to: number } | { kind: 'skip'; from: number; to: number } | { kind: 'ignored' } | { kind: 'done' }`
- `function follow(steps: readonly Expected[], s: FollowState, played: number, heldPitches: ReadonlySet<number>): { state: FollowState; event: FollowEvent }`

Rules (tests pin them): right pitch at `at` → advance; the same pitch as the step just played, within a repeated-key window, when the next step differs → `ignored`; played pitch equals the first step of the current bar or of the previous bar or of step 0, and it isn't the expected one → `restart` to that step; played pitch matches step `at+1` or `at+2` (look-ahead 2) and not `at` → `skip`; otherwise `wrong` (increments `missesHere`, `at` unchanged); a pitch played while another key of the same step is held counts once (cluster).

- [ ] Step 1: Tests: `plays through` (C D E → done); `wrong note keeps the place`; `repeated key ignored`; `skip one note`; `restart from the top` (at step 9, plays step-0 pitch → restart 0); `restart of the current bar`; `cluster containing the right key` (C+D pressed together when D expected → right, no wrong); chord step needs all its pitches.
- [ ] Step 2: Fail. Step 3: Implement. Step 4: Pass. Step 5: Commit.

### Task 3: Tutor (pure) and the line bank

**Files:** Create `apps/web/src/schools/piano/tutor.ts`, `apps/web/src/schools/piano/lines.json` (hand-written), `apps/web/src/schools/piano/lines.ts`; Test `apps/web/test/piano-tutor.test.ts`

**Interfaces:**
- `type Situation = 'start' | 'goodStart' | 'lineDone' | 'pieceDone' | 'pieceDoneWithHelp' | 'wrongHigher' | 'wrongLower' | 'wrongHand' | 'blackInsteadOfWhite' | 'show' | 'playIt' | 'restart' | 'pause' | 'again' | 'checkupTick' | 'recitalCheer'`
- `lines.json`: `{ [S in Situation]: string[] }` with slots `{note}` `{finger}` `{hand}`; ≥20 lines each, ≥40 for `wrongHigher`, `wrongLower`, `lineDone`.
- `type TutorAction = { say: Situation; slots?: Record<string,string>; highlight?: number /* pitch */; playPitch?: number }`
- `function tutorStep(t: TutorState, ev: FollowEvent, step: Expected, ctx: { hand: Hand; fingerOf(pitch): Finger }): { state: TutorState; action?: TutorAction }` — escalation: 1st wrong at a step → wrong* line (direction by played vs expected; black/white; other hand if played pitch belongs to the other hand's position); 2nd → `show` + highlight; 3rd and later → `playIt` + `playPitch`. Encouragement only on `goodStart` (after 4 right in a row from the start), `lineDone` (end of each score line = bar multiple of 4) and `done`. Silence on plain `right`.
- `class LinePicker { constructor(bank, rng: () => number, recent = 20); pick(s: Situation, slots?): string }` — never repeats a line within the last `min(recent, bank[s].length - 1)` picks of that situation; throws on unknown slot or missing slot value.
- Note names for slots: `noteName(pitch): 'C'|'D'|...|'C sharp'…` in lines.ts (child-friendly: "the black key next to C" is out of scope; use "C sharp").

- [ ] Step 1: Tests: silent during a run of right notes; escalation 1→2→3 at the same step, resets after `right`; direction lines; picker never repeats within window over 1000 picks; every bank line's slots are known; each situation has its minimum count.
- [ ] Step 2: Fail. Step 3: Implement + write the bank by hand (warm, short, ages 3–7, never "wrong!"). Step 4: Pass. Step 5: Commit.

### Task 4: MIDI input and the piano sampler

**Files:** Create `apps/web/src/schools/piano/midi.ts` (`useMidiKeyboard`), `apps/web/src/schools/piano/pianoVoice.ts`; Test `apps/web/test/piano-midi.test.ts`

**Interfaces:**
- `useMidiKeyboard(onNote: (e: { pitch: number; velocity: number; on: boolean }) => void): { status: 'unsupported' | 'asking' | 'none' | 'connected' | 'refused'; name?: string }` — wraps `navigator.requestMIDIAccess()`, listens to all inputs, follows `statechange`; pure parser `parseMidi(data: Uint8Array)` exported for tests (note-on vel 0 = off; ignores other messages).
- `pianoVoice`: `load(signal): Promise<void>` builds a sampler from the concert grand: request `school.song` + `playbackApi.forSong` for a piano exercise holding the sampled notes, read the piano inst JSON (`samples[]: {id, note}`) and `payload.samples` urls, decode with Web Audio, `noteOn(pitch, velocity)` / `noteOff(pitch)` picking the nearest sampled note and `playbackRate = 2^((pitch-root)/12)`, release 250 ms. Shares the AudioContext policy of the page (resume on first gesture). Investigate the inst-JSON ↔ sample-key mapping in `packages/engine-adapter` (piano/keys instrument) before writing it.
- Setting "Sound the keyboard here" (on by default, remembered in localStorage) for keyboards with their own speakers.

- [ ] Step 1: Tests: `parseMidi` note-on/off/vel-0/other; hook state `no requestMIDIAccess` → `unsupported`; `device removed` → `none` (fake MIDIAccess).
- [ ] Step 2: Fail. Step 3: Implement. Step 4: Pass. Step 5: Commit.

### Task 5: Page: lesson panel, modes, listening, pre-reading notation

**Files:**
- Modify: `apps/web/src/schools/school.ts` (optional hooks), `apps/web/src/pages/SchoolExercisePage.tsx`, `apps/web/src/pages/SchoolPage.tsx` (mode switch), `apps/web/src/schools/piano/school.tsx`
- Create: `apps/web/src/schools/piano/LessonPanel.tsx`, `apps/web/src/schools/piano/FingerScore.tsx`, `apps/web/src/schools/piano/useListening.ts`, `apps/web/src/schools/piano/mode.ts`
- Test: `apps/web/test/schools-pages.test.tsx` (extend), `apps/web/test/piano-listening.test.ts`

**Interfaces:**
- `School` gains optional `Lesson?: ComponentType<{ exercise: E }>` (rendered between the heading bar and the score, both normal and full screen collapsed to one line) and optional `useListen?: (exercise: E) => ListenState | undefined` where `ListenState = { beat: number | undefined; highlightPitch?: number; message?: string; done: boolean; again(): void }`. When `useListen` returns a state, the page uses its `beat` for score/hands instead of the play clock, and shows `message`.
- `school.playable(e)`: items without notes hide Play/practice controls and the score; the instrument shows `keys` lit.
- `mode.ts`: `type SchoolMode = 'parent' | 'casperaki'`; `useSchoolMode()` in localStorage key `casperaki.school.mode`. Release 1 shows the switch with Casperaki disabled ("coming soon") until `voices` exist (Task 8).
- `LessonPanel`: drawing (left/behind, `object-contain`, ≤35% width on desktop; above the score on narrow screens, max-h 22vh), parent note (parent mode), credit, Learn paragraphs, Check-up task list with ticks (heard via MIDI, or tapped by the parent).
- `FingerScore` (`notation: 'fingers'`): a row per bar of big finger numbers in hand colours over coloured key dots; current step highlighted from `beat`; colours = the Keyboard's finger colours (export them from LearnView if not exported).
- `useListening`: with a connected keyboard, the page starts waiting at step 0 ("Play when you're ready"); Listen button plays the piece (existing Play) and following resumes after it ends; `follow` + `tutorStep` + `LinePicker`; parent mode shows the line as text, highlights `highlightPitch` on Keyboard and score; `playPitch` → `pianoVoice.noteOn`; at the end shows the cheer and "Again" / "Next one".
- Keyboard indicator in the exercise bar: "Keyboard: <name>" / "No keyboard".

- [ ] Step 1: Tests: a learn item page renders paragraphs and no Play button; a fingers-notation item renders finger numbers not an abcjs staff; parent note text present; drawing `<img src="/schools/piano/drawings/<file>">` only when `drawing` set; drum exercise page unchanged (existing tests). `piano-listening.test.ts`: the listening reducer (pure part of `useListening`) maps a played sequence with a restart and a wrong note to beats and messages.
- [ ] Step 2: Fail. Step 3: Implement. Step 4: Pass + `pnpm -C apps/web typecheck`. Step 5: Commit.

### Task 6: Volume 1 content and volume titles

**Files:** Replace `apps/web/src/schools/piano/volume1.ts`; Modify `volumes.ts`; Replace `apps/web/test/school-volume1.test.ts`

Content (hand-written; order fixed here, words/texts the writer's):
1. learn — Your fingers have numbers (both hands, 1 = thumb).
2. learn — Black keys in twos and threes (`keys` = all black keys in view).
3. piece, fingers — RH on the two black keys (C♯4 f2, D♯4 f3), rhyme.
4. piece, fingers — RH three black keys: Hot Cross Buns (A♯4 G♯4 F♯4, f4 f3 f2), Traditional.
5. piece, fingers — LH three black keys below middle C: Hot Cross Buns (A♯3 G♯3 F♯3, f2 f3 f4).
6. learn — High and low (listen: C6 then C2 examples as notes).
7. learn — Finding middle C (`keys` [60]).
8. piece, fingers — RH thumb on middle C, quarter notes (rhyme).
9. piece, fingers — LH thumb on middle C.
10. piece, fingers — RH C D.
11. piece, fingers — LH C B.
12. piece, fingers — RH C D E: Hot Cross Buns (E D C).
13. piece, fingers — LH C B A: Hot Cross Buns (A B C? no: thumb C → 1, B 2, A 3; tune 3 2 1 = A B C).
14. learn — Long notes: walk (1 beat), stop (2 beats), wait (4 beats).
15. piece, fingers — Mary Had a Little Lamb (RH C D E, quarters/halves), Traditional.
16. piece, fingers — LH with half notes (rhyme).
17. learn — Meet the staff: lines, spaces, middle C on its own little line; Beyer's "Elements" in our words.
18. piece, staff — Beyer No. 1 (C D C D ×2 | C whole), RH, Beyer's touch advice as parent note.
19. piece, staff — Beyer No. 2 (3/4: C D E ×2 | C dotted half).
20. piece, staff — Beyer No. 3 (3/4: E D C ×2 | E dotted half — verify the last note from the score).
21. piece, staff — Beyer No. 4 (C D E D ×2 | C whole).
22. piece, staff — LH C B A on the bass staff (rhyme).
23. piece, staff — Au clair de la lune, hands taking turns (C C C D | E – D – | C E D D | C – –), Traditional.
24. checkup — show finger 3; two black keys; middle C with LH thumb; C D E with RH.
25. recital — Mary Had a Little Lamb on the staff, both hands taking turns.

Volume titles: 1 "Finding the Keys"; 2 "The Right Hand"; 3 "The Left Hand"; 4 "Both Hands Together"; 5 "Further Afield"; 6 "Quick Notes"; 7 "The Bass Clef"; 8 "First Recital" (topics from the spec's volume plan).

- [ ] Step 1: New `school-volume1.test.ts`: `checkVolume` clean; 25 items numbered; kinds in the order above; items 18–21 credited "Beyer Op. 101, No. 1..4" with exactly Beyer's pitches; every item has parentNote and childLine; fingers notation for 3–16, staff from 18.
- [ ] Step 2: Fail. Step 3: Write content. Step 4: Pass; `schools-pages.test.tsx` updated for 25 items. Step 5: Commit.

### Task 7: Drawings

**Files:** Create `apps/web/public/schools/piano/drawings/*.webp`; script `apps/web/scripts/piano-drawings.md` (prompts list, one per item, plus the fixed style prompt)

- [ ] Step 1: Write one style prompt ("black-and-white pen-and-ink illustration for a children's piano book, clean lines, white background, gentle, no text, no letters") and a subject line per item from its story.
- [ ] Step 2: Generate on casdgx01 with `h3image_still.py` at 1536x1536 (no reference pictures), copy back, convert to WebP ≤150 KB.
- [ ] Step 3: Give the owner scp lines to review. Only approved files get a `drawing` field (release 1 ships approved ones; none approved → none set).
- [ ] Step 4: Commit the approved WebPs + data.

### Task 8: Kokoro voice samples (release-2 prep)

**Files:** `apps/models/services/school-voice/` (uv venv on Linux fs, `kokoro` + `misaki[en]` from PyPI, weights `hexgrad/Kokoro-82M`), `say.py TEXT OUT VOICE`

- [ ] Step 1: Set up venv, render three sample voices (`af_heart`, `bf_emma`, `am_michael`) saying the same three lines from the bank.
- [ ] Step 2: Give the owner scp lines; release 2 (record bank + childLines, enable Casperaki mode) waits on the choice.

### Task 9: Deploy and browser check

- [ ] Step 1: `pnpm -C apps/web typecheck` and targeted tests green.
- [ ] Step 2: Commit own files; run `deploy/datigator/deploy.sh` (refuses on dirty tree: ask the session whose files block it).
- [ ] Step 3: Browser check on casperaki.com (X-Gateway-Login header) — volume 1 items 1, 3, 17, 18, 24 render; learn page has no Play; MIDI listening checked by a fake MIDI input in Playwright (`navigator.requestMIDIAccess` stub) driving a restart and a wrong note.
- [ ] Step 4: Update memory `piano-school.md` and the Agent Notes topic page.
