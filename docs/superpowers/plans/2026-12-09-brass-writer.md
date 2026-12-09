# Brass Writer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fresh songs of Schlager, Latin and Organic Vibes get brass written by one shared brass writer with a style per
genre (stabs on a Staccato track, holds and slides on a Legato track), instead of stored brass patterns.

**Architecture:** A new polish step `applyBrassWriter` runs right after `applyFollowMelody` in `orchestrate` and writes
the bars of both brass lanes for every section where they play, from the written lead melody, the chords, the
section's phrase positions and (Latin) the drums' clave. Styles are plain data objects. Selection, for marked songs,
rosters the brass pair from its own rng fork with the style's odds and sets the brass lanes' sections from the style.

**Tech Stack:** TypeScript, vitest, pnpm workspace (`packages/arrangement`).

**Spec:** `docs/superpowers/specs/2026-12-09-brass-writer-design.md` (approved 2026-12-09). Read it before any task.

## Global Constraints

- Only songs with the mark `brassWriter: true` in `params.params` change; songs without it (incl. `brassAnswers`
  songs and older ones) regenerate exactly as before. Old-song regression is checked in Task 7.
- Brass never sounds while the written lead vocal sounds (any style, any section).
- Voicing: section sounds 2–3 notes, closed, top note `distanceFromMiddleC` ≤ 4, lowest ≥ −5, no octave doubling on
  top; solo sounds (`popBrassSolo*`, `popBrassReedsSolo*`) one note, the voicing's top voice.
- Staccato track ("stabs") plays only short stabs and riffs; Legato track ("long") plays long stabs, slides (run and
  target), runs and swells.
- Short stab ≤ 0.5 beat; long stab ≤ 2 beats; slide = 2–3 sixteenths rising by scale step into a long stab.
- Odds of a fresh song having brass: Latin 1, Schlager 0.75, Organic Vibes 0.2.
- Organic Vibes: at most one brass event per two bars on average over a song.
- No fallbacks (global CLAUDE.md): a missing chord, an unpaired brass sound, a Latin drum part matching no known
  rhythm, a non-`noteRelative` event: throw with a message naming what is wrong.
- Rng: every draw from a named fork (`ctx.rng.fork('brass-writer/...')`), so adding the writer changes no other lane's
  draws. `newPattern` variant n folds into the fork name (`.../v${n}`).
- Tests: targeted specs only while working (memory: full suite ~10 min, only at the end). After `src` changes run
  `pnpm -C packages/arrangement build` before downstream package tests.
- Never leave changes staged in the shared tree; commit each task, push from datigator.

## Review Focus

1. A section whose lead has no breath of a beat or more (a dense verse): no brass at all there, not a squeezed stab.
   Test in Task 4.
2. Sections whose length is not a multiple of 4 bars (2-bar intro, 6-bar bridge): the last bar counts as a phrase end.
   Test in Task 2.
3. A chord change inside a long stab or slide: every note takes the chord at its own start beat. Test in Task 3.
4. A user `changeSound` from a section sound to a solo sound (and back) on one brass track: both tracks change, and the
   notes become single notes. Test in Task 8.
5. A Latin song whose drums use a bell or partido-alto rhythm: brass accents come from that rhythm, never a made-up
   clave. Test in Task 5.

---

### Task 1: Brass pairs and the long lane's name

**Files:**
- Create: `packages/arrangement/src/selection/brass-pair.ts`
- Modify: `packages/arrangement/src/selection/index.ts` (`laneFamilyOf` ~1230, `LANE_BASE_NAMES`/`LANE_BASE_NAME` ~78)
- Test: `packages/arrangement/test/brass-pair.spec.ts`

**Interfaces:**
- Produces:
  - `type BrassRole = 'stabs' | 'long'`
  - `brassRoleOf(lowLevel: string): BrassRole` (Staccato → stabs, Legato → long; throws on other popBrass lowLevels)
  - `brassPairOf(entry: ValidatedCatalogEntry, entries: readonly ValidatedCatalogEntry[]): ValidatedCatalogEntry` —
    the row of the other role: same lowLevel with `Staccato`⇄`Legato`, and for the solo lowLevels the same `preset`
    with `Staccato`⇄`Legato` (e.g. "Alto Sax Staccato" ⇄ "Alto Sax Legato"). Throws when there is none.
  - `pairedBrass(entries): ValidatedCatalogEntry[]` — popBrass rows that have a pair (the two urban trap rows don't).
  - `isSoloBrass(lowLevel: string): boolean`
  - `BRASS_LONG_LANE = 'PopBrass Long'`; `laneFamilyOf('PopBrass Long')` and `laneFamilyOf('PopBrass Long 2')` →
    `'popBrass'`.

- [ ] **Step 1: Write the failing tests** — `brassPairOf` for each of the 16 paired rows in
  `data/instrument-catalog.union.json` returns the row with the same family and the other role (assert
  `0c1f362a009f624b` ⇄ `bfaef4e478e9fdaa`, `5c62285506405af2` ⇄ `9379154162c77cc6`, `2636cb9a6faeb141` ⇄
  `67f957568ce6ad0e`); `brassPairOf` on `81bf60e2eb4f16fa` throws `/no Legato/`; `pairedBrass` has 16 rows;
  `isSoloBrass('popBrassReedsSoloLegato')` true, `('popBrassReedsSectionLegato')` false; `laneFamilyOf` as above.
- [ ] **Step 2:** `pnpm -C packages/arrangement vitest run test/brass-pair.spec.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement; `laneFamilyOf` strips a trailing ` Long` after the number strip for popBrass only.
- [ ] **Step 4:** Same command → PASS; also `vitest run test/selection` (no regressions).
- [ ] **Step 5:** Commit `feat(arrangement): brass Staccato/Legato pairs and the long brass lane name`.

### Task 2: Breaths and phrase positions

**Files:**
- Create: `packages/arrangement/src/arrangement-polish/brass-writer/breaths.ts`
- Modify: `packages/arrangement/src/arrangement-polish/brass-answers.ts` (export `sungSpans`; no behaviour change)
- Test: `packages/arrangement/test/brass-writer/breaths.spec.ts`

**Interfaces:**
- Consumes: `sungSpans(lead: readonly VocalBar[]): [number, number][]` (now exported from `brass-answers.ts`).
- Produces:
  - `interface Breath { at: number; room: number; gap: number; place: 'end' | 'middle' }` — `at` beats from section
    start (`ceil(lineEnd)`), `room` beats to the next line or section end, `gap` = next line start − line end.
  - `breaths(lead: readonly VocalBar[], bars: number): Breath[]` — gaps ≥ 1 beat with room ≥ 0.5 (same as
    `brassAnswers`).
  - `phrasePlace(bar: number, bars: number): 'end' | 'middle'` — `'end'` when `(bar + 1) % 4 === 0` or
    `bar === bars - 1`.
  - A breath's `place` is `phrasePlace` of the bar holding `at`; also `'end'` when `at` is in the last beat of the
    bar before an end bar and its room reaches beat 2 of that end bar (spec: "a line ending just before a phrase's last
    bar").

- [ ] **Step 1: Tests:** 8 bars, lines ending at bar index 1 beat 2 and bar index 3 beat 2 → places
  `['middle','end']`; the "just before" case: line ends at beat 11.5 (bar index 2), next line at beat 14 → `at` 12
  (bar index 3), place `'end'`; line ends 10.5, next at 13.5 → `at` 11, place `'end'`; a 6-bar section: bar index 3 and 5 are `'end'`; a 2-bar intro: bar 1 is `'end'`;
  a dense lead with only half-beat gaps → `[]`.
- [ ] **Step 2:** run `vitest run test/brass-writer/breaths.spec.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run it and `vitest run test/brass-answers.spec.ts` → PASS.
- [ ] **Step 5:** Commit `feat(arrangement): brass writer breaths and phrase positions`.

### Task 3: Voicing and figures

**Files:**
- Create: `packages/arrangement/src/arrangement-polish/brass-writer/figures.ts`
- Test: `packages/arrangement/test/brass-writer/figures.spec.ts`

**Interfaces:**
- Produces:
  - `type Figure = { kind: 'shortStab' | 'longStab' | 'slide' | 'riff' | 'run' | 'swell'; at: number; room: number;
    rhythm?: readonly number[] }` (`rhythm`: riff onsets in beats from `at`).
  - `interface Placed { role: BrassRole; at: number; distance: number; duration: number; velocity: number }`
    (`distance` = `distanceFromMiddleC`).
  - `lowVoicing(rng: Rng, solo: boolean): number[]` — distances, ascending; section: 2–3 notes, top ≤ 4, bottom ≥ −5,
    adjacent gaps 3–5 semitones; solo: `[top]`.
  - `placeFigure(f: Figure, voicing: readonly number[], rng: Rng): Placed[]` — lengths per Global Constraints; every
    note ends ≤ `f.at + f.room`; slide run notes are scale steps below the voicing's top (`−2`, `−1` semitone-agnostic:
    distances top−4/top−2 for three, top−2 for two), sixteenths, on `long`, ending exactly at the target's start.
    Swell velocity 0.45–0.55, others 0.7–0.9.
  - `toBars(placed: readonly Placed[], role: BrassRole, bars: number, chords: readonly (readonly string[])[]):
    BarPattern[]` — `noteRelative` events, `chord = chords[bar][min(len-1, floor(beat))]` at each note's own start;
    throws `brass writer: bar N has no chord at beat B` when missing.
- [ ] **Step 1: Tests:** lowVoicing over 200 seeds respects ranges and size; shortStab duration ≤ 0.5 on `stabs`;
  longStab with room 1.5 lasts 1.5 on `long`; slide in room 2: 2–3 notes of 0.25 then a target on the voicing, all on
  `long`, total ≤ 2; nothing exceeds `at+room`; `toBars` with a chord change at beat 2 under a slide starting at 1.5:
  run note at 1.5 takes beat-1 chord, target at 2 takes beat-2 chord (Review Focus 3); missing chord throws.
- [ ] **Step 2–4:** run `vitest run test/brass-writer/figures.spec.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(arrangement): brass writer voicings and figures`.

### Task 4: Styles as data, the section writer, and the Schlager style

**Files:**
- Create: `packages/arrangement/src/arrangement-polish/brass-writer/styles.ts`,
  `packages/arrangement/src/arrangement-polish/brass-writer/write.ts`
- Test: `packages/arrangement/test/brass-writer/schlager.spec.ts`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces:
  - `interface BrassStyle { genre: string; odds: number; sections: Record<SectionType, number>; variants:
    readonly BrassVariant[] }` — `sections[type]` = chance that section type has brass (drawn once per type per song).
  - `interface BrassVariant { name: string; weight: number; sung: (b: Breath, rng: Rng) => Figure | undefined;
    unsung: (bars: number, rng: Rng, accents?: readonly number[]) => Figure[]; maxPerTwoBars?: number }`
  - `BRASS_STYLES: Readonly<Record<'schlager' | 'latin' | 'organicVibes', BrassStyle>>`;
    `brassStyleFor(genre: string): BrassStyle` (genres without a style → `BRASS_STYLES.schlager`, spec "User track
    edits").
  - `writeBrassSection(input: { style: BrassStyle; variant: BrassVariant; bars: number; chords; lead?: readonly
    VocalBar[]; sectionType: SectionType; solo: boolean; accents?: readonly number[]; rng: Rng }):
    { stabs: BarPattern[]; long: BarPattern[] }`
  - `pickVariant(style: BrassStyle, rng: Rng): BrassVariant`
- Schlager values: sections chorus 1, verse 0.5, preChorus 0.5, intro 0.5, outro 0.5, bridge 0.5, break 0;
  variants `long` (weight 3: phrase ends → longStab, 1 in 4 a slide) and `slides` (weight 1: phrase ends → slide, 1 in
  4 a longStab); in both a middle breath → shortStab; a phrase-end breath with `gap ≥ 4` → `run` into the next line
  with chance 0.5. Unsung: shortStab on beat 1 of middle bars, longStab/slide (per variant) on beat 1 of end bars.
- [ ] **Step 1: Tests (Schlager):** 8-bar lead with breaths in bars 2, 4, 6, 8 → stabs-track hits only in bars 2 and
  6, long-track figures only in bars 4 and 8 (the owner's ask); nothing overlaps the lead (reuse the overlap check of
  `brass-answers.spec.ts`); dense lead → both tracks empty (Review Focus 1); unsung 8 bars → shortStabs bars 1–3,5–7
  beat 1, long figures bars 4 and 8; `solo: true` → one note per onset; `brassStyleFor('brightPop') ===
  BRASS_STYLES.schlager`.
- [ ] **Step 2–4:** `vitest run test/brass-writer/schlager.spec.ts` FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(arrangement): brass writer styles and the Schlager style`.

### Task 5: Latin style on the drums' rhythm

**Files:**
- Modify: `packages/arrangement/src/patterns/drums-algo.ts` (export the `latinDrumPatterns` list as
  `LATIN_DRUM_PATTERNS`, with names)
- Create: `packages/arrangement/src/arrangement-polish/brass-writer/latin-accents.ts`
- Modify: `styles.ts` (Latin)
- Test: `packages/arrangement/test/brass-writer/latin.spec.ts`

**Interfaces:**
- Produces: `latinAccentsOf(drumBars: readonly BarPattern[]): number[]` — beats (0–8, a 2-bar cycle) of the drum
  part's first two bars' non-kick, non-hat hits, matched against `LATIN_DRUM_PATTERNS`: returns the pattern (its values are
  already beats) whose every position is hit; more than one match → the
  longest; none → throws `brass writer: the Latin drums play no known rhythm`.
- Latin values: odds 1; sections chorus 1, intro 1, outro 1, break 1, bridge 1, verse 0.5, preChorus 0.5. Variants
  (equal weight): `riff` (a 2-bar riff of 4–6 stabs drawn on the accents and their anticipations — an accent on beat x
  may move to x−0.5 — the last stab of each phrase's end bar a longStab), `punches` (tutti shortStabs on 2–3 accents
  per 2 bars, phrase ends a longStab), `mambo` (riff, plus in choruses a second voicing 5 semitones lower on the
  off-beats of the riff's gaps, on `stabs`). All: a `run` over the last 2 beats of the section before each chorus. Sung:
  riff/punches figures only in breaths with room ≥ 2; shorter breaths a shortStab on the first accent inside them.
- [ ] **Step 1: Tests:** for each of the 8 `LATIN_DRUM_PATTERNS`, build drums with `generateAlgoBlueprint(rng,
  'latin', …)` over seeds until that pattern is picked (or construct the bars directly) and assert
  `latinAccentsOf` returns it (Review Focus 5); a drum part with only kicks throws; Latin riff onsets (unsung, 8 bars)
  are all on accents or accent−0.5; a run ends exactly at the chorus boundary (writer is given `nextIsChorus: true`,
  add that field to the `writeBrassSection` input).
- [ ] **Step 2–4:** FAIL → implement → PASS (`vitest run test/brass-writer/latin.spec.ts test/drums`).
- [ ] **Step 5:** Commit `feat(arrangement): Latin brass on the drums' clave`.

### Task 6: Organic Vibes style

**Files:** Modify `styles.ts`; Test `packages/arrangement/test/brass-writer/organic.spec.ts`

- Values: odds 0.2; sections: one of chorus or bridge (50/50 per song) at 1, outro 0.3, others 0. Variants (equal):
  `swells` (a swell under each phrase-end breath with room ≥ 2, else nothing; unsung: one swell per 4 bars from the
  end bar's beat 1), `muted` (a shortStab at most once per phrase, at a phrase end, chance 0.6), `reeds` (forces a
  `popBrassReedsSolo*` sound — see Task 7 — two- or three-note rising figure from the chord's tones at a phrase end).
  `maxPerTwoBars: 0.5`, enforced by `writeBrassSection` dropping the latest figures over the cap.
- [ ] **Step 1: Tests:** over 50 seeds of a 16-bar unsung + 16-bar sung pair, events per two bars ≤ 0.5; `reeds`
  figures never repeat the lead's last pitch class (anti-goal "no echo": compare the figure's first note's chord tone
  to the lead's last note pitch class only when the figure has ≥ 2 notes — assert first two differ).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(arrangement): Organic Vibes brass style`.

### Task 7: The mark, selection, and the polish step

**Files:**
- Create: `packages/arrangement/src/arrangement-polish/brass-writer/index.ts` (`BRASS_WRITER_PARAM = 'brassWriter'`,
  `brassWriterOn(ctx)`, `applyBrassWriter`, `brassSections`)
- Modify: `context.ts` (`freshParamsOfGenre`: schlager, latin, organicVibes get `brassWriter: true`; Schlager stops
  getting `brassAnswers`), `selection/index.ts` (marked songs: filter `BRASS` out of `roll.nonEssential`, then add the
  pair from `rng.fork('roster/brass')` with the style's odds; Organic `reeds` variant restricts the pool to
  `popBrassReedsSolo*`), `orchestrate/index.ts` (marked: `brassSections` instead of `brassInChoruses`;
  `applyBrassWriter` right after `applyFollowMelody`), `follow-melody.ts` (skip popBrass lanes when
  `brassWriterOn`), `patterns/index.ts` (marked: brass lanes get an empty pattern from the generator; the writer fills
  them)
- Test: `packages/arrangement/test/brass-writer/orchestrate.spec.ts`

**Interfaces:**
- `applyBrassWriter(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, patterns:
  PatternResult, vocals: VocalResult | undefined): PatternResult` — per section where a brass lane is active; rng
  `ctx.rng.fork(\`brass-writer/${segmentName}/v${variant}\`)`; the song's variant from
  `ctx.rng.fork('brass-writer/variant/v${variant}')`, variant = the `newPattern` variant of either brass lane (Task 8).
- `brassSections(ctx, selection, style, variantRng): SelectionResult` — sets both brass lanes' activation per section
  type from `style.sections` (one draw per type), overriding what the roster rules decided for those two lanes only.
- [ ] **Step 1: Tests:** fresh songs (40 seeds each): Latin all have both brass lanes; Schlager share in 0.6–0.9;
  Organic 0.05–0.4; in every marked song no brass note overlaps a Vocal note (sweep like `brass-answers.spec.ts`);
  `PopBrass` lowLevel ends `Staccato`, `PopBrass Long` the paired `Legato`; a song generated from params **without**
  the mark equals its stored golden (pick 2 existing goldens under `test/` that cover schlager/latin; if none, snapshot
  `orchestrate` output before the change in Step 0 and compare after).
- [ ] **Step 0:** before any change in this task, write the unmarked snapshots (schlager, latin, organicVibes, seed
  `brass-old-1`, params from `freshParamsOfGenre` with `brassWriter`/`brassAnswers` deleted) to
  `test/fixtures/brass-unmarked/*.json`.
- [ ] **Step 2–4:** FAIL → implement → PASS; `pnpm -C packages/arrangement build`.
- [ ] **Step 5:** Commit `feat(arrangement): fresh Schlager, Latin and Organic Vibes songs get the brass writer`.

### Task 8: Track edits on the brass pair

**Files:** Modify `edits/track-edits.ts`, `edits/recorded.ts`; Test `packages/arrangement/test/brass-writer/edits.spec.ts`

- `addTrack` family popBrass on a marked song (or any song whose genre has no style): adds `PopBrass N` and
  `PopBrass Long N` (sound = the drawn/given row and its `brassPairOf`), both recorded (one `addTrack` each), both
  spliced; marked songs only — unmarked songs keep today's single-track add.
- `changeSound` on either brass track of a marked song: records the change on both (the other gets `brassPairOf`), and
  both are regenerated and spliced (voicing depends on solo vs section).
- `newPattern` on either: both lanes' variant increments together.
- Removing a track: unchanged (removes only that one).
- [ ] **Step 1: Tests:** add brass to a fresh Bright Pop song → two tracks, Schlager-style figures (no overlap with
  vocal); `changeSound` `PopBrass` from Bright Section Staccato to Trumpet Staccato → `PopBrass Long` becomes Trumpet
  Legato and every onset has one note (Review Focus 4), then back to Vintage Section → 2–3 notes; `newPattern` changes
  both lanes' bars and a second regeneration reproduces them; remove `PopBrass Long` leaves `PopBrass`.
- [ ] **Step 2–4:** FAIL → implement → PASS; `vitest run test/track-edits* test/brass-writer`.
- [ ] **Step 5:** Commit `feat(arrangement): brass track edits act on the Staccato/Legato pair`.

### Task 9: "If I was boss", review renders, records

- [ ] **Step 1:** Full arrangement suite once (`pnpm -C packages/arrangement test`); the 12 known pre-existing
  failures (edm-seed golden, genre-forms ×2, progressions, catchy-edits, organic-vibes-pop, precedent-edits,
  catchy-endings, phrasing-rhythm, profile-rhythm brightPop) may remain; no new ones.
- [ ] **Step 2:** Back up `~/casperaki-data/songs.sqlite` to
  `~/casperaki-data/backups/songs-2026-12-09-before-boss-brass-writer.sqlite`; on song `7121fd26362bcdf3` set
  `brassWriter: true` (keep `brassAnswers` off), regenerate, check `Vocal` overrides identical, splice `PopBrass` and
  `PopBrass Long` (sound Bright Brass Section pair), put + `moveProject`; regenerate once more and assert identical
  brass.
- [ ] **Step 3:** Render with the stand-in piano (apply `wordlessMelodyAsPiano` before lowering; pipeline as for
  `C-bigger-every-other-with-stand-in-piano.mp3`) to `~/casperaki-data/brass-writer-ab/`: boss, one fresh Latin song,
  one fresh Organic Vibes song with brass (pick a seed with the `reeds` or `swells` variant).
- [ ] **Step 4:** Deploy via `deploy/datigator/deploy.sh`; push.
- [ ] **Step 5:** Update memory `schlager-brass-answers.md` → brass writer (and MEMORY.md line); Agent Notes topic
  page for Casperaki arrangement; give the owner the scp line
  `scp 'roli79@datigator:~/casperaki-data/brass-writer-ab/*.mp3' ~/Downloads/`.
