# 3/4 and 6/8 — platform plus Children's — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Any Casperaki song can be in 4/4, 3/4 or 6/8, every feature works on it, and the Children's genre is the first
genre that makes 3/4 and 6/8 songs.

**Architecture:** A beat stays a quarter note everywhere; a bar is 3 beats in 3/4 and 6/8, 4 in 4/4. One module in
`@casperaki/song-schema` answers every metre question (beats per bar, chord at a beat, beat strength, drum steps,
seconds per bar, shown tempo) and every consumer — arrangement, engine adapter, C++ engine, Tracktion engine, brain,
web, Python services — calls it (or, outside TypeScript, receives the numbers in its request) instead of a literal 4.
4/4 songs are byte-identical before and after, proven by a snapshot gate built in Task 0.

**Tech Stack:** TypeScript (zod, vitest, pnpm workspaces), C++ (WASM engine + native `casperaki_render`, Tracktion in
`../casperaki_engine`), Python services in `apps/models`, React web app.

**Spec:** `docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md` (approved 2026-12-19).
**Code map:** `docs/superpowers/plans/2026-12-19-metre-code-map.md` — every 4/4 site by area with file:line. Each task
names the map sections it owns; the task owns every site in those sections, not only the ones its steps name.

**Scope note (ruling):** the spec orders Children's as its own step after the platform. It is folded into this plan
(Tasks 20–21) because the owner's 3/4 and 6/8 tunes, the only source of melody rules in those metres, are children's
tunes, and the platform is only usable once some melody rules exist. Ballad and Schlager remain later plans.

## Global Constraints

- The song file gains an optional `timeSignature: '3/4' | '6/8'`. Absent means 4/4. It is never written for 4/4.
- Any change to an existing 4/4 song (its file, its id, its render, how it regenerates) is a failure. `SCHEMA_VERSION`
  is not bumped (ruling: bumping it would change every 4/4 song file).
- No silent 4/4 default: only reading the song file (`timeSignatureOf(song)`, and the engines reading their song JSON)
  may treat a missing field as 4/4; every helper takes the metre explicitly and throws on a missing or unknown value.
  Never `?? '4/4'`, never a default parameter.
- `bpm` stays quarter-note beats per minute for every metre. A 6/8 tempo is **shown** as dotted-quarter bpm,
  `Math.round(bpm * 2 / 3)`.
- A bar's `chords` has one entry per pulse: 4 in 4/4, 3 in 3/4, 2 (dotted quarters) in 6/8.
- Strong beats: 4/4 as today; 3/4 beat 1 strong, 2 and 3 weak; 6/8 eighth 1 strong, eighth 4 medium, the rest weak.
- The metronome clicks 4 / 3 / 2 times a bar (6/8 on the dotted quarter: beats 0 and 1.5), accent on 1.
- Genres without a `metres` list in their recipe make 4/4 only and draw nothing (no RNG consumed): their fresh songs
  are byte-identical.
- Loops: every loop records its time signature; a song draws only loops in its own metre; adding one of another metre
  is refused with exactly: `This loop is in 4/4; this song is in 3/4.` (metres filled in).
- Drum fills and build-ups in 3/4 and 6/8 songs are kit notes, never audio. Tempo-matched fill, build-up and
  percussion-loop audio is 4/4 and counts as a loop. A 3/4 or 6/8 song has no percussion-loop lane.
- Accompaniment patterns for 3/4 and 6/8 are written by us, as new files beside the 4/4 banks; 4/4 bank files are not
  edited. They show in the pattern lab.
- A lyric line is 8 beats in 4/4 (as today), 12 beats (4 bars) in 3/4, 6 beats (2 bars) in 6/8, until a real-song
  profile measures otherwise.
- Other metres (2/4, 2/2, 5/4, 6/4, 12/8) stay out; transcriptions in them stay out of the banks.
- The schools' fixed 4/4 lessons stay as they are; the piano school's 3/4 exercises keep working.
- Owner rules: fail loud (no fallbacks, no `??` substitutes, no silent catch); targeted tests only; never `git add -A`,
  never leave anything staged (shared tree: add only your files by path, commit at once); push after each task
  (`git push origin feat/full-flow`); after `packages/arrangement/src` changes run `pnpm -C packages/arrangement build`
  before downstream tests; never run a local vite/web build; LLM prompts in plain English; commit trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A 4/4 song loaded, edited and saved after this work: its file must not gain `timeSignature` or change in any byte
   (Task 0 gate; Task 1 test `4/4 song round-trips byte-identical`).
2. A 6/8 bar's second chord: every reader must give chord 2 from beat 1.5 on, not from beat 1 (today's readers clamp
   `chords[floor(beat)]`, which gives chord 2 at beat 1). Test in Tasks 1, 3, 11 (`6/8 chord changes at beat 1.5`).
3. A pickup (negative beats in bar 0) and a note tied over the bar line in 3/4: bar/beat splitting must use 3
   (Task 1 test `3/4 pickup splits at 3 beats`; Task 20 converter test with My Bonnie's tied notes).
4. An empty song in a 4/4-only genre made in 6/8, then Add here / New fill / Write melody / Sing on it: must work, not
   throw "no bank" (Tasks 4, 5, 9, 10 each test one edit on the 6/8 test song in a 4/4-only genre).
5. A user adding a 4/4 loop or a percussion loop to a 3/4 song through Change sound: refused with the exact message,
   never silently swapped (Task 7 test).

---

### Task 0: The 4/4 gate and the audit script

**Files:**
- Create: `scripts/metre/snapshot.mts`, `scripts/metre/audit.mjs`, `scripts/metre/audit-allow.txt`
- Baseline output (not in git): `~/casperaki-data/metre-baseline/`

**Interfaces:**
- Produces: `node --import tsx scripts/metre/snapshot.mts <dir>` writes, for every base genre and every recipe genre in
  `GENRE_RECIPES` × seeds `snap-1`, `snap-2`, `snap-3`: the fresh song JSON (`orchestrate(freshParamsOfGenre(...))`), its
  engine fixture (`toEngineFixture`), and the C++ engine's resolved events for it (via the resolution script under
  `apps/web/wasm/engine/scripts/`). `node scripts/metre/snapshot.mts --compare <a> <b>` exits 1 naming each differing file.
- Produces: `node scripts/metre/audit.mjs` lists every match of `BEATS_PER_BAR|BAR_BEATS|LINE_BEATS|\bbars?\b[^\n]*\* ?4\b|% ?4\b|\/ ?4\b|4 ?\* ?60|\b(32|192)\b`
  in non-test source under `packages/*/src`, `apps/brain/src`, `apps/web/src`, `apps/web/wasm/engine/src`,
  `apps/models/services/{vocals,_serving/adapters}` that is not in `audit-allow.txt` (`path:line-text` entries with a
  reason), and exits 1 if any. Tasks shrink the list; Task 21 requires it clean.

- [ ] Step 1: Write both scripts; run the snapshot into `~/casperaki-data/metre-baseline/` at the current HEAD; run it
  again into a second directory and `--compare` them. Expected: exit 0 (generation is deterministic).
- [ ] Step 2: Run the audit; put every current match into `audit-allow.txt` marked `TODO(task N)` with the owning task
  from the code map, so later tasks delete their lines.
- [ ] Step 3: Commit scripts and allow list.

### Task 1: The metre module, the song field and hand-made test songs

**Files:**
- Create: `packages/song-schema/src/time-signature.ts`, `packages/song-schema/test/time-signature.spec.ts`,
  `packages/song-schema/test/fixtures/metre/waltz-3-4.json`, `packages/song-schema/test/fixtures/metre/jig-6-8.json`
- Modify: `packages/song-schema/src/schemas/song.ts`, `src/schemas/structure.ts`, `src/index.ts`, the json-schema
  output, and every song-schema site in code map §1 (pickup, lyric-lines, sung-lines, sung-ends, line-takes,
  vocal-fx-moments, vocal-fx); `packages/music-theory/src/time.ts` (map §2).

**Interfaces (produced, used by every later task):**
```ts
export const TIME_SIGNATURES = ['4/4', '3/4', '6/8'] as const;
export type TimeSignature = (typeof TIME_SIGNATURES)[number];
export const StoredTimeSignatureSchema: z.ZodEnum<['3/4', '6/8']>;      // the Song field
export function timeSignatureOf(song: { timeSignature?: '3/4' | '6/8' }): TimeSignature; // the one 'absent → 4/4'
export function withTimeSignature<T extends object>(song: T, ts: TimeSignature): T;      // sets 3/4|6/8, deletes for 4/4
export function parseTimeSignature(value: unknown): TimeSignature;   // throws `unknown time signature "x"`
export function beatsPerBar(ts: TimeSignature): 3 | 4;
export function pulsesPerBar(ts: TimeSignature): 4 | 3 | 2;
export function beatsPerPulse(ts: TimeSignature): 1 | 1.5;
export function chordAtBeat(ts: TimeSignature, chords: readonly string[], beatInBar: number): string;
export function beatStrength(ts: TimeSignature, beatInBar: number): 'strong' | 'medium' | 'weak';
export function drumStepsPerBar(ts: TimeSignature, grid: 'legacy' | 'fine'): number; // 32/192, 24/144, 24/144
export function secondsPerBar(ts: TimeSignature, bpm: number): number;
export function lineBeats(ts: TimeSignature): 8 | 12 | 6;
export function shownTempo(ts: TimeSignature, bpm: number): { value: number; unit: 'quarter' | 'dotted quarter' };
export function splitBeat(ts: TimeSignature, absoluteBeat: number): { bar: number; beat: number };
```
`chordAtBeat` in 4/4 keeps today's clamp `chords[min(len-1, floor(beat))]` (byte-identical); in 3/4 and 6/8 it throws
unless `chords.length === pulsesPerBar(ts)` and returns `chords[floor(beat / beatsPerPulse(ts))]`. `beatStrength` in 4/4
returns strong at 0, medium at 2, weak elsewhere. music-theory's `beatsPerBar` becomes `beatsPerBar(ts)` and delegates.
Every song-schema helper in map §1 gains a required `ts: TimeSignature` parameter (callers pass `timeSignatureOf(song)`).

Validation in `SongSchema`: when `timeSignature` is set, every bar's `chords.length === pulsesPerBar` and every
`bar.notes` beat key is `< beatsPerBar` (bar 0's negative pickup keys allowed as today); 4/4 songs are not checked
(ruling: today's 4/4 files have no count rule; adding one could reject saved songs).

Test songs (hand-written, small, used by every later task): `waltz-3-4.json` (genre ballad, 96 bpm, C, Verse 4 bars +
Chorus 4 bars, 3 chords a bar, drums, bass, piano, a sung lead with lyrics and a pickup) and `jig-6-8.json` (genre
brightPop — a 4/4-only genre on purpose — 120 bpm, G, same shape, 2 chords a bar, lead with a note tied over a bar line).

- [ ] Step 1: Failing tests: `beatsPerBar('3/4') === 3`, `pulsesPerBar('6/8') === 2`; `6/8 chord changes at beat 1.5`
  (`chordAtBeat('6/8', ['C','G'], 1.4) === 'C'`, `(…, 1.5) === 'G'`); `chordAtBeat('3/4', ['C','G'], 0)` throws;
  `beatStrength('6/8', 1.5) === 'medium'`, `('3/4', 2) === 'weak'`; `drumStepsPerBar('3/4','fine') === 144`;
  `secondsPerBar('6/8', 120) === 1.5`; `shownTempo('6/8', 120)` → `{ value: 80, unit: 'dotted quarter' }`;
  `parseTimeSignature('2/4')` throws; `3/4 pickup splits at 3 beats` (`splitBeat('3/4', 4) → {bar:1, beat:1}`);
  both fixtures parse; a 3/4 bar with 4 chords is rejected; `4/4 song round-trips byte-identical` (a baseline song from
  Task 0 → parse → canonical serialize equals the input, no `timeSignature` key); lyric-lines of the waltz fixture
  split into 12-beat lines.
- [ ] Step 2: Run `pnpm -C packages/song-schema test` and `pnpm -C packages/music-theory test`; the new ones fail.
- [ ] Step 3: Implement; thread `ts` through map §1/§2 sites; update their callers in other packages to pass
  `timeSignatureOf(song)` (compile-only change there).
- [ ] Step 4: Tests pass; build song-schema, music-theory; `pnpm -r --filter ./packages/* exec tsc --noEmit` clean.
- [ ] Step 5: Snapshot compare against the baseline: exit 0. Remove this task's audit-allow lines. Commit, push.

### Task 2: Metre in generation params and recipes

**Files:** `packages/arrangement/src/context.ts`, `packages/song-schema/src/genres.ts` (GenreRecipe), the orchestrator
entry (`packages/arrangement/src/orchestrate/index.ts`), tests `packages/arrangement/test/metre-params.spec.ts`.

**Interfaces:**
- `GenerateParams.timeSignature?: '3/4' | '6/8'` (mirrors the song field; absent = 4/4, read only by
  `generatorContext`). `GeneratorContext.timeSignature: TimeSignature` (required, set in `generatorContext`).
- `GenreRecipe.metres?: Readonly<Partial<Record<TimeSignature, number>>>` (chances; must include '4/4' when present,
  sum > 0). `drawTimeSignature(genre: string, seed: GenerateParams['seed']): TimeSignature` draws from its own stream
  `${seed}:metre` and is only called for genres with `metres`; `metresOfGenre(genre): readonly TimeSignature[]`
  (['4/4'] for genres without a list).
- `freshParamsOfGenre` sets `timeSignature` from `drawTimeSignature` unless the caller passed one; a caller-passed
  metre is checked against `metresOfGenre` unless `allowAnyMetre: true` (used by empty songs, hums, tests and sweeps).
- The orchestrated song carries `withTimeSignature(song, ctx.timeSignature)`; regeneration from stored params keeps it.

- [ ] Step 1: Failing tests: a genre without `metres` → `freshParamsOfGenre` result has no `timeSignature` key and the
  same RNG output as before (compare one baseline song); a recipe with `{ '4/4': 1, '3/4': 1 }` draws both over 50
  seeds; passing `'6/8'` to a 4/4-only genre throws `brightPop makes 4/4 songs only` without `allowAnyMetre`;
  orchestrating ballad with `timeSignature: '3/4', allowAnyMetre` yields a song with `timeSignature: '3/4'` (it may
  still throw later in generation — mark that test `.todo` until Task 9 and re-enable it there).
- [ ] Step 2–4: run, implement, pass (`pnpm -C packages/arrangement exec vitest run test/metre-params.spec.ts`).
- [ ] Step 5: Snapshot compare exit 0; commit, push.

### Task 3: Chords per pulse

**Files:** `packages/arrangement/src/chords/index.ts`, `edits/section-chords.ts`, `edits/ai-melody-edit.ts`, and every
chord reader in code map §3(c), plus `packages/engine-adapter/src/guitars.ts:392` and `virtual-guitarist-chord.ts`.

**Decisions:** chord generation keeps drawing 4/4 progression bars and maps each to the metre: 3/4 takes entries
`[0, 1, 2]`, 6/8 takes entries `[0, 2]` (so `[a,a,b,b]` → `[a,a,b]` / `[a,b]`). The section-chords edit allows 1 or 4
chords a bar in 4/4 (plus 2, as today), 1 or 3 in 3/4, 1 or 2 in 6/8. The AI section schema requires
`pulsesPerBar(ts)` chords a bar. Every reader calls `chordAtBeat`.

- [ ] Step 1: Failing tests: a ballad song generated in 3/4 has 3 chords in every bar; in 6/8, 2; `6/8 chord changes at
  beat 1.5` for the chord-tones and answering-lines readers on the jig fixture; section-chords edit on the jig with 3
  chords a bar throws `a 6/8 bar takes 1 or 2 chords`.
- [ ] Step 2–4: run, implement, pass (targeted chord specs + `chords.spec.ts`, `section-chords` spec).
- [ ] Step 5: Build arrangement; snapshot compare exit 0; remove the audit lines; commit, push.

### Task 4: Drum grid, drum patterns and kit fills in 3/4 and 6/8

**Files:** code map §3(e) (`drums-algo.ts`, `drums-authored.ts`, `drums-bank.ts`, `drums.ts`,
`arrangement-polish/fill-vocabulary.ts`, `edm-builds.ts`, `clashes.ts`, `techno-lines.ts`), `packages/song-edit/src/index.ts`
(drum step range per metre); create `packages/arrangement/data/patterns/drums/metre-3-4/*.json` and `metre-6-8/*.json`.

**Decisions:**
- Steps per bar from `drumStepsPerBar(ts, grid)`: 24 / 144 in 3/4 and 6/8.
- New banks, written by the implementer, in the same JSON shape as the 4/4 drum bank, at least these feels per metre:
  soft (brushes/side-stick feel), steady, driving, and a children's light pattern; 3/4: kick 1, snare or hat 2 and 3
  (oom-pah-pah) and variants; 6/8: kick on eighth 1, snare on eighth 4, hats on eighths, plus a rolling ballad variant.
  Each has 1-bar and 2-bar forms. A genre table `DRUM_METRE_STYLES: Record<base genre, Record<'3/4'|'6/8', feel[]>>`
  names which feels each genre uses — every base genre has an entry; a missing entry throws.
- Fills in 3/4 and 6/8 come from the fill vocabulary written into the kit grid (`SLOTS_PER_BAR` from the metre);
  the transition code never picks fill/build-up/percussion audio for them (Task 6 owns the transition side).

- [ ] Step 1: Failing tests: a 3/4 ballad drum lane has 24-step legacy (or 144 fine) bars throughout; every 6/8
  pattern's kick is on step 0 and snare on step 12 (legacy); a fill in a 3/4 bar stays inside its 24 slots; `New fill`
  and `Drum pattern` edits on the jig fixture (4/4-only genre) succeed; song-edit rejects step 24 in 3/4 with
  `drum step 24 is outside 0..23`.
- [ ] Step 2–4: run, implement, pass (drums specs, fill-vocabulary spec, song-edit spec).
- [ ] Step 5: Build; snapshot compare exit 0; audit lines removed; commit, push.

### Task 5: Tonal accompaniment patterns in 3/4 and 6/8

**Files:** code map §3(d) (`keys-bank.ts`, `piano-bank.ts`, `orchestral-bank.ts`, `synths.ts`, `bass-generators.ts`,
`bass-bank.ts`, `bass.ts`, `pad-bank.ts`, `guitar-bank.ts`, `virtual-guitarist-bank.ts`, `chord-tones.ts`,
`answering-lines.ts`, `keys-algo.ts`); create `data/patterns/<family>/metre-3-4/*.json` and `metre-6-8/*.json` for bass,
keys, piano, pad, strings, guitar (picks and strums), brass, synths, chord tones; pattern-lab proposal loading
(`patterns/proposals.ts`) shows them with their metre.

**Decisions:** written by the implementer in each family's existing JSON shape, at least 4 patterns per family per
metre (3/4: root on 1 and chord on 2–3, broken-chord waltz, held; 6/8: dotted-quarter root–fifth, rolling eighths,
held). Patterns carry `timeSignature` and are drawn only for songs in that metre; a 4/4 pattern is never drawn for a 3/4
song. Same explicit genre table pattern as Task 4 (`<FAMILY>_METRE_STYLES`), missing entry throws.

- [ ] Step 1: Failing tests: for each family, generating its lane on the waltz and jig fixtures yields notes whose
  starts lie inside `[0, beatsPerBar)` of their bar and whose chord tones match `chordAtBeat`; Add here (a keys part)
  on the jig fixture succeeds; the pattern-lab listing includes the 3/4 and 6/8 patterns with their metre.
- [ ] Step 2–4: run, implement, pass (each bank's spec).
- [ ] Step 5: Build; snapshot compare exit 0; audit lines removed; commit, push.

### Task 6: Arrangement polish and transitions in 3/4 and 6/8

**Files:** code map §3(a) and §3(f) arrangement-polish files (sidechain-pump, chorus-stop, drop, thin-sections,
clashes, brass-answers, brass-writer/*, answering-lines, overrides, follow-melody, string-accents, club-lines,
techno-lines), `packages/arrangement/src/transitions/*`, `structure/genre-forms.ts` (`secondsOf`).

**Decisions:** bar lengths from `beatsPerBar`, accents from `beatStrength`; `latin-accents` CYCLE_BEATS = 2 bars of the
metre. Forms (section order and bar counts) are the same in every metre (ruling: 16-bar sections are normal in 3/4 and
6/8). In 3/4 and 6/8 songs the transition selector excludes every audio fill, build-up and percussion-loop clip and uses
kit fills (Task 4); no percussion-loop lane is made.

- [ ] Step 1: Failing tests: a schlager song in 3/4 (allowAnyMetre) has brass answers that start inside their bars;
  a 6/8 song has no transition clip whose catalog row is a fill/build/percussion loop, and no percussion-loop lane; the
  sidechain pump of a 3/4 EDM test song pulses 3 times a bar.
- [ ] Step 2–4: run, implement, pass.
- [ ] Step 5: Build; snapshot compare exit 0; audit lines removed; commit, push.

### Task 7: Loops carry a metre

**Files:** the library metadata (`fxMetadata.json` in the sample library — the source of truth for samples), the catalog
import/audit that copies it (`add-library-sounds`, `sample-library.audit.json`), `packages/arrangement/src/selection/index.ts`
(`selectLoop`, recipe loops, percussion loop), the brain's Add sound / Change sound route and the web sound picker.

**Decisions:** every loop row gets `timeSignature: '4/4'` in the library metadata (required on loop rows; the catalog
import throws on a loop row without it). `selectLoop` filters by the song's metre and throws when none match. Add sound
/ Change sound of a loop of another metre answers 400 with `This loop is in 4/4; this song is in 3/4.`; the web picker
greys such loops with the same text.

- [ ] Step 1: Failing tests: catalog import rejects a loop row without `timeSignature`; `selectLoop` for a 3/4 song with
  only 4/4 loops throws; the Change sound route on the waltz fixture with a 4/4 loop answers 400 with the exact message.
- [ ] Step 2–4: run, implement, pass; re-run the catalog audit (live renders depend on it).
- [ ] Step 5: Snapshot compare exit 0; commit, push (library metadata commit in its own repo/location as the import
  process documents).

### Task 8: Melody data in 3/4 and 6/8 — the converter and the profiles

**Files:** the transcription converter (`convert.py` of the real-song profiles, see memory "Real-song melody profiles")
and the 4/4 bank exporter that today skips `non-4-4/`; `packages/arrangement/src/vocals/catchy/profile-build.ts`,
`melody-profile.ts`; data `packages/arrangement/data/vocals/transcriptions/children/non-4-4/`, `christmas/non-4-4/`.

**Decisions:**
- The converter reads `timeSignature`; 3/4 files count quarters; 6/8 files count **eighths** and are halved to quarter
  beats; notes longer than their bar are split at the bar line into tied notes as the 4/4 path does; 2/4, 2/2, 6/4 and
  12/8 files are skipped by name with a printed reason; Brahms' Lullaby (empty `sections`) and Hickory Dickory Dock (no
  syllables) contribute rhythm only, never words.
- Profiles per metre: `children-3-4`, `children-6-8` (children tunes only) and `shared-3-4`, `shared-6-8` (every 3/4 or
  6/8 transcription in the data: children, christmas and any genre's). A table `METRE_MELODY_PROFILE:
  Record<genre, Record<'3/4'|'6/8', profileId>>` points every genre explicitly: children → children-*, every other genre
  → shared-* until its own plan gives it one. A genre missing from the table throws.

- [ ] Step 1: Failing tests: converting Row Row Row Your Boat gives bar 1 = two notes of 1.5 beats; My Bonnie's bar-3
  `cean` (start 1, length 4) becomes a tied note across bars 3–4; Do-Re-Mi is skipped with a reason; the built
  `children-6-8` profile measures a line length of 6 beats ± 1.5.
- [ ] Step 2–4: run, implement, pass; commit the rebuilt profile data.
- [ ] Step 5: Snapshot compare exit 0 (4/4 profiles unchanged byte for byte); commit, push.

### Task 9: Melody, lyrics and recut in 3/4 and 6/8

**Files:** code map §3(b) and the vocals entries of §3(c)/(d)/(f): `vocals/catchy/*` (measure, cost, choose,
profile-rules, repair, children-rules), `vocals/precedents.ts`, `recut.ts`, `written-lyrics.ts`, `sung-melody.ts`,
`ai-melody.ts`, `hook-text.ts`, `backing.ts`, `fit.ts`, `scaffolding.ts`, `index.ts`, `hum/user-chorus.ts`, `hum/chord-fit.ts`.

**Decisions:** `LINE_BEATS` becomes `lineBeats(ts)` unless the profile measures the line; stress positions from
`beatStrength`; the profile comes from `METRE_MELODY_PROFILE` (Task 8) for 3/4 and 6/8. Paths that only have a 4/4 bank
(precedents, schlager feel banks) use the metre's profile rules instead, named explicitly per path in code with a
comment, never as a catch-and-retry.

- [ ] Step 1: Failing tests: re-enable the Task 2 `.todo`; ballad 3/4 and brightPop 6/8 (allowAnyMetre) each generate
  over 30 seeds without error; every lead note starts inside its bar; most line ends (≥ 70%) fall on a strong beat;
  Write melody and Write lyrics brief on the jig fixture produce lines of 2 bars.
- [ ] Step 2–4: run, implement, pass (catchy specs, vocals specs).
- [ ] Step 5: Build; snapshot compare exit 0; audit lines removed; commit, push.

### Task 10: Studio edits and song-edit

**Files:** code map §3(a) edits (lead-melody-copy, empty-song, lead-pitch, ai-melody-edit, drum-exercise, played-melody,
vocal-edits, adlibs, vocal-piano) and §3 song-edit lines.

**Decisions:** `emptySong(genre, key, bpm, ts)` takes the metre (all three allowed in every genre). vocal-piano keeps
its school `meter: 3 | 4` input and maps it to `TimeSignature`. Drum exercise songs stay 4/4.

- [ ] Step 1: Failing tests on both fixtures: New melody, New rhythm, piano-roll note edit, copy melody to another
  section, ad-libs placement, vocal piano part — each keeps every note inside its bar; empty song in edm at 6/8 has 2
  chords a bar and `timeSignature: '6/8'`; song-edit's section seconds for the waltz equal `bars × secondsPerBar`.
- [ ] Step 2–4: run, implement, pass.
- [ ] Step 5: Build; snapshot compare exit 0; audit lines removed; commit, push.

### Task 11: Engine adapter

**Files:** code map §4 (`engine-adapter/src/index.ts`, `signal-processors.ts`, `transitions.ts`, `guitars.ts`).

**Decisions:** `toEngineFixture` writes `envelope.timeSignature` only for 3/4 and 6/8 (4/4 fixtures stay byte-identical).
Bar seconds from `secondsPerBar`, drum steps from `drumStepsPerBar`; transition `sequenceStartPosition` keeps 1/8-beat
units (a 3-beat bar is 24 units).

- [ ] Step 1: Failing tests: the waltz fixture's engine JSON has `timeSignature: '3/4'`, segment lengths of
  `4 × 3 × 60/96` s and drum patterns of 24 or 144 steps a bar; `6/8 chord changes at beat 1.5` for the strum chord.
- [ ] Step 2–4: run, implement, pass (`pnpm -C packages/engine-adapter test` targeted files).
- [ ] Step 5: Snapshot compare exit 0 (fixtures part); commit, push.

### Task 12: The C++ engine (browser and server render)

**Files:** code map §5 (`Resolver.h`, `Tonal.h`, `Guitar.h`, `Drums.h`, `ResolvedEvents.h`, `audio/Mixer.h`), tests in
`apps/web/wasm/engine/test/`; rebuild WASM and `casperaki_render` as their build scripts do (the native renderer goes
live when rebuilt — rebuild only after the tests pass).

**Decisions:** `Resolver` reads `song_.value("timeSignature", "4/4")` once (allowed: reading the song file), throws on
anything but the three, stores `beatsPerBar_` and `pulsesPerBar_`; the static `BEATS_PER_BAR` goes; `getChordAtTime`
wraps at `beatsPerBar_` and picks `chords[floor(t / beatsPerPulse)]` (4/4: unchanged code path); drum steps per bar
accept 32/192 for 4/4 and 24/144 for 3/4 and 6/8 and throw otherwise. Velocity tables:
- tonal (`legacyTonalVelocity`): 4/4 unchanged; 3/4 beat 0 → 0.8, beats 1, 2 → 0.6; 6/8 beat 0 → 0.8, beat 1.5 → 0.7,
  beats 0.5, 1, 2, 2.5 → 0.6; every other position keeps today's off-beat value.
- drums: 4/4 unchanged (`s == 16` mid-bar); 3/4 no mid-bar accent, beat steps (`s % 8 == 0`) as today's beat value;
  6/8 mid-bar accent at legacy step 12.
- Mixer whole-bar loop trimming uses the song's bar (only 4/4 songs have loops after Task 7, so this must stay 4/4 and
  throw if a non-4/4 song reaches it with a loop).

- [ ] Step 1: Failing C++ tests: waltz chord lookup at beats 2.9 / 3.0 gives bar-1 chord 3 / bar-2 chord 1; jig at 1.4 /
  1.5 gives chord 1 / chord 2; a tonal note in bar 3 of the waltz starts at beat 6 + its offset; the velocity values above.
- [ ] Step 2–4: run (the engine test runner in `apps/web/wasm/engine`), implement, pass; run the resolution/parity
  validators on the Task 0 songs: identical.
- [ ] Step 5: Rebuild WASM and `casperaki_render`; render the two fixtures to wav (scratchpad) and check their length
  equals the sum of section seconds ± 1 bar of tail; snapshot compare exit 0; commit, push.

### Task 13: The Tracktion engine and VST3 export

**Files:** `../casperaki_engine` (code map §9: Sequencer.cpp, SequencerUtils.h, TonalInstrument.h, TransitionPattern.h,
TransitionSample.h, Loop.h, CasperakiEngine.cpp) and `apps/native-engine` (same sites).

**Decisions:** the edit gets its time signature set at bar 1 (`3/4` or `6/8`; 4/4 untouched); every `* 4` / `fmod(…, 4)`
on beats uses the song's beats per bar; chord lookup as Task 12. Verify Tracktion's beat unit (quarter note) so a 6/8
bar is 3 quarter beats and the edit plays the same seconds as the WASM render.

- [ ] Step 1–4: a TesterApp/CLI run exports the jig fixture's edit; the edit's time signature reads 6/8, its length in
  seconds equals the WASM render's ± 1 bar; a 4/4 baseline song's exported edit is byte-identical to before.
- [ ] Step 5: Commit and push both repos (engine repo: `Casperaki/casperaki_engine`).

### Task 14: Brain — exports, AI song, hum, chops, transcription, videos, assistant

**Files:** code map §6 (export/rpp.ts, dawExportService.ts, aiSong/aceScore.ts and aiSongTask.ts, hum/sectionChords.ts,
hum/fit.ts, routes/hum.ts, sing/dropChops.ts, sing/transcribeTask.ts, sing/singTask.ts, sing/adlibsTask.ts, sing/plan.ts,
ace/aceLayerTask.ts, casting/video.ts, musicVideo/facts.ts, musicVideo/input.ts, musicVideo/writer.ts, video/videoInput.ts,
assistant/explain.ts, assistant/summary.ts, tasks/tasks.ts, render/loudnessCheck.ts, routes/patterns.ts,
sounds/enginePreview.ts, melodies/melodyLibrary.ts).

**Decisions:** REAPER `TEMPO <bpm> 3 4` / `TEMPO <bpm> 6 8` with the tempo REAPER expects for that denominator
(verify REAPER's semantics so a bar lasts `secondsPerBar`); README text `Tempo 120 BPM, 6/8 (80 dotted-quarter beats a
minute)`. `aceScore` accepts `3/4` and `6/8` from ACE and asks ACE for the song's metre via its `time_signature`
parameter. Every request to a Python service sends `beatsPerBar` (and `timeSignature`) explicitly. The assistant's
summary states the song's metre in plain words ("3 beats per bar, a waltz feel"). Drop chops: sixteenths per bar =
`beatsPerBar × 4`. Melody library half-bar chords: 3/4 and 6/8 use whole-bar slots.

- [ ] Step 1: Failing tests (existing spec files named in map §6 extended): rpp of the jig has `6 8`; the DAW README
  states 6/8; aceScore parses a 3/4 ACE score; the Sing plan request for the waltz carries `beatsPerBar: 3`; the
  assistant summary of the jig says 6/8; chops on the waltz stay inside bars.
- [ ] Step 2–4: run (`pnpm -C apps/brain exec vitest run <files>`), implement, pass.
- [ ] Step 5: Audit lines removed; commit, push.

### Task 15: Python services

**Files:** code map §8 (`_serving/adapters/amt.py`, `hum.py`, `ace-layer.py`, `ace-step.py`; `services/vocals/pipeline/
sing.py`, `adlibs.py`, `soulx.py`, `transcribe.py`, `fx.py`; `hum-beats/scripts/note_grid.py`).

**Decisions:** every service takes `beats_per_bar` from its request and errors (HTTP 400) when it is missing — no 4
default. The hum beat tracker runs `beats_per_bar=[3, 4]` and returns `beatsPerBar`; a 3 is offered to the user as 3/4
(6/8 is the user's change, Task 18). AMT bar windows use the request's beats per bar.

- [ ] Step 1: Failing tests in each service's tests folder: sing/adlibs/soulx timing with `beats_per_bar=3` puts bar 2
  at `3 × 60/bpm` s; a request without it gets 400; the hum tracker on a synthetic 3/4 hum (hum-beats generator) reports
  3.
- [ ] Step 2–4: run, implement, pass; restart the services the way their run scripts do (svc-vocals after fx.py changes).
- [ ] Step 5: Commit, push.

### Task 16: Brain — where a song's metre comes from

**Files:** the brain's new-song / fresh params path (`freshGenerateParams`), regenerate, empty-song route, hum-start
route, and their specs.

**Decisions:** a fresh song draws via `freshParamsOfGenre` (Task 2); the request may name `timeSignature`, checked
against `metresOfGenre(genre)` (400 `Children's songs can be 4/4, 3/4 or 6/8.`-style message listing the genre's
metres); empty songs accept all three; a hum start uses the hum's detected metre or the user's change; regenerate keeps
the stored metre. `GET /api/genres` (or wherever the dialog reads genres) lists each genre's metres.

- [ ] Step 1: Failing route tests: POST new song with `6/8` for brightPop → 400; empty song in brightPop with 6/8 → 201
  and `timeSignature: '6/8'`; regenerate of a 3/4 song stays 3/4; a 4/4 song regenerated is byte-identical.
- [ ] Step 2–4: run, implement, pass. Step 5: commit, push.

### Task 17: Web — timeline, playback, click, transport

**Files:** code map §7 bar-length and timeline entries (`editor/sequencerModel.ts` and its importers TimelineView,
ClipDetail, Ruler, TrackCanvas, TrackOverview, soloPlay, MusicVideoView; songFacts, recordTrack, ChopsWindow,
HumSongPage, hum/songTarget, layout/WaveformLane, layout/Transport, export/ExportDialog), `editor/sequencer/metronome.ts`.

**Decisions:** `BEATS_PER_BAR` export goes; the model exposes `timeSignature` and `beatsPerBar` from the song. The
metronome takes a `TimeSignature`: clicks at every beat in 4/4 and 3/4, at beats 0 and 1.5 in 6/8, accent on 1; the
schools pass `'3/4'`/`'4/4'` for their `meter: 3 | 4`. The transport reads `bar.beat` with the metre's beats (6/8 shows
the eighth: `bar.1`–`bar.6`). Tempo display uses `shownTempo` (`80 ♩.` for 6/8).

- [ ] Step 1: Failing vitest tests: ruler bar lines of the waltz every 3 beats; transport at beat 7 of the jig shows
  `3.3` (bar 3, eighth 3); metronome 6/8 gives 2 clicks a bar at 0 and 1.5; count-in for 3/4 is 3 clicks (one bar) or
  the existing count-in length in bars.
- [ ] Step 2–4: run (`pnpm -C apps/web exec vitest run <files>`), implement, pass. Step 5: commit, push.

### Task 18: Web — piano roll, chord lane, editors, pattern lab, score, Learn, MIDI, New-song dialog

**Files:** code map §7 remaining entries (ClipDetail grids, TabStrip, StrumChart, DrumLearnView, guitarChords,
noteEntry, ChordLane, hum/halfBars, HumChordRow, HumPianoRoll, melodyEdit, patterns/ChordToneGrid, GuitarGrid,
DrumGrid, BassGrid, MelodyLibraryPage, notation.ts, Score.tsx, export/midi.ts), the New-song dialog and song card, the
empty-song and hum-start pages.

**Decisions:** notation takes a `TimeSignature`: `M:3/4` or `M:6/8`, 6/8 beamed in groups of three eighths, the song
view passes the song's metre (school path keeps working). MIDI export writes `[3, 4]` / `[6, 8]` and section markers at
`startBar × beatsPerBar × PPQ`. The chord lane draws one chord box per pulse. The New-song dialog shows the drawn
metre on the card ("3/4 waltz", "6/8") and lets the user pick one of `metresOfGenre`; the empty-song path offers all
three; the hum-start page shows the detected metre with a 3/4 ↔ 6/8 ↔ 4/4 switch.

- [ ] Step 1: Failing tests: `notesToAbc` of the jig emits `M:6/8` and beams eighths in threes; MIDI export of the
  waltz has time signature 3/4 and bar 2 at tick `3 × PPQ`; chord lane of the jig shows 2 boxes a bar; the New-song
  dialog for children lists 4/4, 3/4, 6/8 and for brightPop only 4/4.
- [ ] Step 2–4: run, implement, pass. Step 5: commit, push.

### Task 19: Every remaining feature on the test songs

**Files:** brain integration specs (new `apps/brain/test/metre-features.spec.ts`).

**Decisions:** one spec walks the Goals list on the waltz and jig fixtures through the brain's own task and route
functions with the model services faked as the existing specs fake them: render (casperaki_render), mastering, Sing,
word check, tightening, vocal FX, chops, ad-libs, re-sing, transcription, Write lyrics, Write melody, rap, ACE layer,
uploaded track placement, stems, REAPER/Logic export, VST3 export, music/casting video inputs, the assistant. Each
feature that fails is fixed in the file that owns it.

- [ ] Step 1–4: write the spec, run it, fix until it passes; run `pnpm -C apps/brain test:fast` and compare with the
  known pre-existing failures (22 at 13af3c16: melodyLibrary counts, playback fakePlayback rackChains, unconfigured
  models/timeouts) — no new failures.
- [ ] Step 5: Commit, push.

### Task 20: Children's songs in 3/4 and 6/8

**Files:** `packages/song-schema/src/genres.ts` (children recipe `metres`), `packages/arrangement/src/vocals/catchy/
children-tunes.ts`, `children-rules.ts`, the children kinds' patterns, the nursery-tune bank.

**Decisions:** children's metre chances (proposal for the owner's listen): `{ '4/4': 0.5, '3/4': 0.3, '6/8': 0.2 }`.
The owner's 3/4 and 6/8 tunes join the nursery-tune bank with their metre; a stored tune (`childrenTunes`) is only drawn
for a song of its metre. Children's drum, bass, keys, piano and orchestral patterns in 3/4 and 6/8 (light, simple, from
Tasks 4–5's children feels) are written and named in the children's style tables. The children's melody uses the
`children-3-4` / `children-6-8` profile.

- [ ] Step 1: Failing tests: 300 fresh children's songs over seeds draw all three metres near the chances and generate
  without error; a 6/8 children's song's verses follow one stored 6/8 tune; the leak test still passes.
- [ ] Step 2–4: run, implement, pass. Step 5: commit, push.

### Task 21: Sweeps, gates, deploy and a listening batch

- [ ] Step 1: Sweeps: 300 fresh children's songs per new metre; 50 per new metre for every other genre with
  `allowAnyMetre` (the empty-song-then-edit path); zero errors.
- [ ] Step 2: `node scripts/metre/audit.mjs` exits 0 (remaining allow lines each name why they are not bar math).
- [ ] Step 3: Snapshot compare against `~/casperaki-data/metre-baseline/`: exit 0.
- [ ] Step 4: `bash deploy/datigator/deploy.sh`; live check: a fresh children's song in 3/4 and one in 6/8 generate and
  render (demo login with `x-gateway-login`), then delete them.
- [ ] Step 5: Listening batch in `~/casperaki-data/metre-batch-2026-12-19/`: 6 children's songs per new metre plus the
  two fixtures, each mastered and unmastered mp3 with its json; give the owner scp lines with `*` globs.
