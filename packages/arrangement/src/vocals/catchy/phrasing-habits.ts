// What the precedents do with chords, leaps and rhythm (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md).
// data/vocals/phrasing.json holds numbers only; scripts/melody-reference/build-phrasing.ts makes it from the Hooktheory
// songs (Dr. Luke's for Catchy hook, each style's own), the Schlager bank and the genres' rhythm banks.
//   - endings: how the lines end on their chords (a section's last line apart), per section type;
//   - held: how notes of a beat or more inside lines (not their endings) sit on their chords, per section type;
//   - steps and leaps: how the tune moves inside its phrases;
//   - rhythm: each precedent section's rhythm measures with its tempo, so a song learns only from precedents near its
//     own tempo (owner 2026-12-05: "apply that rule only if the song ... is in the same bpm range").

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';
import { z } from 'zod';

import { SUNG_TYPES } from './habits.js';
import { ENDING_DEGREES, NOTE_KINDS, RHYTHM_HABITS, type NoteKind, type RhythmHabit } from './measure.js';

export type PitchSource = 'catchyHook' | MelodyStyle;
export const PITCH_SOURCES: readonly PitchSource[] = ['catchyHook', ...MELODY_STYLES];

const share = z.number().min(0).max(1);
const kinds = z.object(Object.fromEntries(NOTE_KINDS.map((k) => [k, share])) as Record<NoteKind, typeof share>).strict();
const degrees = z.object(Object.fromEntries(ENDING_DEGREES.map((k) => [k, share])) as Record<(typeof ENDING_DEGREES)[number], typeof share>).strict();
const SharesSchema = z.object({ kind: kinds, degree: degrees }).strict();
export type KindShares = z.infer<typeof SharesSchema>;
/** `own`: from the section type's own notes; `all`: from all the source's sections, where the type has too few. */
const from = z.enum(['own', 'all']);
const count = z.number().int().positive();
const byType = <T extends z.ZodTypeAny>(t: T) => z.object(Object.fromEntries(SUNG_TYPES.map((s) => [s, t])) as Record<(typeof SUNG_TYPES)[number], T>).strict();
const PitchSchema = z
  .object({
    endings: byType(z.object({ last: SharesSchema, other: SharesSchema, from, n: count }).strict()),
    held: byType(z.object({ kind: kinds, from, n: count }).strict()),
    /** Shares of steps inside phrases by size in semitones, 0 to 13 (13: 13 or more). */
    steps: z.array(share).length(14),
    /** Of the leaps (steps over a fourth): landing off the beat, turning back by step, jumping straight back. */
    leaps: z.object({ offBeat: share, turnBack: share, jumpBack: share, n: count }).strict(),
  })
  .strict();
export type PitchHabits = z.infer<typeof PitchSchema>;
const RhythmRow = z
  .object({ song: z.number().int().nonnegative(), bpm: z.number().positive(), measures: z.object(Object.fromEntries(RHYTHM_HABITS.map((m) => [m, z.number().min(0)])) as Record<RhythmHabit, z.ZodNumber>).strict() })
  .strict();
const PhrasingSchema = z
  .object({
    pitch: z.object(Object.fromEntries(PITCH_SOURCES.map((s) => [s, PitchSchema])) as Record<PitchSource, typeof PitchSchema>).strict(),
    /** By rhythm source: a style, or a genre's rhythm bank (bank-index.json). */
    rhythm: z.record(z.string(), z.array(RhythmRow).min(1)),
  })
  .strict();
export type Phrasing = z.infer<typeof PhrasingSchema>;

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals', 'phrasing.json');
let cached: Phrasing | undefined;

export function loadPhrasing(): Phrasing {
  if (!cached) {
    const parsed = PhrasingSchema.safeParse(JSON.parse(readFileSync(FILE, 'utf8')));
    if (!parsed.success) throw new Error(`${FILE} is not the measured phrasing habits: ${parsed.error.message}`);
    cached = parsed.data;
  }
  return cached;
}

/** Precedents within this many bpm of a song (at their tempo, half or double) set its rhythm habits. */
export const TEMPO_NEAR = 15;
/** With fewer songs near a song's tempo, its density (notes per bar, sixteenths) is not compared. */
export const MIN_NEAR_SONGS = 5;
const DENSITY: readonly RhythmHabit[] = ['notesPerBar', 'sixteenths'];

export interface RhythmHabits {
  /** Mean and spread per habit; density habits are left out when too few songs are near the tempo. */
  readonly measures: Partial<Record<RhythmHabit, { readonly mean: number; readonly sd: number }>>;
  readonly songs: number;
}

/** The rhythm habits of a source's precedents near `bpm`; every habit but density from all of them when none is near. */
export function rhythmHabits(source: string, bpm: number): RhythmHabits {
  const rows = loadPhrasing().rhythm[source];
  if (!rows) throw new Error(`phrasing: no rhythm precedents for "${source}"`);
  const near = rows.filter((r) => [r.bpm, r.bpm / 2, r.bpm * 2].some((t) => Math.abs(t - bpm) <= TEMPO_NEAR));
  const songs = new Set(near.map((r) => r.song)).size;
  const dense = songs >= MIN_NEAR_SONGS;
  const used = dense ? near : rows;
  const measures: RhythmHabits['measures'] = {};
  for (const m of RHYTHM_HABITS) {
    if (DENSITY.includes(m) && !dense) continue;
    const xs = used.map((r) => r.measures[m]);
    const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length);
    measures[m] = { mean, sd: Math.max(sd, 0.02) };
  }
  return { measures, songs };
}
