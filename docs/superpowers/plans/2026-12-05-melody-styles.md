# Melody Styles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new song can be made in the melody style "Short and sweet", with melodies and lyrics to match, and the lyric habits of all styles are measured.

**Architecture:** A style is data beside the genre: targets, lyric habits and hooks. `choose.ts` reads them where it now reads Dr. Luke's. The style is a generator param, so edits follow it. A song without the param is Catchy hook and takes exactly today's path.

**Tech Stack:** TypeScript ESM, pnpm, zod, vitest, tsx; Python 3 for the Hooktheory data; React for the dialog.

**Spec:** `docs/superpowers/specs/2026-12-05-melody-styles-design.md`

## Global Constraints

- Branch `feat/melody-styles`, from the tip of `feat/catchier-melodies`, in a worktree. Never build or edit in `~/apps/casperaki`. Merging and deploying wait for the owner's yes.
- Songs without a style stay byte for byte the same, new ones included. No golden is updated.
- No fallbacks: an unknown or unfinished style, or missing style data, is an error that names it.
- Real tunes and lyrics never enter the repo, a bank or a prompt; only numbers do. The Hooktheory data stays in `~/casperaki-data/hooktheory`.
- Prompts to the language model are in plain English and understandable on their own.
- After a change in `packages/*/src`, build that package before testing what uses it.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- A style sent with Casperaki Techno: refused with a clear message (Task 2).
- Write lyrics, Change melody and New rhythm on a styled song: still in its style after a reload (Task 4).
- Fast genres (Dance at 128 bpm) and slow ones (Ballad at 70): every genre finds a melody (Task 4).
- Lyrics with a chorus of 2 or 6 lines: the form still checks (Task 5).
- A genre switched to Techno in the dialog after a style was picked: no style is sent (Task 6).

---

### Task 1: Measure every style

**Files:**
- Modify: `packages/arrangement/scripts/melody-reference/hooktheory.py`, `packages/arrangement/src/vocals/catchy/measure.ts`, `packages/arrangement/scripts/melody-reference/README.md`
- Create: `packages/arrangement/scripts/melody-reference/build-styles.ts`, `packages/arrangement/src/vocals/catchy/styles.ts`, `packages/arrangement/data/vocals/melody-styles.json`, `packages/song-schema/src/melody-styles.ts` (with a `./melody-styles` export in `package.json`)
- Test: `packages/arrangement/test/melody-styles.spec.ts`

**Interfaces:**
- Produces, in song-schema:
  - `MELODY_STYLES = ['shortAndSweet', 'oneLineLoop', 'growingTune', 'smoothFlow'] as const`, `type MelodyStyle`
  - `AVAILABLE_MELODY_STYLES: readonly MelodyStyle[] = ['shortAndSweet']`
  - `MELODY_STYLE_INFO: Record<MelodyStyle | 'catchyHook', { label: string; listenFor: string }>`
- Produces, in `measure.ts`: `LINE_FORMS = ['AAAB', 'AABA', 'ABAB', 'ABAC', 'AABC', 'ABCD'] as const`, `type LineForm`, `lineForm(notes: readonly MelodyNote[]): LineForm`
- Produces, in `styles.ts`: `loadMelodyStyles(): Record<MelodyStyle, StyleHabits>`, where `StyleHabits = { songs: number; minorShare: number; sections: Record<SungType, { measures: Record<Measure, Habit> }>; lyrics: { verse: Stress; chorus: Stress; forms: Record<LineForm, number> } }` and `Stress` is the stress object of `habits.json`

- [ ] **Step 1: Write the failing tests**
  - `lineForm` on eight-bar melodies built in the test gives each of the six forms. Two lines are alike when at least 60% of the places where either has a note hold the same pitch.
  - Every style has all its data, and its `forms` add up to 1 (within 0.01).
  - Songs: `shortAndSweet` 114, `oneLineLoop` 22, `growingTune` 54, `smoothFlow` 12.
  - `shortAndSweet` verse syllables are between 7.2 and 8.2, its chorus `pitchRepeat` mean is under 0.45, and its `minorShare` is under 0.25.
- [ ] **Step 2: Run them.** `pnpm -C packages/arrangement exec vitest run test/melody-styles.spec.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: `hooktheory.py` also writes `style-notes.json`.** Same section rules as now, plus `"style"` and `"minor"` per section, and type `any` for songs without a clear verse and chorus. Artists: `the-beatles*`; `*calvin-harris*`; `queen`, `*disney*`, `*alan-menken*`, `*lin-manuel*`; `abba*`. `luke-notes.json` must come out unchanged.
- [ ] **Step 4: `build-styles.ts <work>` writes `melody-styles.json`.** Average per song first, then over songs. A section type with fewer than 8 songs uses all the style's sections and says so in `from`, as `habits.json` does.
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(melody-styles): every style's melody and lyric habits, measured`

### Task 2: The song knows its style

**Files:**
- Modify: `packages/arrangement/src/context.ts` (`freshGenerateParams`), `packages/arrangement/src/vocals/catchy/styles.ts`, `apps/brain/src/routes/songs.ts` if an invalid style is not already answered with 400
- Test: `packages/arrangement/test/melody-styles.spec.ts`, the brain's existing songs-route spec

**Interfaces:**
- Produces: `MELODY_STYLE_PARAM = 'melodyStyle'`; `melodyStyleOf(ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): MelodyStyle | undefined`

- [ ] **Step 1: Write the failing tests**
  - `melodyStyleOf` is `undefined` without the param, and `'shortAndSweet'` with it.
  - `freshGenerateParams` throws for `'beatles'`, for the unfinished `'smoothFlow'`, and for `casperakiTechno` with `'shortAndSweet'`. Each message names the style.
  - `POST /api/songs/generate` with `params: { melodyStyle: 'beatles' }` answers 400.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(melody-styles): a song records its melody style`

### Task 3: Sixty melodies for Short and sweet

**Files:**
- Create: `packages/arrangement/data/vocals/hooks-styles/shortAndSweet.hooks`, `packages/arrangement/scripts/build-style-hooks.ts`, `packages/arrangement/data/vocals/style-hooks.json`
- Modify: `packages/arrangement/src/vocals/catchy/hooks.ts`
- Test: `packages/arrangement/test/melody-styles.spec.ts`

**Interfaces:**
- Produces: `loadStyleHooks(style: MelodyStyle): readonly Precedent[]`, throwing for a style without hooks. Ids start with `style-<style>-`. `loadCatchyHooks()` does not contain them, so other songs draw as before.

- [ ] **Step 1: Write the failing tests**
  - 60 hooks: 30 choruses, 10 verses, 10 pre-choruses, 10 bridges.
  - Over the choruses, the averages of `notesPerBar`, `pitchRepeat`, `sameNote` and `range` are within half a standard deviation of the style's.
  - No hook copies a known song (`copiedSong`), or has a name or melody used in any other bank.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Write the hooks** in the format of `hook-text.ts`, without a `style:` line and with `strategy: between`: original tunes, short phrases with rests between them, mostly major, and line endings that differ. No nursery tunes.
- [ ] **Step 4: `build-style-hooks.ts`** checks them as `build-catchy-hooks.ts` does and writes `style-hooks.json`. Expected: `60 hooks, all correct`.
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(melody-styles): sixty original melodies for Short and sweet`

### Task 4: Melodies follow the style

**Files:**
- Modify: `packages/arrangement/src/vocals/catchy/choose.ts`, `packages/arrangement/src/chords/progressions.ts`
- Test: `packages/arrangement/test/melody-styles.spec.ts`

**Interfaces:**
- Consumes: `melodyStyleOf`, `loadMelodyStyles`, `loadStyleHooks`

With a style, and only then:
- the targets are the style's, for pitch and rhythm, in every genre; the strategy counts as `between`
- the chorus hooks are the style's; for other sections its hooks take the formula hooks' place, with a rhythm closeness of 1
- the costs for notes off the five-note scale and for hooks outside the formula do not apply
- progressions are drawn by genre and section type whatever their strategy, minor with the chance `minorShare`; a progression is minor when its first chord is a minor chord or its numeral starts in lower case. A recipe's own loop stays.

- [ ] **Step 1: Write the failing tests**
  - Over 50 songs (10 genres, 5 seeds each): the choruses' average `notesPerBar`, `pitchRepeat` and `range` are each nearer `shortAndSweet`'s means than `luke`'s in `habits.json`.
  - Every genre except Techno makes a song at its slowest and fastest tempo (`genreTempoRange`).
  - Write lyrics, Change melody and New rhythm on a styled song keep the param, and the new chorus comes from a `style-shortAndSweet-` hook wherever the edit draws a new shape.
  - 10 songs without a style equal those made at the branch point: record their hashes before changing `choose.ts`.
- [ ] **Step 2: Run them.** Expected: FAIL, except the hashes.
- [ ] **Step 3: Implement.** The unstyled path must not draw from the rng differently.
- [ ] **Step 4: Run them, then the whole arrangement suite** in the background (over 4 minutes). Expected: PASS.
- [ ] **Step 5: Commit** `feat(melody-styles): melodies and chords follow the song's style`

### Task 5: Lyrics follow the style

**Files:**
- Modify: `apps/brain/src/lyrics/genreHabits.ts`, `apps/brain/src/lyrics/lyricsFirst.ts`, `apps/brain/src/tasks/tasks.ts:1263`
- Test: `apps/brain/test/lyricsFirst.spec.ts`

**Interfaces:**
- Produces: `lyricHabits(genre: string, style?: MelodyStyle)`, `chorusFormOf(seed: string | number, style?: MelodyStyle): LineForm`, `chorusFormText(form: LineForm, style?: MelodyStyle)`

With a style: line lengths, lead-ins and matching lines come from its `lyrics`; the form is drawn by its `forms`; the genre's written sentences about repeating are left out and those about tone stay; the text asks for the style's line length instead of "7 to 10 syllables", and does not call the chorus very repetitive. In the forms `ABAC`, `AABC` and `ABCD` the title phrase comes back in the last line of the group.

- [ ] **Step 1: Write the failing tests**
  - Without a style, all three functions give exactly today's answers for every genre and 50 seeds.
  - Over 1,000 seeds, each form's share is within 5 points of the style's `forms`.
  - The Short and sweet verse sentence asks for 6 to 8 syllables; for Casperaki Pop the sentence "One cheeky phrase comes back again and again in the chorus." is absent.
  - `chorusProblems` accepts a correct `ABAC`, `AABC` and `ABCD` chorus of 2, 4 and 6 lines, and names the line that breaks `ABAC`.
- [ ] **Step 2: Run them** (build arrangement and song-schema first). Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them, then the whole brain suite.** Expected: only the failures already there at the branch point.
- [ ] **Step 5: Commit** `feat(melody-styles): lyrics have the style's line lengths, stresses and repeats`

### Task 6: Choosing a style in the New song dialog

**Files:**
- Create: `apps/web/src/editor/melodyStyle.ts`
- Modify: `apps/web/src/editor/GenerateDialog.tsx`
- Test: `apps/web/test/melody-style.test.ts`

**Interfaces:**
- Produces: `melodyStyleParams(genre: SongGenre, style: MelodyStyle | 'catchyHook'): { params?: { melodyStyle: MelodyStyle } }`

- [ ] **Step 1: Write the failing test:** `{}` for `catchyHook`, `{}` for `casperakiTechno` with any style, and `{ params: { melodyStyle: 'shortAndSweet' } }` for Bright Pop.
- [ ] **Step 2: Run it.** `pnpm -C apps/web exec vitest run test/melody-style.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, with a "Melody" group of tiles under the genres: Catchy hook (chosen at first) and the available styles, each with its `listenFor` sentence. It is hidden for Techno and for empty songs.
- [ ] **Step 4: Run the test and the web type check.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): choose a melody style for a new song`

### Task 7: Two songs for the owner

**Files:**
- Modify: `scripts/listening-songs.mjs` (an optional sixth part, the style), `docs/77-catchier-melodies.md`

- [ ] **Step 1:** Start `scripts/listening-brain.sh` and make one Organic and one Bright Pop song in Short and sweet. Expected: both are sung and rendered.
- [ ] **Step 2:** Add them to the owner's app with `scripts/songs-to-app.mjs`, if the live app accepts songs with the new param; otherwise give the owner the sound files with a ready `scp` line. Stop the listening brain.
- [ ] **Step 3:** Describe the styles and how to add one in `docs/77-catchier-melodies.md`, and commit `docs: melody styles`.
- [ ] **Step 4:** The other styles wait for the owner's verdict on these songs.
