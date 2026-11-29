# Piano School (Volume 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Schools area in the Casperaki web app with a piano school whose volume 1 (20 hand-written exercises
for a small child) plays each exercise on the concert grand. The score is shown on a grand staff and two animated 3D
hands play it.

**Architecture:**
- The exercises are typed data in the web app, checked by unit tests against per-exercise allowed sets.
- The page reuses the Learn view's pieces (Score/notation, Keyboard, PianoHand, play clock, metronome), extended for:
  hand-assigned grand staff, 3/4, dynamics, a left hand, and shared practice controls.
- The audio comes from a small brain endpoint that turns an exercise's notes into a one-track concert-grand song,
  played through the existing playback API and pattern player.

**Tech Stack:** React + Vite + Tailwind (apps/web), abcjs, three.js, Express + zod (apps/brain), vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-piano-school-design.md`

## Global Constraints

- No fallbacks, no silent catch, no default for a missing value; fail loud with a message naming what is wrong
  (owner's global rule).
- Exercises are written by hand. No generator and no LLM drafting. Only the general flow of a classic beginner
  method is borrowed: no copied pieces, texts or pictures.
- Volume 1 rules (spec, "Volume 1"): both thumbs on middle C (MIDI 60). Right hand C D E F G = fingers 1–5; left hand
  C B A G F = fingers 1–5. No black keys. Never both hands at once. Only that exercise's "new thing" is new.
- Hand, not pitch, decides the staff: the left hand's middle C is written on the bass staff.
- Reuse, don't copy: the Learn view's Score/notation, Keyboard, PianoHand/pianoHandScene, play clock, metronome and
  practice controls are extended or extracted into shared modules, never duplicated. UI primitives come from
  `@teamsuzie/ui` where one exists (AGENTS.md).
- Playback is on the concert grand `LEARN_PIANO_ID` (3bfd84c45f983872). Dynamics are audible (p and f set velocity).
- Devices: computer and tablet (landscape and portrait). Touch-sized controls (at least 44 px). The 3D hands must run
  smoothly on a tablet.
- English texts. Visible to all signed-in users.
- Repo rules:
  - Work happens in the worktree `~/apps/casperaki-school` (branch `feat/piano-school` from `feat/full-flow`).
  - Commit only your own paths.
  - No `vite build` in the shared tree; ship only via `deploy/datigator/deploy.sh`.
  - The arrangement package's consumers read its `dist/`: run `pnpm -C packages/arrangement build` after changing
    its src.

## Review Focus

1. **Left hand on middle C:** a note at MIDI 60 played by the left hand must engrave on the bass staff with the left
   hand's finger, not on the treble staff (today's split is by pitch, `SPLIT_PITCH = 60`). Owned by Task 3.
2. **3/4 exercises (16 onward):** bars, the metronome accent, the count-in and the loop length must all be 3 beats,
   not 4. Today notation and the preview assume 4/4. Owned by Tasks 3, 4 and 6.
3. **A staff that rests throughout** still shows a whole-bar rest in every bar (an empty staff looks broken to a
   child). Owned by Task 3.
4. **Practice tempo changes mid-play** keep the hands, keys, score and audio in step, as the Learn view does today.
   Owned by Task 6.
5. **Tablet:** on an iPad-sized viewport (1024×768 and 768×1024) every control is reachable and touch-sized, and
   the score and hands fit without page scrolling. Owned by Task 6.

---

### Task 1: Exercise model and checks

**Files:**
- Create: `apps/web/src/schools/piano/exercise.ts`, `apps/web/src/schools/piano/checks.ts`
- Test: `apps/web/src/schools/piano/checks.test.ts`

**Interfaces:**
- Produces:
  - `type Hand = 'right' | 'left'`
  - `interface SchoolNote { hand: Hand; pitch: number; start: number /* beats */; length: number; finger: 1|2|3|4|5; syllable?: string; dynamic?: 'p' | 'f' }`
    (a dynamic on a note applies from it onward).
  - `interface Allowed { right: readonly number[]; left: readonly number[]; lengths: readonly number[] /* beats */; rests: boolean; meter: 3 | 4; dynamics: boolean; leaps: boolean }`
  - `interface Exercise { number: number; title: string; teaches: string; meter: 3 | 4; bpm: number; bars: number; notes: readonly SchoolNote[]; allowed: Allowed; newThing: string }`
  - `interface Volume { number: number; title: string; topic: string; exercises: readonly Exercise[] }`
  - `checkExercise(e: Exercise, previous: Exercise | undefined): string[]` returns the problems, each naming the
    exercise number, bar and note; an empty array means clean.
  - `checkVolume(v: Volume): string[]`.

- [ ] **Step 1: Write the failing tests.** Hand-made exercises, each breaking one rule, expect a problem that names
  it:
  - a bar that is not full (`"exercise 3, bar 2: 3 of 4 beats"`);
  - a pitch outside `allowed`;
  - a length not in `allowed.lengths`;
  - a finger that doesn't match the fixed five-finger position (right: 60→1, 62→2, 64→3, 65→4, 67→5; left: 60→1,
    59→2, 57→3, 55→4, 53→5);
  - a black key;
  - both hands sounding at once;
  - a leap of more than a step when `leaps` is false;
  - a dynamic when `dynamics` is false;
  - an `allowed` set that differs from the previous exercise's in more than one of the fields notes/lengths/rests/meter/dynamics/leaps
    (`newThing` names the one);
  - a syllable count that differs from the note count when any syllable is present.

  A clean two-bar exercise expects `[]`.
- [ ] **Step 2: Run** `pnpm -C apps/web vitest run src/schools/piano/checks.test.ts`. Expected: FAIL (module
  missing).
- [ ] **Step 3: Implement** `exercise.ts` (types only) and `checks.ts`. A rest is a gap in a hand's notes; a bar is
  full when the notes and rests of the playing hand(s) fill `meter` beats.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(schools): piano exercise model and checks" -- apps/web/src/schools/piano/`

### Task 2: Volume 1, written by hand

**Files:**
- Create: `apps/web/src/schools/piano/volume1.ts`, `apps/web/src/schools/piano/volumes.ts`
- Test: `apps/web/src/schools/piano/volume1.test.ts`

**Interfaces:**
- Consumes: Task 1 types and `checkVolume`.
- Produces:
  - `VOLUME_1: Volume`, with 20 exercises following the spec's order table exactly. Each has a title, a `teaches`
    line, a sing-along text (syllables) and 4–8 bars. The bpm is between 60 and 80.
  - `PIANO_SCHOOL: readonly Volume[]`, with volume 1 plus volumes 2–8 as `{ number, title, topic, exercises: [] }`.
    Their titles and topics follow the method's flow and end with the two-hand minuet in volume 8.

- [ ] **Step 1: Write the test:**
  - `checkVolume(VOLUME_1)` equals `[]`;
  - there are 20 exercises, numbered 1–20;
  - exercise 1 is right hand only, pitch 60 only, finger 1, quarter notes;
  - exercise 2 is the same with the left hand;
  - exercise 16 has `meter: 3` and a dotted half (length 3);
  - exercises 18–20 use both hands, taking turns;
  - `PIANO_SCHOOL` has 8 volumes and volume 8's topic mentions the minuet.
- [ ] **Step 2: Run** `pnpm -C apps/web vitest run src/schools/piano/volume1.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write the 20 exercises by hand.** Each is a real little tune a child would enjoy: phrases that
  breathe, endings on C, a text that fits the rhythm. Keep to the order table and the "so far" rule. Write the music;
  do not generate it.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** both files and the test.

### Task 3: Notation for the school (hand-assigned grand staff, 3/4, dynamics, both hands' fingers)

**Files:**
- Modify: `apps/web/src/editor/sequencer/notation.ts`, `apps/web/src/editor/sequencer/Score.tsx`
- Test: `apps/web/src/editor/sequencer/notation.test.ts` (extend, or create it if absent)

**Interfaces:**
- Produces:
  - `notesToAbc` gains options `meter?: 3 | 4` (default 4 keeps every current caller unchanged), `staffOf?: (n: ScoreNote) => 'treble' | 'bass'`
    and `grandStaff?: boolean`. With `grandStaff`, both staves are always drawn, with a whole-bar rest per empty bar.
  - `ScoreNote` gains `dynamic?: 'p' | 'f'` (written as `!p!` / `!f!`) and `fingerBelow?: boolean`, which puts the
    left hand's finger numbers under the bass staff.
  - `Score` passes these options through (new optional props `meter`, `staffOf`, `grandStaff`).

- [ ] **Step 1: Write failing tests on the ABC text:**
  - a left-hand C (60) with `staffOf` → bass lands in `[V:2]`;
  - a right-hand-only exercise with `grandStaff` writes `z4` / `z16` rests in every `[V:2]` bar (rest token per the
    file's L:1/16, i.e. `z16` in 4/4 and `z12` in 3/4);
  - `meter: 3` writes `M:3/4`, and 6 beats are 2 bars;
  - `meter: 3` with 7 beats throws `"…not whole bars of 3/4"`;
  - a `dynamic: 'p'` note carries `!p!`;
  - the existing callers' ABC for a 4/4 passage is unchanged (snapshot one current case before editing).
- [ ] **Step 2: Run** `pnpm -C apps/web vitest run src/editor/sequencer/notation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `STEPS_PER_BAR` becomes `meter * STEPS_PER_BEAT`, passed through the helpers. Keep the
  pitch split as the default when `staffOf` is absent.
- [ ] **Step 4: Run** the test, then the whole web suite `pnpm -C apps/web vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** the paths above.

### Task 4: Exercise audio on the concert grand

**Files:**
- Modify: `packages/arrangement/src/edits/vocal-piano.ts` (or a sibling file in `edits/`), `packages/arrangement/src/index.ts`
- Modify: `apps/brain/src/routes/tracks.ts` (or a new `apps/brain/src/routes/schools.ts` registered beside it)
- Modify: `apps/web/src/api/tracks.ts` (or a new `apps/web/src/api/schools.ts`)
- Test: an arrangement test beside the edit, and a brain route test in `apps/brain/test/`

**Interfaces:**
- Produces:
  - `pianoExerciseSong({ bpm, meter, notes: { pitch, start, length, velocity }[] }): { song: Song; pianoName: string }`.
    It builds a minimal valid song with one piano track on `LEARN_PIANO_ID` and the notes at their velocities: p = 50,
    f = 100, and 75 when no dynamic is set. Its length is the exercise's bars rounded up to whole song bars. It has no
    other tracks.
  - `POST /api/schools/piano-exercise` takes `{ bpm, meter, notes }` and returns `{ song, pianoName }`, with zod
    validation and a 400 naming the field.
  - Web: `schoolsApi.pianoExercise(body, signal)`.

- [ ] **Step 1: Write failing tests:**
  - the song parses with the song schema;
  - it has exactly one track, on `LEARN_PIANO_ID`;
  - note count, pitches and starts are preserved;
  - velocities are 50/100/75 for p/f/none;
  - a note with pitch outside 21–108 is refused naming it;
  - the route returns 400 for a missing `bpm`.
- [ ] **Step 2: Run** the arrangement and brain tests. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse what `notesAsPiano` uses to make the grand's track; don't copy it. Build the
  arrangement dist (`pnpm -C packages/arrangement build`). Check that `/api/playback` renders the song: one manual
  call against a locally started brain on a spare port, not the live one, and an audible piano with p softer than f.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** the paths above.

### Task 5: Two hands in 3D and on the flat keyboard

**Files:**
- Create: `apps/web/public/hands/left.glb`, from the WebXR input profiles' generic hand (MIT), with the licence and
  source added to `apps/web/public/hands/LICENSE.md` and `README.md`
- Modify: `apps/web/src/editor/sequencer/pianoHandScene.ts`, `pianoHandMotion.ts`, `PianoHand.tsx`, and `Keyboard` in `LearnView.tsx`
- Test: `apps/web/src/editor/sequencer/pianoHandMotion.test.ts` (extend)

**Interfaces:**
- Produces:
  - `FingeredNote` gains `hand?: 'right' | 'left'` (absent = right, which keeps the existing callers unchanged).
  - `PianoHand` renders a left hand only when some note has `hand: 'left'`. The left hand is posed like the right,
    mirrored, with its thumb on the right side. Each hand moves only for its own notes. The hand not playing rests in
    position on its keys.
  - `Keyboard` shows the finger number of whichever hand presses the key.

- [ ] **Step 1: Write failing tests:**
  - `handXAt` for left-hand notes uses the left hand's tip offsets (mirrored);
  - `pressAt` filtered by hand returns only that hand's presses;
  - with no left notes, nothing changes for existing callers (an existing test still passes).
- [ ] **Step 2: Run** `pnpm -C apps/web vitest run src/editor/sequencer/pianoHandMotion.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Fetch the left model from the same source as `right.glb` (see `public/hands/README.md`).
- [ ] **Step 4: Run** the tests.
- [ ] **Step 5: Visual check.** Use the documented method from the Learn view work: bundle a test page with esbuild,
  then screenshot it with headless Chromium (`~/.cache/ms-playwright/chromium-1208`, `--use-angle=swiftshader`).
  Show volume 1 exercise 8, at a beat where the left hand plays and at one where the right plays. Look at both
  screenshots.
- [ ] **Step 6: Commit** the paths above.

### Task 6: Shared practice controls and the Schools pages

**Files:**
- Create: `apps/web/src/editor/sequencer/PracticeControls.tsx`, extracted from the Learn view's tempo slider,
  click and loop, so the Learn view uses it too.
- Create: `apps/web/src/pages/SchoolsPage.tsx` (Schools → Piano → volumes), `apps/web/src/pages/PianoVolumePage.tsx`
  (20 exercise cards) and `apps/web/src/pages/PianoExercisePage.tsx`.
- Modify: `apps/web/src/App.tsx` (routes `/schools`, `/schools/piano/:volume`, `/schools/piano/:volume/:exercise`),
  `apps/web/src/layout/AppHeader.tsx` and `AccountMenu.tsx` (the Schools link), `metronome.ts` (count-in, meter)
- Test: page and metronome tests in `apps/web/src/` (vitest + testing-library, as the app's existing page tests do)

**Interfaces:**
- Consumes:
  - `PIANO_SCHOOL` (Task 2);
  - `notesToAbc`/`Score` options (Task 3);
  - `schoolsApi.pianoExercise` + `playbackApi.forSong` + the pattern player (Task 4);
  - `PianoHand` with hands (Task 5).
- Produces:
  - `beatsAhead`/`useMetronome` take `meter` (accent on beat 1 of each bar) and `countIn: boolean` (one bar of clicks
    before play).
  - The exercise page shows:
    - the title and `teaches` line;
    - the `Score` with `grandStaff`, `staffOf` by hand, `meter`, the syllables and the dynamics;
    - the 3D hands (with the 2D toggle, as in Learn);
    - `PracticeControls`, plus Play / Stop and Previous / Next exercise.

- [ ] **Step 1: Write failing tests:**
  - `beatsAhead` with meter 3 accents beats 0, 3, 6;
  - the count-in yields `meter` clicks before beat 0;
  - `/schools/piano/1` lists 20 cards with titles;
  - volumes 2–8 show "Coming soon" and are not links;
  - an unknown volume or exercise route shows an error naming it (no silent redirect);
  - the exercise page renders the score and the controls for exercise 1.
- [ ] **Step 2: Run** the new tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Extract `PracticeControls` first and switch the Learn view to it, so the Learn view still works.
  - Then build the pages with `@teamsuzie/ui` primitives and the app's existing page layout.
  - Tablet: touch targets of at least 44 px, and a layout that fits at 1024×768 and 768×1024 with no page scroll.
  - The audio key is per exercise and tempo, so changing the tempo re-renders, following the Learn view's
    `practiceBpm` pattern.
- [ ] **Step 4: Run** the whole web suite and typecheck (`pnpm -C apps/web vitest run`, `pnpm -C apps/web typecheck`
  or the repo's equivalent). Expected: PASS.
- [ ] **Step 5: Visual check** with the same headless method at 1440×900, 1024×768 and 768×1024 (exercise 1,
  exercise 16 in 3/4, exercise 19). Look at each screenshot. Also take a 4-second capture while playing, to see the
  keys, hands and score move together.
- [ ] **Step 6: Commit** the paths above.

### Task 7: Ship

- [ ] **Step 1:** Merge `feat/piano-school` into `feat/full-flow` in the shared tree. Commit only the merge, then
  push.
- [ ] **Step 2:** Deploy with `deploy/datigator/deploy.sh`. Confirm that the brain stays up for 60 s, `/healthz`
  answers, and the log shows no import error. Confirm that the live site serves `/schools`.
- [ ] **Step 3:** Live check on casperaki.com, signed in:
  - open exercise 1 and exercise 16, press Play, and confirm the audio plays on the grand;
  - confirm p is softer than f in exercise 17;
  - capture screenshots.
- [ ] **Step 4:** Update the memory and the Agent Notes page (what was built, where, what's next: volumes 2–8 after
  the owner reviews volume 1).
