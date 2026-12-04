# Catchier Melodies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New songs get sung melodies that repeat a clear idea, lift into the chorus, fit their genre and stay singable after they are cut to the lyrics.

**Architecture:** A new unit, `packages/arrangement/src/vocals/catchy/`, lays many pitch shapes on many rhythms (recut to the words when there are any), repairs each result, scores it against the genre's measured habits and draws from the best few. Fresh songs carry a mark; the chosen melodies and progressions are recorded in the song's generator params. Songs without the mark run today's code unchanged.

**Tech Stack:** TypeScript (ESM, zod, vitest, tsx), JSON data files, Python for measuring recordings (Demucs, Whisper large-v3, Beat This!, the hum service).

**Spec:** `docs/superpowers/specs/2026-12-04-catchier-melodies-design.md`

## Global Constraints

- **Worktree:** `~/apps/casperaki-melodies`, branch `feat/catchier-melodies` from `feat/full-flow`. It must sit beside `~/apps/open_teamsuzie` (workspace links). The live app runs from `~/apps/casperaki`: never build or edit there.
- **Saved songs do not change.** Everything new needs `params.params.catchyMelodies === true`. Existing banks, their order and their rng draws stay as they are. Goldens must pass without updating them.
- **No fallbacks.** Missing data or an unrepairable melody throws, naming the section and the reason.
- **Determinism:** randomness only through `ctx.rng.fork(...)` or `createRng(...)` with a name of its own.
- **Units:** inside `catchy/`, pitches are Vocal-lane MIDI (bank note number + 12, then moved into the key). Starts and durations are beats from the section's start.
- **Range:** lowest note 55. Highest: verse 67, other sections 76. A recipe's `lessons.melodyMaxNote` + 12 replaces it (Dance pre-chorus, chorus and break: 71).
- **Left on today's path:** Casperaki Techno; a hummed chorus (`userChorus`); rap.
- **Recordings, tunes and lyrics of real songs never enter the repo.** Only numbers do.
- **Tests:** run targeted specs while working (`pnpm -C packages/arrangement exec vitest run test/<file>`), the full arrangement suite (4–6 minutes) once before the branch is merged. Run `pnpm -C packages/arrangement build` before testing `apps/brain`. About 39 brain tests may already fail on a catalogue entry without a public name: record the failures at the branch point and compare.
- No GPU experiments or side-by-side renders beyond those listed here.

## Review Focus

1. A section type added after the song was made (Add section: a bridge) gets a melody, and it is recorded. (Task 6)
2. A hummed chorus keeps its notes and chords; the other sections use the new melodies and lift towards it. (Task 6)
3. Two sections of one type with different chords (an arrangement redone over kept chords): held notes fit each section's own chords. (Task 6)
4. Lines of 4 and of 11 syllables on the same shape keep its first, last, highest and lowest notes where there is room. (Task 4)
5. Sections of 4, 8, 12 and 16 bars all get a melody, with as many lyric lines as today. (Task 6)

## Files

| File | Responsibility |
|---|---|
| `packages/arrangement/src/vocals/catchy/measure.ts` | what a melody is like, in numbers |
| `…/catchy/habits.ts`, `data/vocals/habits.json` | each genre's habits |
| `…/catchy/strategy.ts` | bubblegum, in between, edgy |
| `…/catchy/cost.ts` | how far a melody is from catchy (lower is better) |
| `…/catchy/shape.ts` | pitch shapes and laying them on a rhythm |
| `…/catchy/repair.ts` | chords, jumps, range, the hook brought back |
| `…/catchy/copy-check.ts` | refuses copies of transcribed songs |
| `…/catchy/choose.ts` | pools, candidates, the draw |
| `…/catchy/params.ts` | the mark and what a song records |
| `src/chords/progressions.ts`, `data/progressions.json` | labelled progressions |
| `src/edits/catchy-edits.ts` | lyrics, new melody, new rhythm, rewrite for marked songs |
| `scripts/melody-reference/` | measuring recordings and building `habits.json` |

---

### Task 1: Measures and habits from the banks

**Files:**
- Create: `packages/arrangement/src/vocals/catchy/measure.ts`, `packages/arrangement/src/vocals/catchy/habits.ts`, `packages/arrangement/scripts/melody-reference/build-habits.ts`, `packages/arrangement/data/vocals/habits.json`
- Test: `packages/arrangement/test/catchy-measure.spec.ts`

**Interfaces:**
- Consumes: `loadPrecedentBank(bankId)` (`vocals/precedents.ts`).
- Produces:
```ts
export interface MelodyNote { readonly start: number; readonly duration: number; readonly midi: number }
export const PITCH_MEASURES = ['pitchRepeat', 'step', 'sameNote', 'range'] as const;
export const RHYTHM_MEASURES = ['notesPerBar', 'offbeat', 'startOn', 'startAfter', 'startBefore', 'rhythmRepeat', 'lineRest'] as const;
export type Measure = (typeof PITCH_MEASURES)[number] | (typeof RHYTHM_MEASURES)[number];
export function measureMelody(notes: readonly MelodyNote[], bars: number): Record<Measure, number>;
// habits.ts
export type SungType = 'verse' | 'preChorus' | 'chorus' | 'bridge';
export interface Habit { readonly mean: number; readonly sd: number; readonly n: number }
export interface GroupHabits { readonly sections: Record<SungType, Record<Measure, Habit>>; readonly lyrics?: { readonly syllablesPerLine: number; readonly repeatedLines: number } }
export type HabitGroup = 'luke' | 'martin' | 'sheeran' | 'guetta' | 'schlager' | 'latin' | 'rock' | 'urban';
export function habitGroup(genre: string): HabitGroup;   // a song's genre key, derived ones too
export function habitsOf(genre: string, type: SungType): Record<Measure, Habit>;
```

Definitions, per 2-bar line (8 beats):
- `rhythmRepeat`: shared onsets of lines 1 and 3 over all their onsets. `pitchRepeat`: equal pitches of lines 1 and 3, in order, over the longer line. Both 0 with fewer than 3 lines.
- `startBefore`: share of lines led into by a note starting in the beat before the line, with under half a beat of rest after it. `startOn`: otherwise a note on beat 0. `startAfter`: the rest. They add up to 1.
- `lineRest`: beats from the line's last note end to the line's end, averaged. `step`: share of intervals of 1–2 semitones. `sameNote`: share of 0. Intervals inside lines only.

Groups: luke = casperakiPop, casperakiPopBubblegum, casperakiPopCandidate; martin = brightPop; sheeran = organicVibes, ballad; guetta = edm, casperakiDanceExtended; the others by name. `habitGroup` throws for any other genre.

Songs per group, by bank title:
- luke: My life would suck without you, Hot n cold, I kissed a girl, California Gurls, Birthday, Take it off, Timber, Tik tok, Roar, Teenage dream, Till the world ends, Hold it against me
- martin: Baby one more time, I want it that way, As long as you love me, Break free, Can't feel my face, Problem, Bang bang, Since u been gone, So what
- sheeran: Photograph, Bad habits, Celestial, Shivers, Thinking out loud, American town, Beautiful people, South of the border, Shape of you
- guetta: Titanium, Turn me on, When love takes over
- schlager, latin, rock, urban: their own banks (`schlager`, `rhythmic-latin`, `rhythmic-rock`, `rhythmic-urban`)

Rhythm banks hold no pitches, so they count for rhythm measures only. Where a group has fewer than 3 pitched melodies for a section type, its pitch measures come from all songs of the `drLuke` bank; where it has fewer than 3 bridges, the bridge takes the pre-chorus numbers. The script writes these substitutions into `habits.json` as `"from"` notes, so they are visible. Every `sd` is at least 0.05 for shares and 0.5 for the others.

- [ ] **Step 1: Write the failing tests**
```ts
const n = (start: number, midi: number, duration = 1) => ({ start, duration, midi });
it('a line repeated after another line counts as a full repeat', () => {
  const line = (at: number) => [n(at, 60), n(at + 1, 62), n(at + 2, 64)];
  const m = measureMelody([...line(0), n(8, 67), n(12, 65), ...line(16), n(24, 60)], 8);
  expect(m.rhythmRepeat).toBe(1);
  expect(m.pitchRepeat).toBe(1);
});
it('line starts add up to 1 and tell a pickup from a late start', () => {
  const m = measureMelody([n(0, 60), n(7.5, 62, 0.5), n(8, 64), n(17, 60)], 6);
  expect([m.startOn, m.startBefore, m.startAfter].map((x) => Number(x.toFixed(2)))).toEqual([0.33, 0.33, 0.33]);
});
it('every sung genre has habits for every section type; techno has none', () => {
  for (const g of [...GenreSchema.options, 'casperakiPop', 'casperakiPopBubblegum', 'casperakiPopCandidate', 'casperakiDanceExtended'])
    for (const t of ['verse', 'preChorus', 'chorus', 'bridge'] as const) expect(habitsOf(g, t).notesPerBar.mean).toBeGreaterThan(1);
  expect(() => habitGroup('casperakiTechno')).toThrow(/casperakiTechno/);
});
```
- [ ] **Step 2: Run** `pnpm -C packages/arrangement exec vitest run test/catchy-measure.spec.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement** `measure.ts`, `build-habits.ts` (writes `data/vocals/habits.json`; also reads `scripts/melody-reference/recordings.json` when Task 2 has made it) and `habits.ts` (zod-validated loader). Run the script with `pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-habits.ts`.
- [ ] **Step 4: Run the test again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(melodies): measure melodies and each genre's habits`.

### Task 2: Habits from Ed Sheeran and David Guetta recordings

**Files:**
- Create: `packages/arrangement/scripts/melody-reference/measure-recordings.py`, `packages/arrangement/scripts/melody-reference/recordings.json`, `packages/arrangement/scripts/melody-reference/README.md`
- Modify: `packages/arrangement/data/vocals/habits.json` (rebuilt)
- Test: `packages/arrangement/test/catchy-measure.spec.ts`

**Interfaces:**
- Consumes: `measureMelody` (through `build-habits.ts`).
- Produces: `recordings.json`: `{ song, group: 'sheeran' | 'guetta', sections: { type: SungType, measures: Record<Measure, number>, syllablesPerLine: number, repeatedLines: number }[] }[]`. No notes, no words.

Songs: "Shape of You", "Castle on the Hill", "Shivers", "Bad Habits"; "Titanium", "Without You", "When Love Takes Over", "Memories". ("Castle on the Hill" stands in for the spec's "Perfect", which is in 12/8 and would distort the numbers.)

- [ ] **Step 1: Write the script**, working in `/mnt/d/casperaki-data/melody-reference/<song>/` (outside the repo). Steps per song: yt-dlp audio; Demucs `htdemucs_ft` vocals; Beat This! beats (`apps/brain/python/beat_track.py`) fitted to a steady grid as `scripts/drum-reference/measure_hits.py` does; Whisper large-v3 word times; the hum service's pitch notes for the vocal (`POST /transcribe`, click mode, as `apps/brain/src/sing/transcribeTask.ts` calls it), snapped to eighths. Sections: the chorus is the first 8 bars whose words come back later; the verse is the first 8 sung bars; the pre-chorus is what lies between. `repeatedLines` is the share of a section's 2-bar lines whose words occur elsewhere in the song.
- [ ] **Step 2: Run it** for the eight songs. Print bpm, section start times and notes per section. Expected: 8 songs, each with a verse and a chorus, and bpm within 2 of the published tempo (half or double allowed). Correct a wrong section by passing its start time as an argument, and record the argument in the README.
- [ ] **Step 3: Add the test**: every entry of `recordings.json` has only the keys `song`, `group`, `sections`, and every section only `type`, `measures`, `syllablesPerLine`, `repeatedLines`.
- [ ] **Step 4: Rebuild `habits.json`** with the Task 1 script; run `test/catchy-measure.spec.ts`. Expected: PASS, and no `"from"` note left on the verse or chorus of `sheeran` and `guetta`.
- [ ] **Step 5: Commit** `feat(melodies): habits measured from Ed Sheeran and David Guetta songs`.

### Task 3: Strategies and the cost, checked against hits

**Files:**
- Create: `packages/arrangement/src/vocals/catchy/strategy.ts`, `packages/arrangement/src/vocals/catchy/cost.ts`, `packages/arrangement/scripts/melody-reference/export-saved-songs.py`, `packages/arrangement/test/fixtures/catchy/saved-songs.json`
- Test: `packages/arrangement/test/catchy-cost.spec.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
```ts
export type Strategy = 'bubblegum' | 'between' | 'edgy';
export function strategiesFor(genre: string): readonly Strategy[];
export function songStrategy(ctx: GeneratorContext): Strategy;  // ctx.rng.fork('vocals/strategy').pick(strategiesFor(song's genre key))
export interface CostInput {
  readonly notes: readonly MelodyNote[]; readonly bars: number; readonly type: SungType;
  readonly habits: Record<Measure, Habit>; readonly strategy: Strategy;
  readonly wordFit?: number;      // recutFit, summed over the section
  readonly repairedShare: number; // notes the repair changed, 0..1
  readonly chorus?: { readonly mean: number; readonly peak: number };
}
export function melodyCost(c: CostInput): number; // lower is better
export const LIFT = { min: 3, max: 5 } as const;
```

Strategies: edm, casperakiDanceExtended, schlager, casperakiPopBubblegum → bubblegum; brightPop, casperakiPop → all three, equally likely; casperakiPopCandidate, rock, urban → edgy; ballad, organicVibes, latin → between.

Cost: for each measure, `max(0, |x − target| / sd − 0.5)²`, at most 4, where target = mean + strategy shift × sd. Shifts: bubblegum `pitchRepeat +0.75, step +0.5, offbeat −0.75, startOn +0.5`; edgy `range −1, offbeat +0.75, startAfter +0.5, sameNote +0.5`; between none. Then + `wordFit` / lines + 10 × `repairedShare`. With `chorus`: a verse's mean outside 3–5 semitones under the chorus mean costs 1.5 per semitone; any section's note above the chorus peak costs 4 per semitone.

- [ ] **Step 1: Export the fixture.** The script opens `~/casperaki-data/songs.sqlite` read-only and writes, for each saved project song with `lyricRhythms`, its genre, bpm and the notes of the first section of each sung type (notes only, no words or owner). Different versions with identical notes are written once.
- [ ] **Step 2: Write the failing tests**
```ts
it('transcribed hits cost less than our saved songs, each judged by its own genre', () => {
  // A hit is judged by habits built without that song (leave one song out), so it cannot match itself.
  expect(mean(hitCosts)).toBeLessThan(mean(savedSongCosts));
});
it('a verse level with the chorus costs more than one 4 semitones under it', () => { expect(cost({ verseMean: 66 }, { mean: 66 })).toBeGreaterThan(cost({ verseMean: 62 }, { mean: 66 })); });
it('Bright Pop draws all three strategies over 60 seeds; Dance only bubblegum', …);
```
The hits are the `drLuke`, `schlager` and `limitedRange` entries. Export the habit-building function from `build-habits.ts` into `habits.ts` as `buildHabits(entries)` so the test can leave a song out.
- [ ] **Step 3: Run** `vitest run test/catchy-cost.spec.ts`. Expected: FAIL, modules missing.
- [ ] **Step 4: Implement.** If the first test fails on the numbers, adjust the weights and say which in the commit. Do not weaken the test.
- [ ] **Step 5: Run it again.** Expected: PASS. **Commit** `feat(melodies): three strategies and a cost that prefers real hits`.

### Task 4: Shapes, repair and the copy check

**Files:**
- Create: `packages/arrangement/src/vocals/catchy/shape.ts`, `packages/arrangement/src/vocals/catchy/repair.ts`, `packages/arrangement/src/vocals/catchy/copy-check.ts`
- Test: `packages/arrangement/test/catchy-repair.spec.ts`

**Interfaces:**
- Consumes: `MelodyNote`; `heardStress` (`vocals/stress.ts`); `parseChord`; `Precedent`.
- Produces:
```ts
export interface Shape { readonly id: string; readonly bars: number; readonly lines: readonly (readonly { midi: number; duration: number }[])[] } // in C
export function shapeOf(p: Precedent): Shape;
export function fitToCount(line: Shape['lines'][number], count: number): number[];
export function layShape(shape: Shape, rhythm: readonly { start: number; duration: number }[], bars: number, keyOffset: number): MelodyNote[];
export function repeatedLines(shape: Shape): readonly (number | undefined)[]; // per line, the earlier line it repeats
export interface RepairInput { readonly notes: readonly MelodyNote[]; readonly bars: number; readonly chordAt: (beat: number) => string; readonly scale: ReadonlySet<number>; readonly low: number; readonly high: number; readonly repeats: readonly (number | undefined)[] }
export function repairMelody(r: RepairInput): { readonly notes: MelodyNote[]; readonly repairedShare: number } | undefined; // undefined: cannot be repaired
export function copiedSong(notes: readonly MelodyNote[]): string | undefined; // the title it copies
```

`fitToCount`: while there are too many notes, drop the inner note whose removal leaves the smallest largest step, never the first, last, highest or lowest while another can go. While there are too few, sing the longest note once more. `repeatedLines`: a line repeats an earlier one when at least half its pitches are equal, in order.

`repairMelody`, line by line. A line that repeats an earlier one starts from that line's repaired pitches (`fitToCount` when the counts differ), except its last two notes. Then an exact search (dynamic programming over the last two pitches) picks every pitch from the scale notes within 5 semitones of the wanted one, at cost 1 per changed note + 0.1 per semitone, under these rules:
- a note of a beat or longer is a chord tone
- no step over 9 semitones
- a step over 5 lands on a note `heardStress` does not call `'-'`, and the next note turns back by 1–2 semitones (free when it lands on the line's last note)
- the first note is at most 12 from the previous line's last
- every note in `[low, high]`

`copiedSong` compares windows of 8 notes (7 intervals and 7 onset gaps) with the `drLuke`, `schlager` and `limitedRange` banks. A window with fewer than 3 different pitches never counts: repeated notes are in every song.

- [ ] **Step 1: Write the failing tests**
```ts
it.each([4, 11])('a line of %i syllables keeps the first, last, highest and lowest note', (count) => {
  const line = [60, 62, 67, 64, 59, 62, 60].map((midi) => ({ midi, duration: 1 }));
  const out = fitToCount(line, count);
  expect(out).toHaveLength(count);
  expect([out[0], out.at(-1), Math.max(...out), Math.min(...out)]).toEqual([60, 60, 67, 59]);
});
it('a leap away and straight back is smoothed, changing one note', …);         // 60 69 60 over C: one pitch differs, no step over 5
it('a held note outside its chord moves onto it, a short one stays', …);       // F over C for 2 beats moves; for half a beat stays
it('a line that repeats in the shape repeats after the words changed its length', …); // lines 1 and 3 with 7 and 6 notes: first 4 pitches equal
it('over 500 random shape and rhythm pairs, every repaired melody obeys every rule above', …); // assert the rules on the output
it('a transcribed chorus is recognised in any key; eight equal notes are not a copy', () => {
  expect(copiedSong(notesOf('drLuke', 0, { transpose: 5 }))).toBeDefined();
  expect(copiedSong(Array.from({ length: 8 }, (_, i) => n(i * 0.5, 60, 0.5)))).toBeUndefined();
});
```
- [ ] **Step 2: Run** `vitest run test/catchy-repair.spec.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement the three files.**
- [ ] **Step 4: Run it again.** Expected: PASS. **Commit** `feat(melodies): lay shapes on words, repair jumps, refuse copies`.

### Task 5: Labelled progressions that sung sections keep

**Files:**
- Create: `packages/arrangement/src/vocals/catchy/params.ts`, `packages/arrangement/src/chords/progressions.ts`, `packages/arrangement/data/progressions.json`
- Modify: `packages/arrangement/src/chords/index.ts` (role picks, recipe loop), `packages/arrangement/src/context.ts` (`freshGenerateParams`), `packages/song-schema/src/genres.ts` (`EDM_CLUB`), `packages/arrangement/data/chords.json` (numerals `iv`, `bVI`, `bIII`)
- Test: `packages/arrangement/test/progressions.spec.ts`

**Interfaces:**
- Consumes: `songStrategy`.
- Produces:
```ts
// params.ts
export const CATCHY_PARAM = 'catchyMelodies';
export const isCatchy: (ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>) => boolean; // marked, and not casperakiTechno
// progressions.ts
export interface Progression { readonly id: string; readonly bars: readonly string[]; readonly sections: readonly SungType[]; readonly genres: readonly string[]; readonly strategies: readonly Strategy[]; readonly loop?: true }
export function loadProgressions(): readonly Progression[];
export const PROGRESSIONS_PARAM = 'progressions';
export type SongProgressions = { readonly loop: readonly string[] } | Readonly<Record<SungType, readonly string[]>>;
export function songProgressions(ctx: GeneratorContext): SongProgressions | undefined; // recorded, else drawn from fork 'chords/progressions'; undefined when not catchy or the recipe has its own loop
```
`bars`: numerals per bar, one, two or four separated by spaces ("vi", "IV V"), read in the major key; a minor song plays its relative major's, as `withChordLoop` does.

- [ ] **Step 1: Write the failing tests**
```ts
it('holds at least 300 different progressions', () => expect(new Set(loadProgressions().map((p) => p.bars.join('|'))).size).toBeGreaterThanOrEqual(300));
it('offers at least 12 for every genre, section type and strategy in use, and 20 Dance loops', …);
it('every numeral is in the vocabulary and every progression has 4 or 8 bars', …);
it('sung sections of a fresh song play the progression drawn for them', …);   // orchestrate(freshGenerateParams(brightPop)): chorus1 chords equal the recorded numerals in the key
it('a fresh Dance song plays one loop in every section', …);
it('Bubblegum, Candidate and Techno keep their own loops', …);
it('a song without the mark has the same chords as before', …);               // same params without CATCHY_PARAM, against the committed goldens
```
- [ ] **Step 2: Run** `vitest run test/progressions.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Write `progressions.json`.** Label the 74 different existing entries (rewrite any that were written in a minor source key into its relative major) and the five loops in `EDM_CLUB.chordLoopChoices`. Write the rest: common pop and folk cadences, Schlager turnarounds, minor and modal loops for the edgy strategy, two-chord vamps, 8-bar forms. Genre labels are the base genres plus `casperakiPop`.
- [ ] **Step 4: Implement.** `generateChords`: with `songProgressions`, the role picks (the bridge too) come from it, expanded to four numerals a bar, so intro, break and outro derive as today. `EDM_CLUB` gets `chordLoopFromBank: true`; a catchy song of such a recipe draws its loop from the bank instead of `chordLoopChoices`. `freshGenerateParams` sets the mark. `orchestrate` records the progressions as it records `thinPartners`. Until Task 6, `writeVocals` keeps sung sections' chords for marked songs as it does for `onChordLoop`.
- [ ] **Step 5: Run** the new spec plus `chords chord-bank orchestrate casperaki-pop-bubblegum casperaki-pop-candidate edm-club explicit-chords`. Expected: PASS. **Commit** `feat(chords): 300 progressions labelled by genre, kept by sung sections`.

### Task 6: Choosing a song's melodies

**Files:**
- Create: `packages/arrangement/src/vocals/catchy/choose.ts`
- Modify: `packages/arrangement/src/vocals/catchy/params.ts`, `packages/arrangement/src/vocals/index.ts`, `packages/arrangement/src/orchestrate/index.ts`, the Add section edit in `packages/arrangement/src/edits/`
- Test: `packages/arrangement/test/catchy-songs.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–5; `rhythmPool`, `recutRhythm`, `recutFit`, `loadPrecedentBank`, `expandMergedToSegment`.
- Produces:
```ts
export const CHOSEN_MELODIES_PARAM = 'chosenMelodies';
export interface ChosenMelody { readonly shape: string; readonly rhythm: string; readonly bars: number; readonly notes: readonly MelodyNote[] }
export type ChosenMelodies = Readonly<Record<string, ChosenMelody>>; // by part: a section type, or a section with words of its own ("verse2")
export function chosenMelodiesOf(params: Readonly<Record<string, unknown>> | undefined): ChosenMelodies;
export const patternBars: (sectionBars: number) => number; // <8: whole fours; 8–15: 8; 16 and more: 16
export function usesCatchy(ctx: GeneratorContext, type: string): boolean; // isCatchy and not a hummed chorus
export interface ChooseRequest {
  readonly ctx: GeneratorContext; readonly type: string; readonly bars: number; readonly chordAt: (beat: number) => string;
  readonly parts: readonly { readonly part: string; readonly lines?: readonly string[] }[];
  readonly chorus?: { readonly mean: number; readonly peak: number };
  readonly keep?: { readonly shape?: string; readonly rhythm?: Readonly<Record<string, RecutRhythm>> | Precedent }; // only the other half is drawn again
  readonly not?: ChosenMelodies; // a melody it must differ from
  readonly stream: string;       // rng fork name
}
export function chooseMelody(r: ChooseRequest): Readonly<Record<string, ChosenMelody & { readonly recut?: RecutRhythm }>>;
export function songMelodies(ctx: GeneratorContext, structure: SongStructure): ChosenMelodies; // recorded ones kept, missing types chosen, chorus first
```

Pools: rhythms from `rhythmPool`. Shapes from the hooks bank (the type's hooks, styled for the base genre or unstyled) and the curated banks named in `bank-index.json`, weighted by its `recipes.<type>.curatedBanks`. Dance keeps the owner's lessons: `simpleHooks` and `melodyBanks` limit its shapes. Each shape is tried at whole octaves and moved by up to 3 scale steps; the placement with the lowest cost stays. A sung break takes bridge pools. Candidates that `copiedSong` names are dropped. Draw evenly from the 6 cheapest; throw when none is left.

- [ ] **Step 1: Write the failing tests** (fresh songs through `orchestrate(freshGenerateParams(...))`)
```ts
it('the chorus sits 2 to 6 semitones above the verse, with the song’s top note, in at least 80% of 40 songs across genres', …);
it('no step over 9 semitones inside a line, over 40 songs', …);
it('a song regenerates the same from its recorded params', () => expect(orchestrate(paramsOf(song))).toEqual(song));
it('a song keeps its melody when the banks change', …);   // setPrecedentDataForTests with fewer hooks: the same vocal notes
it('40 Bright Pop songs have at least 30 different choruses', …);
it.each([4, 8, 12, 16])('a %i-bar verse has as many lyric lines as today', …);  // lyricsFirstParts with and without the mark
it('a bridge added later gets a melody and records it', …);
it('a hummed chorus keeps its notes and chords; the verse lies under it', …);
it('choruses with different given chords each hold chord notes', …);              // params.chords for chorus2
it('choosing melodies adds at most 2 seconds to a song', …);                     // the slowest of 10 songs, against the same song with recorded melodies
```
- [ ] **Step 2: Run** `vitest run test/catchy-songs.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `writeVocals`: for types where `usesCatchy`, lay the recorded or chosen notes over each section (tiled as `expandMergedToSegment` does), keep the section's chords, and refit held notes in a section whose chords differ from the first's (`fitHeldNotesToChords`). Other types run as today. `orchestrate` records `chosenMelodies`; every edit that regenerates with a new section type records it too.
- [ ] **Step 4: Run** the new spec plus `vocals vocals-fit vocals-hooks orchestrate add-section hum-user-chorus edm-club recipe-lessons all-genre-coverage`. Expected: PASS, goldens untouched. Tests of fresh songs that asserted the old melody draw move to unmarked params; list them in the commit.
- [ ] **Step 5: Commit** `feat(melodies): fresh songs choose the catchiest of many melodies`.

### Task 7: Lyrics, Change melody and New rhythm

**Files:**
- Create: `packages/arrangement/src/edits/catchy-edits.ts`
- Modify: `packages/arrangement/src/edits/vocal-edits.ts` (`applyLyricsFirst`, `newMelody`, `newRhythm`, `rewriteMelody`, `lyricsFirstParts`)
- Test: `packages/arrangement/test/catchy-edits.spec.ts`

**Interfaces:**
- Consumes: `chooseMelody`, `songMelodies`, `usesCatchy`.
- Produces: `catchyLyricsFirst(working: Song, lyrics: LyricsByType): Song`, `catchyNewMelody(working: Song, type: string): NewMelody`, `catchyNewRhythm(working: Song, type: string): Song`, `catchyRewriteMelody(working: Song, only?: readonly string[]): Song`. The existing functions hand over per type when `usesCatchy`. Their signatures, errors and callers in `apps/brain` stay as they are.

- [ ] **Step 1: Write the failing tests**
```ts
it('writing lyrics gives every syllable a note and keeps the song’s chords', …);
it('a line sung twice in the chorus has the same notes both times when its chords are the same', …);
it('after lyrics the chorus still sits above every verse', …);
it('Change melody changes pitches only: rhythm, words, chords and every other track stay', …);
it('New rhythm keeps the shape, words, chords and every other track', …);
it('words rules still hold: nothing under an eighth, no stress the recut forbids', …); // the assertions of vocals-recut.spec.ts over 20 songs
it('writing lyrics chooses all melodies in at most 2 seconds', …);
it('an older song behaves exactly as before', …); // Change melody on unmarked params: chords replaced, same result as the code at the branch point (snapshot)
```
- [ ] **Step 2: Run** `vitest run test/catchy-edits.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The recut rhythm is still stored in `lyricRhythms` (the web app and Sing read it), the notes in `chosenMelodies`. Chorus first when several types are written together; otherwise measured against the recorded chorus. All of a type's parts share one shape and one rhythm source.
- [ ] **Step 4: Run** the new spec plus `lyrics-first-edits lyrics-first-sweep written-lyrics sung-melody precedent-edits`; then build and run the brain's `lyricsFirst tasks tracks sing-task`. Expected: PASS, or only the failures recorded at the branch point.
- [ ] **Step 5: Commit** `feat(melodies): lyrics, Change melody and New rhythm use the new melodies`.

### Task 8: First listening

**Files:**
- Create: `scripts/listening-brain.sh`

- [ ] **Step 1: Write the script.** It sources `~/.config/casperaki/brain.env` without printing it, then starts the worktree's brain on port 16599 with its own data: every `BRAIN_*_PATH` and writable `BRAIN_*_DIR` under `~/casperaki-data/melody-listening/`, demo login on. It uses the running model services. It never opens the live databases.
- [ ] **Step 2: Make four songs** through its API, one each in Casperaki Pop, Bright Pop, Dance and Organic: generate, Write lyrics, Sing, export MP3. One take each.
- [ ] **Step 3: Save them** as `~/casperaki-data/songs-saved/catchier-melodies-1/<genre>.mp3` and give the owner one `scp` line for the folder (use `*`, never `{a,b}`). Write down each song's strategy, shape and rhythm for the feedback.
- [ ] **Step 4: Stop the listening brain and commit the script.** Go on with Task 9 while the owner listens. Feedback becomes changed weights or pools, as tendencies, never fixed rules.

### Task 9: New hooks with strategies

**Files:**
- Create: `packages/arrangement/data/vocals/hooks-catchy/*.hooks` (ten files), `packages/arrangement/data/vocals/catchy-hooks.json`, `packages/arrangement/data/vocals/hook-strategies.json`, `packages/arrangement/scripts/build-catchy-hooks.ts`
- Modify: `packages/arrangement/src/vocals/hook-text.ts` (optional `strategy:` line), `packages/arrangement/src/vocals/catchy/choose.ts` (pool)
- Test: `packages/arrangement/test/catchy-hooks.spec.ts`

**Interfaces:**
- Consumes: `parseHookText`, `copiedSong`, `melodyCost`.
- Produces: `loadCatchyHooks(): readonly Precedent[]`; `hookStrategy(id: string): Strategy`.

The new hooks are not in `bank-index.json`: its banks feed older songs' draws and the Melodies page. `hook-strategies.json` labels the 738 existing hooks by their cheapest strategy under `melodyCost`; the bank file itself is not rewritten.

Ten groups, 10 hooks for each of verse, pre-chorus, chorus and bridge (400): brightPop in bubblegum, between and edgy; edm, schlager in bubblegum; rock, urban in edgy; ballad, organicVibes, latin in between. Brief for whoever writes them: adult pop; one clear idea that develops; syncopation and uneven phrases; 9ths and 4ths on long notes; not always ending on the tonic; nothing like a nursery tune. Dance stays simple, at most 2.5 notes a bar.

- [ ] **Step 1: Write the failing tests**: 400 hooks, 10 per group and type; every one passes `parseHookText`; none has a `copiedSong`; no two share a melody or a name, the old bank's included; every existing hook has a strategy.
- [ ] **Step 2: Run** `vitest run test/catchy-hooks.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Write the hooks and the script; build the bank.** In `choose.ts`, half the hook shapes drawn come from the song's strategy.
- [ ] **Step 4: Run** the new spec plus `catchy-songs hook-text vocals-hooks`. Expected: PASS. **Commit** `feat(melodies): 400 new hooks in three strategies`.

### Task 10: Lyrics that suit the genre

**Files:**
- Create: `apps/brain/src/lyrics/genreHabits.ts`
- Modify: `apps/brain/src/lyrics/lyricsFirst.ts` (`LyricsFirstRequest.habits?: readonly string[]`, added to the brief), `apps/brain/src/tasks/tasks.ts` (passes it for marked songs only)
- Test: `apps/brain/test/lyricsFirst.spec.ts`

**Interfaces:**
- Produces: `lyricHabits(genre: string): readonly string[]`, the sentences for the language model.

This stands beside the recipes' `lyricBrief` because five genres have no recipe. Exact sentences by habit group:
- luke: "Lines are short and rhythmic, like something shouted at a party. Lines next to each other have the same number of syllables and the same stressed beats." / "One cheeky phrase comes back again and again in the chorus."
- martin: "Lines that answer each other have the same number of syllables and the same stressed beats, even if the grammar has to bend a little." / "The title lands at the start or the end of the chorus, and comes back in its last line."
- sheeran: "Lines are conversational and full of syllables, as if telling a friend a story, with small everyday details." / "The chorus is simpler than the verse: fewer words, one feeling."
- guetta: "Use few words and leave space after each line for the music." / "The verse is simple too: short lines, one picture each."
- schlager: "Everything rhymes cleanly and is easy to sing along to on first hearing." / "The chorus says one big, warm feeling and repeats its first line."
- latin: "Short, rhythmic phrases about dancing, heat and closeness, with words that repeat for their sound."
- rock: "Direct, defiant lines with strong verbs. The chorus is one statement, repeated."
- urban: "Lines talk more than they sing, with rhymes inside the line as well as at its end, and short phrases that repeat."

A group with measured lyrics adds: "Most lines have about N syllables." with N from `habits.json`, rounded.

- [ ] **Step 1: Write the failing tests**: a marked Bright Pop song's request holds martin's two sentences; an unmarked song's request is unchanged; `lyricHabits` throws for an unknown genre.
- [ ] **Step 2: Run** `pnpm -C apps/brain exec vitest run test/lyricsFirst.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement. Step 4: Run it again.** Expected: PASS. **Commit** `feat(lyrics): the lyric writer knows the genre's habits`.

### Task 11: Final listening and handover

**Files:**
- Create: `docs/77-catchier-melodies.md`
- Modify: `docs/README.md`

- [ ] **Step 1: Run the full arrangement suite and the brain suite.** Expected: no failure that was not there at the branch point.
- [ ] **Step 2: Make four new songs** as in Task 8, into `catchier-melodies-2`, and give the owner the `scp` line.
- [ ] **Step 3: Write `docs/77-catchier-melodies.md`**: how a melody is chosen, where the weights are, how to add progressions, hooks and habits. Update the Casperaki page in Agent Notes.
- [ ] **Step 4: Commit and push the branch.** Merging to `feat/full-flow` and deploying wait for the owner's yes.
