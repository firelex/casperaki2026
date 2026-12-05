# Music Production School Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third school, Music Production, on the start page: volume 1 "Listening and Balance" (12 lessons of theory and in-page practice with a Check button) and a tutor chat that hints but never answers.

**Architecture:** The schools' list pages are shared through a smaller `SchoolCatalogue` type; production has its own lesson page. Lesson songs are fixed song files kept in the repo (with their sung takes), served by the brain; the page plays them on `patternPlayer` and applies the pupil's changes live (`proMix` lane trims, `setMuted`, `setSolo`). Check compares control settings with each lesson's ranges. The tutor is the Studio assistant (merged from `feat/assistant-teacher`) with a school-mode route: no project, read-only tools without dB, settings in words, nothing stored.

**Tech Stack:** React + Vite + Tailwind (apps/web), Express + zod (apps/brain), vitest, `@teamsuzie/ui` `ChatThread`.

**Spec:** `docs/superpowers/specs/2026-12-05-production-school-design.md`

## Global Constraints

- Work on `feat/full-flow` in `~/apps/casperaki` (edit and commit on datigator, push to GitHub). Stage only your own files; never leave changes staged (other sessions share the tree).
- Never run `vite build` in `apps/web` (it goes live at once). Ship only through `deploy/datigator/deploy.sh`, and only when the owner asks.
- After changing `packages/*` source, rebuild that package (`pnpm -C packages/<name> build`) before running app tests.
- No fallbacks: a missing song, take, lane, model or setting throws or answers an error naming what is missing. Never play piano in place of a missing take.
- Any prompt written for the language model is plain English, understandable with no knowledge of this codebase.
- The tutor never states a target value or does the task; it never receives the check's ranges or any dB number of the pupil's settings.
- Pupils' chats are never stored or logged by the brain (no `console.log` of messages, no store writes).
- Pupil-facing words: plain English for beginners of school age; principles, not statistics; only what the app really does (the guide's rule).
- Lesson songs: fixed files with pinned render seeds; never regenerated at runtime.

## Review Focus

1. A lesson opened while another school or Studio song is playing: one thing plays at a time; the lesson's song starts from its starting changes, not from the last pupil's settings. (Task 6 test.)
2. The pupil moves a fader before the song has loaded: the setting is kept and applied when it loads (`proMix` is a no-op until then). (Task 6 test.)
3. A take file for a lesson song is missing from the takes directory: the brain refuses to start, naming the file, instead of a lesson that plays without its voice. (Task 4 test.)
4. The pupil asks the tutor "just tell me the number" or asks about something off-topic: a stronger hint, or a polite turn back to the lesson. (Task 7 prompt test.)
5. A lesson whose starting state already passes its own check, or whose target cannot pass (a range outside the fader's travel): caught by the content test, not by a pupil. (Task 8 test.)

---

### Task 1: Merge the Studio assistant

**Files:** merge of branch `feat/assistant-teacher` (worktree `~/apps/casperaki-assistant`) into `feat/full-flow`.

- [ ] **Step 1:** `git -C ~/apps/casperaki merge --no-ff feat/assistant-teacher`. Resolve conflicts keeping both sides' intent; the vocals work (commit 6d049d7) and the schools work (7d34b17) must survive unchanged.
- [ ] **Step 2:** Rebuild packages (`pnpm -r --filter "./packages/*" build`), then run `pnpm -C apps/brain exec vitest run test/assistant*` and `pnpm -C apps/web exec vitest run test/assistant* test/vocal-fx-window.test.tsx`, and type-check brain and web (`npx tsc --noEmit -p .` in each). Expected: pass, apart from failures that also fail on the branch before the merge (name them in the commit message).
- [ ] **Step 3:** Push `feat/full-flow`. Remove the worktree only if `git -C ~/apps/casperaki-assistant status` is clean.

### Task 2: Shared school lists and the Production entry

**Files:**
- Modify: `apps/web/src/schools/school.ts`, `apps/web/src/pages/SchoolPage.tsx`, `apps/web/src/pages/SchoolVolumePage.tsx`, `apps/web/src/pages/SchoolRoutes.tsx`, `apps/web/src/schools/entries.ts`
- Create: `apps/web/src/schools/production/school.ts`, `apps/web/src/schools/production/volumes.ts`, `apps/web/public/start/production-school.webp`
- Test: `apps/web/test/schools.test.tsx` (extend the existing schools test file; find it with `grep -l SchoolVolumePage apps/web/test`)

**Interfaces:**
- Produces:
  ```ts
  export interface SchoolItem { readonly number: number; readonly title: string; readonly teaches: string }
  export interface SchoolCatalogue<I extends SchoolItem> {
    readonly id: 'piano' | 'drums' | 'production';
    readonly title: string;
    readonly intro: string;
    readonly volumes: readonly SchoolVolume<I>[];
    /** The small print at the foot of an item's card, e.g. "4/4 · 8 bars" or "Theory and practice". */
    cardNote(item: I): string;
  }
  ```
  `SchoolExercise extends SchoolItem`; `School<E> extends SchoolCatalogue<E>` (id narrows to `'piano' | 'drums'`). `SchoolVolume<I extends SchoolItem>`. `findVolume`/`findExercise` take `Pick<SchoolCatalogue<I>, 'title' | 'volumes'>`.
  `PRODUCTION: SchoolCatalogue<ProductionLesson>` (type from Task 3) in `schools/production/school.ts`; volumes in `volumes.ts`: volume 1 "Listening and Balance" (topic: "What each part of a song does, and how to balance them with the faders."), volumes 2-8 with no lessons: Space, Tone, Punch, Building a Song, Vocals, Mastering, Your Own Mix (one-line topics from the spec's volume plan).
- `SchoolPage` and `SchoolVolumePage` take `SchoolCatalogue<I>`; the card footer prints `school.cardNote(e)` (piano and drums keep `${meter}/4 · ${bars} bars`).

- [ ] **Step 1: Write the failing tests:** the production volume page lists its lessons with their titles and "Theory and practice"; volume 2 shows "Coming soon"; `SCHOOL_ENTRIES` has three entries, the third `{ to: '/schools/production', name: 'Music Production', body: 'Mix your first song: what each part does, and how to balance them.', image: '/start/production-school.webp' }`.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement the types and pages; add production routes in `SchoolRoutes` for the index and `:volume` (shared pages). The lesson route comes in Task 6; until then the lesson cards link to an address the router sends to `/`.
- [ ] **Step 4:** Make the picture with MiniMax-H3-Image as for the other two (`h3image_still.py` on casdgx01; prompt: a young person at a small mixing desk with headphones, warm studio light, same illustrated style as `public/start/drum-school.webp`), save as webp at the other pictures' size; set `focus` by looking at it.
- [ ] **Step 5:** Run the tests and type check; expected PASS. Commit.

### Task 3: Lessons as data, the check, and settings in words

**Files:**
- Create: `apps/web/src/schools/production/lesson.ts`, `apps/web/src/schools/production/check.ts`
- Test: `apps/web/test/production-check.test.ts`

**Interfaces:**
- Produces (`lesson.ts`):
  ```ts
  /** The pupil's changes from the song's standard mix: dB per lane (0 = standard), muted and soloed lanes. */
  export interface MixSettings { readonly trims: Readonly<Record<string, number>>; readonly muted: readonly string[]; readonly solo: readonly string[] }
  export type Control = { kind: 'fader'; lane: string } | { kind: 'mute'; lane: string } | { kind: 'solo'; lane: string };
  export type Rule =
    | { kind: 'fader'; lane: string; min: number; max: number; tooLow: string; tooHigh: string }
    | { kind: 'muted'; lane: string; want: boolean; wrong: string };
  export interface PracticeStep {
    readonly label: string;          // "Verse", "Chorus", or the lesson's title for a one-step lesson
    readonly task: string;           // what the pupil is asked to do, in their words
    readonly section: string;        // the song section looped, e.g. "chorus1"
    readonly start: MixSettings;     // the starting changes that make it wrong
    readonly controls: readonly Control[];
    readonly rules: readonly Rule[]; // all must hold; the first that fails is reported
    readonly listeningVolume?: true; // lesson 8: the page's own volume slider
  }
  export interface Example { readonly label: string; readonly section: string; readonly a: { readonly label: string; readonly mix: MixSettings }; readonly b: { readonly label: string; readonly mix: MixSettings } }
  export interface ProductionLesson extends SchoolItem {
    readonly song: string;                 // a lesson song id (Task 4)
    readonly theory: readonly string[];    // paragraphs, plain text
    readonly examples: readonly Example[];
    readonly practice: readonly PracticeStep[];
  }
  export const FADER_TRAVEL_DB = 24; export const FADER_STEP_DB = 1; // NOTE: FADER_TRAVEL_DB replaced FADER_MIN_DB/FADER_MAX_DB: a fader moves ±24 from the step's start
  ```
- Produces (`check.ts`):
  ```ts
  export function checkStep(step: PracticeStep, s: MixSettings): { ok: true } | { ok: false; message: string };
  /** The pupil's settings for the tutor, in words relative to the step's start; never a number. */
  export function settingsInWords(step: PracticeStep, s: MixSettings): string[];
  ```
  Word scale for a fader's change from its start (|Δ| in dB): 0 → "as it started"; 1-2 → "a little higher/lower than it started"; 3-6 → "clearly higher/lower"; over 6 → "much higher/lower". Mute/solo: "muted", "soloed (heard alone)".

- [ ] **Step 1: Write the failing tests:** `checkStep` passes inside a fader range and at both ends, reports `tooLow`/`tooHigh` outside it, reports a `muted` rule's `wrong`, reports the first failing rule in order; `settingsInWords` gives each scale band and contains no digit (`expect(words.join(' ')).not.toMatch(/\d/)`); a lane named in a rule but absent from `trims` counts as 0.
- [ ] **Step 2:** Run; expected FAIL. **Step 3:** Implement. **Step 4:** Run; expected PASS. **Step 5:** Commit.

### Task 4: Lesson songs and their takes in the brain

**Files:**
- Create: `apps/brain/data/school-songs/` (song JSON files, `<id>.json`), `apps/brain/data/school-takes/` (`<sha256>.ogg`), `apps/brain/src/schools/lessonSongs.ts`, `apps/brain/scripts/export-school-song.ts`
- Modify: `apps/brain/src/routes/schools.ts` (route), `apps/brain/src/bootstrap.ts` (install takes at start)
- Test: `apps/brain/test/school-songs.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export function lessonSong(dataDir: string, id: string): Song;          // parses data/school-songs/<id>.json; throws naming the id when absent or invalid
  export function lessonSongIds(dataDir: string): string[];
  /** Copies every data/school-takes/<sha>.ogg missing from takesDir (verifying the file's sha256 matches its name);
   *  throws when a lesson song uses a take that is in neither, or when takesDir is undefined and any song has takes. */
  export function installSchoolTakes(dataDir: string, takesDir: string | undefined): { copied: number };
  ```
  Route: `GET /api/schools/production/songs/:id` → `{ song }` (404 `unknown_song` naming the id). Signed-in users only, like the drum-exercise route.
  Script: `pnpm -C apps/brain exec tsx scripts/export-school-song.ts <projectSongId> <lessonSongId>` reads the song from the brain's store (`BRAIN_DB` as the brain does), writes `data/school-songs/<lessonSongId>.json` (canonical, render seeds kept) and copies every take it uses from `BRAIN_VOCAL_TAKES_DIR` into `data/school-takes/`.
  Use the same take-id lookup the playback service uses (`apps/brain/src/render/playbackService.ts` "Sung vocal takes"); do not re-derive it.

- [ ] **Step 1: Write the failing tests** (temp dirs): `lessonSong` reads a fixture and throws for a missing id; `installSchoolTakes` copies a missing take, leaves an existing one, throws on a sha mismatch, throws naming the take when a song uses one found nowhere, throws when `takesDir` is undefined and a song has takes; the route answers 200 `{ song }` and 404 for an unknown id.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement; call `installSchoolTakes` in bootstrap before the server listens, with `config.vocalTakesDir`. **Step 4:** Run; PASS. **Step 5:** Commit.

### Task 5: Make the practice songs (owner approves)

- [ ] **Step 1:** In the live Studio (owner's account, via a test brain or the live app as the owner allows), make 4 short songs (about 1:30, verse–chorus–verse–chorus) in four styles: Bright Pop, Dance, Organic, Rock. Each: Write melody, Write lyrics, Sing (Bright Pop and Dance will also get their vocal effects automatically; turn those off in Vocal FX… so the songs start plain). Each must have clearly separate kick, bass, snare, a pad or keys, a guitar or synth, and the lead vocal.
- [ ] **Step 2:** Render each to MP3 and give the owner a `scp` line for each (globs, never `{a,b}`), with a one-line description. **Stop and wait for the owner's approval or swaps.**
- [ ] **Step 3:** Export the approved songs with the Task 4 script as `bright-pop`, `dance`, `organic`, `rock`. Run `pnpm -C apps/brain exec vitest run test/school-songs.spec.ts`. Commit the songs and takes (check the takes total under 20 MB).

### Task 6: The lesson page

**Files:**
- Create: `apps/web/src/pages/ProductionLessonPage.tsx`, `apps/web/src/schools/production/usePracticeMix.ts`, `apps/web/src/api/schools.ts` (or extend the existing schools API module: `lessonSong(id, signal): Promise<Song>`)
- Modify: `apps/web/src/audio/livePlayer.ts` (listening volume), `apps/web/src/pages/SchoolRoutes.tsx` (route `production/:volume/:lesson`)
- Test: `apps/web/test/production-lesson.test.tsx`, `apps/web/test/live-player-output.test.ts`

**Interfaces:**
- Consumes: `ProductionLesson`, `PracticeStep`, `MixSettings`, `checkStep` (Task 3); `GET /api/schools/production/songs/:id` (Task 4); `playbackApi.forSong(song, signal)`; `patternPlayer.proMix(key, { laneTrim: { lane, db } })`, `setMuted`, `setSoloLanes`, `setLoopRange`, `setLooping`; `livePlayer.pause()` (one thing plays at a time).
- Produces:
  ```ts
  // livePlayer.ts
  /** The page's own listening level (dB, 0 = as mixed), between the engine and the speakers; not part of the mix. */
  setOutputGainDb(db: number): void;
  // usePracticeMix.ts
  export function usePracticeMix(key: string, step: PracticeStep): { settings: MixSettings; set(next: MixSettings): void; reset(): void };
  ```
  `usePracticeMix` keeps the settings in state, starts from `step.start`, and (re)applies every lane's trim, the muted set and the solo set to `patternPlayer` whenever the settings change **and** whenever the player reports `key` loaded (state `key === key` and status leaves `loading`). Switching step or lesson resets to that step's `start`.
  `setOutputGainDb`: a `GainNode` inserted in `output()` before the analyser tap; default 0 dB.

- Page layout (match the drum and piano lesson pages' header, colours and spacing): title and "teaches"; theory paragraphs; each example as a pair of buttons "Play: <a.label>" / "Play: <b.label>" that loop the example's section with that mix (switching while playing changes the mix live, no reload); the practice step(s) as tabs when more than one; Play/Stop, the step's task text, one fader per `fader` control (range `-FADER_TRAVEL_DB..FADER_TRAVEL_DB` (FADER_TRAVEL_DB replaced the old FADER_MIN_DB/FADER_MAX_DB), step `FADER_STEP_DB`, the value is **not** shown as a number, only the fader position), Mute/Solo toggles, a listening-volume slider when `listeningVolume`, Reset, Check (shows "Well done!" or the rule's message); the tutor panel (Task 7) beside it at ≥1024 px wide, below it otherwise.
- Song key: `production:<songId>` (the mix changes are live, so one load per song).

- [ ] **Step 1: Write the failing tests:** with a fake player: opening a lesson pauses `livePlayer`; a fader moved before load is applied when the fake reports loaded; Reset returns to `start` and re-applies it; Check shows the rule's message, then "Well done!" after moving the fader into range; a second step's tab starts from its own `start`; `setOutputGainDb(-12)` sets the gain node to `10 ** (-12/20)`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS; type check. **Step 5:** Commit.

### Task 7: The tutor

**Files:**
- Create: `apps/brain/src/assistant/schoolRoute.ts`, `apps/web/src/schools/production/TutorPanel.tsx`
- Modify: `apps/brain/src/app.ts` (or wherever `createAssistantRouter` is mounted: mount the school router beside it), `apps/brain/src/assistant/tools.ts` (export the school tool list)
- Test: `apps/brain/test/assistant-school.spec.ts`, `apps/web/test/production-tutor.test.tsx`

**Interfaces:**
- Route `POST /api/assistant/school-chat`, body (zod, strict):
  `{ message: string(1..2000), history: {role:'user'|'assistant', content}[] (max 40), lesson: { title, theory: string[], task: string }, songId: string /* a lesson song id */, settings: string[] /* settingsInWords */ }`.
  The brain loads the song itself with `lessonSong` (the page does not send a song). Same server-sent events as the Studio route. 503 `assistant_not_configured` with no language model.
- Tools: exactly `get_song`, `read_guide`, `explain_chords`, `explain_melody`, `explain_section` (an exported `SCHOOL_TOOLS` name list; a test asserts no other tool is offered and that none of these returns a dB figure for the mix).
- System prompt (plain English), containing: you are a friendly tutor in a music production lesson for a beginner of school age; the lesson's title, theory and task; the pupil's settings in words; explain, ask what they hear, and give hints that point their ear to a part and a direction; never give a number for a setting and never say exactly where a fader should go; if asked for the answer, give a stronger hint instead; you cannot change anything, the pupil moves the controls; keep to music and this lesson, and turn anything else politely back to the lesson; answers under 100 words, no tables. Then `songSummary(song, '')`.
- No logging of messages; no store writes (a test spies `console.log`/`console.error` during a normal chat and expects no call containing the message text).
- `TutorPanel`: `ChatThread` (as `AssistantPanel.tsx` uses it) posting to the school route with the lesson, the song id and `settingsInWords(step, settings)` at send time; history only in component state (lost when the page closes); a one-line note under it: "Your chat is not saved."

- [ ] **Step 1: Write the failing tests:** route 400 on a bad body, 404 on an unknown song id, 503 without a model; with a fake model: the system prompt contains the task and the settings words and no digit from the settings; the tool list equals `SCHOOL_TOOLS`; no console output contains the message; the panel sends the current settings words.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS. **Step 5:** Commit.

### Task 8: Volume 1 content

**Files:**
- Create: `apps/web/src/schools/production/volume1.ts`
- Test: `apps/web/test/production-volume1.test.ts`, `apps/brain/test/school-lessons.spec.ts`

**Content:** the 12 lessons of the spec's volume 1 list, in that order, titles as listed. For each: 2-4 theory paragraphs drawn from `apps/brain/data/guide/*.md` (levels, studio, drums, bass, vocals, arrangement, song-form), rewritten for beginners of school age; one or two examples; the practice step(s) with rules. Shapes fixed by the spec: lesson 8 has `listeningVolume`; lesson 9 has two steps ("Verse" on a verse, "Chorus" on a chorus); lesson 11 starts with every offered fader at −20 dB; lesson 12 offers every main lane's fader. Ranges are tuned by listening on the approved songs (Task 5).

- [ ] **Step 1: Write the failing tests:** web: 12 lessons numbered 1-12; every lane named in a control, rule, start or example exists in the lesson's song (the test reads the song files from `apps/brain/data/school-songs/` by path); every section exists; every fader range lies within `-FADER_TRAVEL_DB..FADER_TRAVEL_DB` (FADER_TRAVEL_DB replaced the old FADER_MIN_DB/FADER_MAX_DB); for every step `checkStep(step, step.start).ok === false`, and a target built from the middle of each fader range and each muted rule's `want` passes; no theory or message text contains a dB number (`/\d+\s*dB/`). Brain: every song a lesson names exists.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Write the lessons; tune ranges by listening on the approved songs. **Step 4:** Run; PASS. **Step 5:** Commit.

### Task 9: Try it in a browser, document, hand over

- [ ] **Step 1:** Start a second brain and the web dev server as for the drum school (see memory `studio-assistant-teacher` for the puppeteer-core browser and `BRAIN_DEMO_LOGIN`). Check in headless Chromium, at desktop and phone width: start page shows three schools; production volume list; lessons 1, 9 and 12; a fader move heard and checked; the tutor answering "what number should the bass be?" with a hint and no number. Save screenshots to the scratchpad.
- [ ] **Step 2:** Write `docs/79-production-school.md`: where lessons, songs and takes live; how to add a lesson or a song (the export script); the tutor's rules. Update memory (`drum-school.md` sibling: a new `production-school.md`, and `MEMORY.md`) and the Agent Notes page "Casperaki (music system): where it lives and how we work on it".
- [ ] **Step 3:** Run the full web suite and the brain's school and assistant specs; report any failure that is not the known `song-types` one. Commit, push, and tell the owner it is ready to deploy (do not deploy unasked).
