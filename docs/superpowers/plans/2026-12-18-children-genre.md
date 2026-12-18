# Children's Genre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new base genre `children` ("Children's") whose fresh songs are simple nursery songs for ages 1–3, each one an action, listening or wind-down song drawn by chance.

**Architecture:** `children` joins `GenreSchema` as a base genre with its own tables. The three kinds are derived genres (`childrenAction`, `childrenListening`, `childrenWindDown`) drawn per song through the existing `GENRE_VARIANTS` mechanism (the same one that gives Bright Pop its styles), so the kind is stored in `song.genre` and regenerations keep it. A new lane family `orchestral` carries harp, solo woodwinds, harmonica and fiddle. The melody profile, forms and lyric brief come from the nursery transcriptions.

**Tech Stack:** TypeScript (pnpm monorepo: packages/song-schema, packages/arrangement, packages/engine-adapter, apps/brain, apps/web), vitest, Python data scripts, casperaki_engine `config/mix-config.json` (separate repo).

**Spec:** `docs/superpowers/specs/2026-12-18-children-genre-design.md` (read it first). The code map behind this plan, with line numbers, was taken on 2026-12-18; line numbers below are approximate, search by name.

## Global Constraints

- English only; warm adult singer; no hard tuning, gentle reverb, no ad-libs or vocal chops by default (children is **not** in `PRODUCED_VOCAL_GENRES` / `TIGHTENED_VOCAL_GENRES`).
- Visible to every user from the start (no admin gate).
- No synths of any kind, no heavy kits, no `popBrass` (the mute trumpet stays out), no sleigh bells, no woodblock in this build.
- Kinds drawn with equal chance. Tempo: action 100–126, listening 84–108, wind-down 60–76 bpm.
- Melody: range at most a ninth (14 semitones); at least 70% of melodic moves are steps (≤2 semitones) or repeated notes.
- Form: one tune repeated 3 to 8 times, sometimes alternating with a refrain; intro and ending 2–4 bars; at most 2½ minutes (150 s); under a minute allowed.
- Same tune, new words: every verse sings the verse tune; at most two split or merged notes per lyric line relative to the first verse. A refrain (chorus) keeps the same words every time.
- Action songs: a gap of at least 2 beats after each line of the verse tune, filled by accompaniment (a clap/shaker hit or an orchestral answer), never silence.
- The `kids` sounds, the children profile and the children patterns never reach other genres.
- Owner rules (CLAUDE.md): no fallbacks or silent defaults: a missing table entry throws with a clear message. Targeted tests only. Never `git add -A`; add named files; never leave changes staged (shared tree). Rebuild `packages/arrangement` dist (`pnpm -C packages/arrangement build`) before running downstream package tests.

## Review Focus

1. **Regenerating a part of a children's song** (new melody, new drums, Change sound) must keep its kind and its rules: the kind lives in `song.genre`; test that `orchestrate(generatorParams(song))` of each kind returns the same genre and passes the kind's checks (Task 1).
2. **A user-chosen bpm outside the drawn kind's range** (the dialog's default is 100, outside wind-down) must be moved into the kind's range, not rejected and not kept (Task 1).
3. **Forms with no verse at all** (chorus-only nursery forms, such as Baby Shark and This Old Man) must still produce a sung song with words and a melody (Task 4).
4. **Older songs and other genres are unchanged:** adding the `orchestral` family and the children entries must not change any other genre's fresh song for the same seed (Task 2, Task 3: snapshot one fresh song per existing genre before and after).
5. **The Studio's sound browser and "Use in song" with an orchestral sound** in a song of any genre (it used to borrow a donor part) must now land on an Orchestral track and render (Task 2).

---

### Task 1: The genre and its three kinds in song-schema

**Files:**
- Modify: `packages/song-schema/src/schemas/common.ts` (`GenreSchema`, `GENRE_TEMPO_RANGES`)
- Modify: `packages/song-schema/src/genres.ts` (`BASE_GENRE_RECIPES`, `BASE_VOCAL_SEND_LIFTS`, `BASE_LABELS`, `BASE_BLURBS`, `GENRE_RECIPES`, `GENRE_VARIANTS`)
- Modify: `packages/arrangement/src/context.ts` (`styleVariant`, `freshGenerateParams`)
- Test: `packages/song-schema/test/children-genre.spec.ts`, `packages/arrangement/test/children-kinds.spec.ts`

**Interfaces:**
- Produces: genre keys `'children'` (base), `'childrenAction'`, `'childrenListening'`, `'childrenWindDown'` (derived, `base: 'children'`); `export const CHILDREN_KINDS = ['childrenAction','childrenListening','childrenWindDown'] as const` in genres.ts; each derived recipe has `tempoRange`, `soundStyle: 'kids'`. Later tasks add fields to these recipes.

- [ ] **Step 1: Write the failing tests.**
  - song-schema: `GenreSchema.options` includes `'children'` (last); `GENRE_LABELS.children === "Children's"`; `GENRE_BLURBS.children === 'Simple songs for little ones'`; `GENRE_TEMPO_RANGES.children` is `{min:60,max:126,defaultBpm:100,legacyStyle:'popLoose'}`; `tempoRangeForGenre('childrenAction')` is 100–126, `childrenListening` 84–108, `childrenWindDown` 60–76; each kind's base is `'children'`.
  - arrangement: over seeds `kind-0`..`kind-299`, `freshGenerateParams({genre:'children', key:'C', bpm:100, seed})` draws each kind between 80 and 120 times and never plain `'children'`; the returned bpm is inside the drawn kind's range; with bpm 70 and a drawn `childrenAction` the bpm moves into 100–126; a bpm already inside the range is kept unchanged; for `'brightPop'` the bpm is never changed (existing behaviour).
- [ ] **Step 2: Run them, expect FAIL** — `pnpm -C packages/song-schema exec vitest run test/children-genre.spec.ts` and `pnpm -C packages/arrangement exec vitest run test/children-kinds.spec.ts`.
- [ ] **Step 3: Implement.** Append `'children'` to `GenreSchema`. Base recipe `children`: copy Organic Vibes' fields as a start, `label "Children's"`, `partsPlan 'pop'`, `alwaysPlays []`, `drumStyles {}`. Three derived recipes with the tempo ranges above and `soundStyle: 'kids'`, `blurb`s "Clap, stamp and jump along" / "Gentle songs to listen to" / "Soft songs for winding down". `GENRE_VARIANTS.children` = the three kinds with weight 1 each (the base itself not drawable: if `GENRE_VARIANTS` needs the base listed, give it weight 0 and make `styleVariant` skip zero weights). In `freshGenerateParams`, after the variant draw: if the drawn genre has its own `tempoRange` and the chosen bpm is outside it, draw a whole bpm uniformly inside it from `createRng(`${seed}:kind-tempo`)`.
- [ ] **Step 4: Run them, expect PASS.** Also run `pnpm -C packages/song-schema exec tsc --noEmit` and fix every `Record<Genre,…>` compile error in song-schema only (others follow in Task 3).
- [ ] **Step 5: Commit** the named files: `feat(genres): children's genre and its three kinds (action, listening, wind-down)`.

### Task 2: The `orchestral` lane family

**Files:**
- Modify: `packages/arrangement/src/selection/types.ts` (`InstrumentFamilySchema`), `selection/index.ts` (`LANE_BASE_NAME`, a lane spec `ORCHESTRAL_KIDS`, `ALL_LANE_SPECS`, `ORCHESTRAL_GENRE_SUPPORT`, `userSoundFamily`), `orchestrate/index.ts` (`DISPLAY_NAME_FOR_ROLE`), `patterns/index.ts` (`GENERATOR_BY_FAMILY`), `patterns/chord-tones.ts` if it enumerates, `edits/track-edits.ts` (`FAMILY_LABELS`)
- Modify: `packages/engine-adapter/src/index.ts` (`LaneBuilderKind`, `KIND_CONFIG`, `CHORD_TYPE_BY_KIND`, `kindFromGroup`, `kindFromLegacyName`, `buildLaneInst`), `packages/engine-adapter/src/synths.ts` (`buildOrchestralSoloInst`)
- Modify: `apps/brain/src/routes/sounds.ts` (`FAMILY_PART`), `apps/brain/src/sounds/soundCatalog.ts` (`donorKind`: orchestral now its own part), `apps/brain/src/assistant/tools.ts` (description of kinds)
- Modify: `apps/web/src/api/tracks.ts`, `api/patterns.ts`, `api/sounds.ts`, `pages/PatternLabPage.tsx`, `schools/production/partName.ts`
- Test: `packages/arrangement/test/orchestral-lane.spec.ts`, `packages/engine-adapter/test/orchestral-lane.spec.ts`

**Interfaces:**
- Produces: family `'orchestral'`, lane name `'Orchestral'` (`'Orchestral 2'` for a second), lane spec `ORCHESTRAL_KIDS` = `{familyClass:'orchestral', cfg:{family:'orchestral', lowLevels:['orchestralHarp','orchestralWoodwindsSolo','orchestralViolinSolo']}}`; `ORCHESTRAL_GENRE_SUPPORT.orchestral = new Set(['children'])`; engine inst type `'orchestral'` built by `buildOrchestralSoloInst(displayName, input)` wrapping `buildOrchestralInst` with engineType `'orchestral'`. Pattern generator for the family: until Task 6, the existing orchestral-bank generator used by popStrings.

- [ ] **Step 1: Before touching code, save a snapshot** of one fresh song per existing genre (`orchestrate(freshParamsOfGenre({genre, key:'C', bpm: DEFAULT_BPM_BY_GENRE[genre], seed:'snap-1'}))`, JSON) to the scratchpad, for Review Focus 4.
- [ ] **Step 2: Write failing tests:** `userSoundFamily` of a catalogue row with family `orchestral` is `'orchestral'`; a song built with an `ORCHESTRAL_KIDS` lane (force it via the lane spec in a children song, after Task 3, or via `trackOptions` "add track" with the harp's catalogue id) has a track named `Orchestral` whose catalogue entry is the harp; `toEngineFixture` of that song emits an inst of type `'orchestral'` with the harp's sample path (it used to be dropped); "Use in song" with the flute's id on an Organic Vibes song makes an `Orchestral` track (Review Focus 5).
- [ ] **Step 3: Run, expect FAIL.**
- [ ] **Step 4: Implement** the family through every table and union listed above. `kindFromGroup('orchestral')` returns the new kind; never fall through silently: an unknown group throws (today it drops the lane).
- [ ] **Step 5: Run, expect PASS;** then `pnpm -C packages/arrangement build` and re-run the snapshot from Step 1: every existing genre's song is byte-identical. Run `pnpm -C packages/engine-adapter exec vitest run test/all-genre.spec.ts test/instrument-volume-types.spec.ts` and `pnpm -C apps/brain exec vitest run` on the sounds specs (`test/*sound*`).
- [ ] **Step 6: Commit** `feat(arrangement): an Orchestral track type for harp, solo woodwinds and fiddle`.

### Task 3: Children's entries in every genre table; a first song that generates

**Files:**
- Modify (arrangement): `selection/index.ts` (`SUPPORTED_GENRES`, `rollRoster` case → a new `rollChildrenRoster`, `ADD_ONE_SPECS`, `BREAK_ADD_ONE_SPECS`, the `partsPlan 'pop'` roster branch → `rollChildrenRoster`, lane specs `KIDS_KEYS` = keys with lowLevels `['keysMallets','keysToy','keysAcousticPiano']`), `vocals/index.ts` (`SUPPORTED_GENRES`), `vocals/catchy/habits.ts` (`GROUP_OF.children = 'sheeran'`), `vocals/catchy/strategy.ts` (`OF_GENRE` for children and each kind: `['between']`), `vocals/catchy/formula.ts` (`RHYTHM` children 0.35 and kinds), `patterns/synths.ts` (`GENRE_SYNTH_STYLES.children = []`, and make sure an empty list means "no synth lane", never reached), `patterns/bass-generators.ts` (`LEGACY_BASS_GENRE_STYLES.children = ['simple']`), `arrangement-polish/signal-processors.ts` (children in `FADE_GENRES` only), `arrangement-polish/overrides.ts` (`LEGACY_DRUM_STYLE.children = 'organicVibes'`)
- Modify (data): `data/patterns/{drums,pad,bass,keys,strings,guitar}/bank-index.json` (`genreStyles.children`: pad = OV's soft chord styles, bass `['brightPopSM']`→ use OV's, keys `['library']` plus a `children` bucket in `piano/library.json` copied from OV's simple patterns, strings `['organicVibes']`, guitar `['arpeggio']`, drums from Task 6 — for now OV's `popLooseAlgo`), `data/patterns/guitar/virtualGuitaristStyleMap.json` (tag the soft OV strum/pick entries with children), `data/progressions.json` (8–12 rows tagged children: I–IV–V–I, I–V–I, I–IV–I–V, I–vi–IV–V, one or two chords per bar, last chord I), `data/lyrics/seed-phrases.json` (4 toddler seed phrases), `data/vocals/precedents/bank-index.json` (`genres.children` from Task 5; for now `melodic:['real-children']`, `rhythmic` the OV one)
- Modify (brain): `casting/cast.ts` (children: ice 1, nicky 0, love 1, bob 0.5), `lyrics/lyricsFirst.ts` and `lyrics/lyricist.ts` (`GENRE_LABELS.children = 'simple nursery songs for toddlers aged 1 to 3'`), `artwork/tasks.ts` (`STYLE.children = 'a gentle, colourful song for toddlers'`), `sounds/soundCatalog.ts` (works through `SUPPORTED_GENRES`)
- Modify (engine repo `~/apps/casperaki_engine`): `config/mix-config.json` `instrumentTargetVolume`: add `children` to the genre list of each of Organic Vibes' 8 rows; same in `apps/native-engine/config/mix-config.json` if it is a copy. Commit and push that repo separately.
- Test: `packages/arrangement/test/children-pop.spec.ts` (copy the shape of `test/organic-vibes-pop.spec.ts`)

**Interfaces:**
- Consumes: Task 1 genre keys, Task 2 `ORCHESTRAL_KIDS`.
- Produces: `rollChildrenRoster(rng, kind)` in selection/index.ts: per kind, the lanes from the spec's table: action = drums, bass, `KIDS_KEYS`, acoustic guitar, `ORCHESTRAL_KIDS`; listening = drums (percussion only, Task 6), bass, `KIDS_KEYS`, `ORCHESTRAL_KIDS`, strings 50%; wind-down = `KIDS_KEYS`, `ORCHESTRAL_KIDS`, strings, bass 50%, no drums.

- [ ] **Step 1: Write failing tests** in children-pop.spec.ts over 30 fresh songs per kind (`orchestrate(freshGenerateParams({genre:'children', key, bpm:100, seed:`ch-${i}`}))`): every song generates; no lane of family `synths`, `pluckedSynths` or `popBrass`; every tonal sound in a keys or orchestral lane has `mainStyle === 'kids'` or is the acoustic piano; at least one lane is `Orchestral` in ≥80% of songs; wind-down songs have no drum events; `all-genre-coverage.spec.ts` and engine-adapter `all-genre.spec.ts` pass with children in the genre list.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the entries above. Every missing-entry path keeps throwing for unknown genres.
- [ ] **Step 4: Run, expect PASS;** re-run the Task 2 snapshot (other genres unchanged); `pnpm -C apps/brain exec tsc --noEmit`.
- [ ] **Step 5: Commit** (two repos) `feat(children): the children's genre in every genre table; songs generate`.

### Task 4: Forms from the nursery songs

**Files:**
- Move: the 9 film songs from `packages/arrangement/data/vocals/transcriptions/children/` to a new folder `transcriptions/childrenFilm/` (`a-spoonful-of-sugar`, `hakuna-matata`, `i-just-cant-wait-to-be-king`, `i-wanna-be-like-you`, `surface-pressure`, `the-bare-necessities`, `try-everything`, `under-the-sea`, `youve-got-a-friend-in-me`); `scripts/transcriptions/convert.py` (`NOT_RECORDED` gains `childrenFilm`); re-run convert.py (all genres) and `scripts/real-forms/build-real-forms.ts`
- Modify: `packages/arrangement/src/structure/genre-forms.ts` (`GENRE_FORMS.children`, `REAL_FORM_FOLDERS.children = 'children'`, kinds resolve to it)
- Test: `packages/arrangement/test/children-forms.spec.ts`

**Interfaces:**
- Produces: `GENRE_FORMS.children = { minSec: 40, maxSec: 150, intros: [2,4], outros: [2,4], forms: <from real forms> }`; repeats of the tune capped at 8.

- [ ] **Step 1: Failing tests** over 30 fresh songs per kind: song length ≤150 s at its bpm; intro and outro 2–4 bars; the sung body is one section type repeated 3–8 times, or two types alternating (verse/chorus), never a pre-chorus or bridge; chorus-only forms produce a song whose every sung section has melody notes and lyric slots (Review Focus 3); `mlDataRaw-real-children.json` names no film song.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement** (move with plain `mv` then `git add` both paths in the commit, not `git mv`, so nothing sits staged). Where real-form intros or outros are 0 or above 4, clamp them into 2–4 for this genre. **Step 4: PASS.** **Step 5: Commit** `feat(children): forms from the nursery songs; film songs moved out of the children's bank`.

### Task 5: The children's melody

**Files:**
- Create: `packages/arrangement/data/vocals/profiles/children.json` (`npx tsx scripts/melody-profile/build-profile.ts children real-children none`, run in packages/arrangement)
- Modify: `data/vocals/phrasing.json` (a `real-children` rhythm entry, built by `scripts/melody-reference/build-phrasing.ts`), `data/vocals/precedents/bank-index.json` (`genres.children.{verse,chorus,preChorus,bridge}`: `melodic:['real-children']`, `rhythmic:'real-children'`), `src/vocals/catchy/` melody checks for children (a `childrenMelodyOk(notes)` used when drawing: redraw until it passes, throw after 50 tries with the reason)
- Test: `packages/arrangement/test/children-melody.spec.ts`

**Interfaces:**
- Produces: `childrenMelodyOk(notes: readonly {midi:number}[]): {ok: boolean, why?: string}` exported from `src/vocals/catchy/children-rules.ts`.

- [ ] **Step 1: Failing tests:** `childrenMelodyOk` rejects a range of 15 semitones and a line with 40% leaps, accepts Twinkle's first 8 bars (from the bank); over 30 fresh songs per kind every sung section passes it; every verse of a song has the same pitch sequence as the first verse, up to two split or merged notes per line (compare after lyric recut, Task 7 makes this hold for written lyrics); action songs: every 2-bar line of the verse tune ends at least 2 beats before the next line starts.
- [ ] **Step 2: FAIL. Step 3: Implement** (the action gap is a rule in the children rules: for `childrenAction` the drawn line rhythm must leave its last 2 beats empty; redraw otherwise). **Step 4: PASS.** **Step 5: Commit** `feat(children): melody profile, rhythm and toddler melody rules`.

### Task 6: Patterns: gentle drums, answering lines

**Files:**
- Create: authored drum styles in `packages/arrangement/data/patterns/authored/` registered in `drums/bank-index.json`: `childrenBounce` (kick on 1 and 3, soft snare or clap on 2 and 4, shaker eighths, closed hat optional), `childrenShaker` (shaker eighths, clap on 2 and 4, nothing else)
- Modify: the kinds' recipes (Task 1 file): `childrenAction.drumStyles` all sung sections `['childrenBounce']`, `childrenListening` `['childrenShaker']`, `childrenWindDown` `sectionParts` without drums everywhere
- Create: `packages/arrangement/src/patterns/answering-lines.ts`: `generateAnsweringLine(ctx, section, vocalNotes): PatternNote[]`: 2–3 chord-tone notes in each gap of ≥2 beats between sung lines, in the orchestral lane; nothing under sung notes. Wire as `GENERATOR_BY_FAMILY.orchestral` for children songs (other genres never have the lane).
- Test: `packages/arrangement/test/children-patterns.spec.ts`

- [ ] **Step 1: Failing tests:** action songs' drum events use only kick, snare, clap, shaker and closed hat; listening songs' only shaker and clap; wind-down none; in action songs every vocal gap of ≥2 beats has at least one orchestral or clap/shaker event (Global Constraint: never silence); orchestral notes never overlap sung notes.
- [ ] **Step 2: FAIL. Step 3: Implement. Step 4: PASS. Step 5: Commit** `feat(children): gentle drum styles and orchestral answering lines`.

### Task 7: Words: the toddler brief, same tune with new words

**Files:**
- Modify: `apps/brain/src/lyrics/lyricsFirst.ts` (children brief: the spec's Goals words list plus the kind's line from the spec table; ask for the tune's exact syllable count per line; refrain words fixed), `packages/arrangement/src/edits/vocal-edits.ts` (`applyLyricsFirst`: for children genres, a verse part keeps the first verse's notes and only splits or merges up to two notes per line to fit its syllables; more than two → throw a clear error that the task retries the line)
- Test: `apps/brain/test/children-lyrics.spec.ts` (prompt contains the brief, the kind line, the syllable counts), `packages/arrangement/test/children-words.spec.ts` (fit: same count → identical notes; one extra syllable → one split; three extra → throws)

- [ ] **Step 1: Failing tests** as above. **Step 2: FAIL. Step 3: Implement.** The Write-lyrics task retries a line once on the fit error before failing the task with the message (no silent acceptance). **Step 4: PASS** (`pnpm -C apps/brain test:fast` subset for lyrics). **Step 5: Commit** `feat(children): toddler lyric brief; verses keep the tune`.

### Task 8: Listen, deploy, record

- [ ] **Step 1:** Generate 6 fresh songs of each kind on datigator through the brain API (or `orchestrate` + render script used in `packages/engine-adapter/test/render-seeds.spec.ts`), render to WAV in `~/casperaki-data/children-batch-2026-12-18/`, and give the owner a Mac scp line with a `*` glob.
- [ ] **Step 2:** Run the targeted specs of Tasks 1–7 together, plus `all-genre-coverage`, engine-adapter `all-genre`, and `pnpm -C apps/brain test:fast`. All pass (known pre-existing failures: brightPop/edm chorusRepeats and the Schlager "later chorus line" test; name any other failure).
- [ ] **Step 3:** Deploy with `~/apps/casperaki/deploy/datigator/deploy.sh`; check a fresh children song from the live brain.
- [ ] **Step 4:** Update memory `children-genre.md` and the Agent Notes Casperaki page: what shipped, what is open (6/8 and 3/4, woodblock/hand-percussion part, ukulele, the 13 tunes, the owner's listen).
