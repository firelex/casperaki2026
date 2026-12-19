// Melodies in three-four and six-eight (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md, "Melody"): every
// sung section of a three-four or six-eight song is chosen by the catchy chooser (choose.ts) on its metre's melody profile
// (metre-profile.ts METRE_MELODY_PROFILE), whatever marks the song carries. The paths that only have common-time banks
// give way to the metre's profile, each named where it is taken:
//   - the precedent dispatcher (precedents.ts selectMergedPrecedent, songs made before catchy melodies): not drawn; the
//     metre's profile chooses every section (vocals/index.ts usesCatchy);
//   - the hooks, melody styles' hooks and curated shape banks (choose.ts chorusHooks, mainHooks, shapesFor): the metre
//     bank's own sections are the shapes, rhythms and choruses (metreSections, metreRhythms);
//   - the genres' measured habits (habits.json) and rhythm habits (phrasing.json rhythm rows): measured here on the metre
//     bank's sections, on the metre's grid (metreHabits, metreRhythmHabits);
//   - the Schlager feel banks (the profile's own rules already stand in for them in common time).
// The pitch habits of phrasing.json (how often a held note sits off its chord, how leaps land) are shares of notes and
// leaps, not of bars, and are read as they are.

import { beatsPerBar, FOUR_FOUR, lineBeats, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../../context.js';
import { TYPE_TO_SEGMENT, type Precedent } from '../precedents.js';
import { habit, SUNG_TYPES, type Habit, type SungType } from './habits.js';
import { COMMON_TIME_GRID, measureMelodyOn, measureRhythmOn, metreGrid, PITCH_MEASURES, precedentNotesOn, RHYTHM_MEASURES, type MelodyGrid, type Measure } from './measure.js';
import { isMetreProfile, measuredType, profileOf, type AnyMelodyProfile, type MetreMelodyProfile } from './melody-profile.js';
import { loadMetreProfile, metreProfileBank } from './metre-profile.js';
import { bankSections } from './profile-rules.js';
import type { RhythmHabits } from './phrasing-habits.js';

/** With fewer sections of a type than this, its shapes and habits are taken from all the bank's sung sections (as
 *  habits.ts builds the genres' habits from a group's other sections when a type has too few). */
const MIN_SAMPLES = 3;

/** Whether the song is in three-four or six-eight. */
export const isMetreSong = (ctx: Pick<GeneratorContext, 'timeSignature'>): boolean => ctx.timeSignature !== FOUR_FOUR;

/** The grid of a metre profile: its line (`line.bars`) on the metre's bars. The lyric lines (song-schema lyricLines) are
 *  cut at lineBeats(ts): a profile whose line is another length is an error, not a second line length. */
export function metreProfileGrid(profile: MetreMelodyProfile): MelodyGrid {
  const ts = profile.timeSignature;
  const grid = metreGrid(ts, profile.line.bars);
  if (grid.lineBeats !== lineBeats(ts)) throw new Error(`metre melody: the profile ${profile.genre} measures lines of ${profile.line.bars} bars (${grid.lineBeats} beats), but ${ts} lyric lines are ${lineBeats(ts)} beats`);
  return grid;
}

/** The profile a song's melodies follow: its metre's (METRE_MELODY_PROFILE, every three-four and six-eight song, marked or
 *  not), or in common time its genre's when the song is marked (melody-profile.ts profileOf). */
export function songProfile(ctx: Pick<GeneratorContext, 'params' | 'recipeGenre' | 'timeSignature'>): AnyMelodyProfile | undefined {
  return isMetreSong(ctx) ? loadMetreProfile(ctx.params.genre, ctx.timeSignature) : profileOf(ctx);
}

/** The grid the song's melodies are made on: common time's, or its metre profile's. */
export function songGrid(ctx: Pick<GeneratorContext, 'params' | 'recipeGenre' | 'timeSignature'>): MelodyGrid {
  if (!isMetreSong(ctx)) return COMMON_TIME_GRID;
  return metreProfileGrid(loadMetreProfile(ctx.params.genre, ctx.timeSignature));
}

/** A metre profile's bank, merged as its measures were. */
const bankOf = (profile: MetreMelodyProfile): readonly Precedent[] => metreProfileBank(profile.banks);

/** The sections a profile's melodies are built on for a type: a common-time profile's bank sections of it
 *  (profile-rules.ts bankSections), a metre profile's bank sections of the type it is measured on (METRE_TYPE_MEASURES),
 *  rhythm-only entries left out (their pitches are not a tune to sing). */
export function profileSections(profile: AnyMelodyProfile, type: SungType): readonly Precedent[] {
  if (!isMetreProfile(profile)) return bankSections(profile, type);
  const own = measuredType(profile, type);
  return bankOf(profile).filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === own && p.properties['rhythmOnly'] !== true);
}

/** A section type's sections of the metre bank; an error naming the profile and the type when it has none. */
export function metreSections(profile: MetreMelodyProfile, type: SungType): readonly Precedent[] {
  const own = profileSections(profile, type);
  if (own.length === 0) throw new Error(`metre melody: the ${profile.genre} songs (${profile.banks.join(', ')}) sing no ${measuredType(profile, type)}, so a ${profile.timeSignature} ${type} has no melody to follow`);
  return own;
}

/** The shapes a metre section type is built on: its sections of the metre bank; where the bank has fewer than
 *  MIN_SAMPLES of them (a bridge in one song, a nursery chorus in two), every sung section's (as metreHabits measures). */
export function metreShapes(profile: MetreMelodyProfile, type: SungType): readonly Precedent[] {
  const own = profileSections(profile, type);
  if (own.length >= MIN_SAMPLES) return own;
  const all = metreRhythms(profile, type).filter((p) => p.properties['rhythmOnly'] !== true);
  if (all.length === 0) throw new Error(`metre melody: the ${profile.genre} songs (${profile.banks.join(', ')}) sing no section to take a ${type} melody from`);
  return all;
}

/** The rhythms a metre section may be sung to: every sung section of the metre bank, its rhythm-only entries too (the
 *  banks are small: a type's own sections are a handful), the type's own first. */
export function metreRhythms(profile: MetreMelodyProfile, type: SungType): readonly Precedent[] {
  const own = measuredType(profile, type);
  const sung = bankOf(profile).filter((p) => (SUNG_TYPES as readonly string[]).includes(TYPE_TO_SEGMENT[p.properties.type ?? ''] ?? ''));
  const ofType = sung.filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === own);
  if (sung.length === 0) throw new Error(`metre melody: the ${profile.genre} songs (${profile.banks.join(', ')}) sing no section to take a rhythm from`);
  return [...ofType, ...sung.filter((p) => !ofType.includes(p))];
}


const habitsCache = new Map<string, Readonly<Record<Measure, Habit>>>();

/** The melodic habits of a metre section type: every measure (measure.ts) of the bank's sections of the type, on the
 *  metre's grid; of all its sung sections where the type has fewer than MIN_SAMPLES. */
export function metreHabits(profile: MetreMelodyProfile, type: SungType): Readonly<Record<Measure, Habit>> {
  const key = `${profile.genre}|${type}`;
  const cached = habitsCache.get(key);
  if (cached) return cached;
  const grid = metreProfileGrid(profile);
  const own = profileSections(profile, type);
  const from = metreShapes(profile, type);
  const samples = from.map((p) => {
    const { notes, bars } = precedentNotesOn(grid, p);
    return { song: String(p.properties.source?.title ?? p.properties.name ?? p.id), measures: measureMelodyOn(grid, notes, bars) };
  });
  if (samples.length === 0) throw new Error(`metre melody: no ${profile.genre} section to measure the ${type}'s habits on`);
  const out = Object.fromEntries([...PITCH_MEASURES, ...RHYTHM_MEASURES].map((m) => [m, habit(samples, m)])) as Record<Measure, Habit>;
  habitsCache.set(key, out);
  return out;
}

/** The rhythm habits the recut reads in a metre song (which lines may run eighths): the share of the bank's sung lines
 *  that run four eighths or more, on the metre's grid. */
export function metreRhythmHabits(profile: MetreMelodyProfile, type: SungType): RhythmHabits {
  const grid = metreProfileGrid(profile);
  const runs = metreRhythms(profile, type).map((p) => {
    const { notes, bars } = precedentNotesOn(grid, p);
    return measureRhythmOn(grid, notes, bars).eighthRuns;
  });
  const mean = runs.reduce((a, x) => a + x, 0) / runs.length;
  const sd = Math.sqrt(runs.reduce((a, x) => a + (x - mean) ** 2, 0) / runs.length);
  return { measures: { eighthRuns: { mean, sd } }, songs: runs.length };
}

/** Notes a second the tempo fit allows (bank-index tempoFit), read in the metre's bars: notes per bar times bars a second. */
export const notesPerSecond = (ts: TimeSignature, notesPerBar: number, bpm: number): number => (notesPerBar * bpm) / (beatsPerBar(ts) * 60);
