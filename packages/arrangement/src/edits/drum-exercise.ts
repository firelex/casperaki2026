// The drum school: an exercise's hits as a song of its own, one Drums track on an acoustic kit.

import { beatsPerBar, FOUR_FOUR, parseSong, pulsesPerBar, type Song } from '@casperaki/song-schema';

import { DRUM_SOUNDS_DETAIL, drumKit, type DrumRole } from '../drums/kit.js';
import { instrumentDefinitionFromCatalog } from '../orchestrate/index.js';
import { emptySong } from './empty-song.js';
import { TrackEditError } from './track-edits.js';

/** The school's kit is the rock style's: its kick, snare, hi-hats and cymbals are all recordings of real drums. */
const KIT_GENRE = 'rock';
/** Its own sounds where the style's do not suit a lesson: three toms of one real kit, clearly apart in pitch (a style's kit
 *  plays one drum for all three), a ride that can be heard over the beat, and a crash no louder than the snare. */
export const SCHOOL_DRUM_SOUNDS: Readonly<Partial<Record<DrumRole, string>>> = {
  tom1: '0099c624b4a1c654',
  tom2: 'db143ad81a2ab439',
  tom3: '675e5c63d012b815',
  ride: '5408a0867ec08ab5',
  crash1: '811403da40818c6a',
};
/** The drum notes a school exercise may play: kick, snare, closed and open hi-hat, crash, ride, high, middle and low tom. */
const SCHOOL_DRUM_NOTES: ReadonlySet<number> = new Set([36, 38, 42, 46, 49, 51, 50, 47, 43]);

/** Drum-school exercises are in common time (FOUR_FOUR); the song is too. */
const METRE = FOUR_FOUR;
export const MAX_DRUM_EXERCISE_BARS = 64;

export interface DrumExerciseHit {
  /** The engine's drum note. */
  readonly pitch: number;
  /** Beats from the exercise's start. */
  readonly start: number;
}

/**
 * A drum-school exercise (in common time, METRE) as a song of its own: one Drums track. How loud a hit is follows its place in the bar, as
 * in every song (the first beat the loudest). Throws, naming the field, for anything that cannot be played.
 */
export function drumExerciseSong(o: { bpm: number; bars: number; hits: readonly DrumExerciseHit[] }): Song {
  if (!Number.isFinite(o.bpm) || o.bpm <= 0) throw new TrackEditError(400, 'invalid_bpm', `bpm must be a positive number, got ${o.bpm}.`);
  if (!Number.isInteger(o.bars) || o.bars < 1 || o.bars > MAX_DRUM_EXERCISE_BARS)
    throw new TrackEditError(400, 'invalid_bars', `bars must be a whole number from 1 to ${MAX_DRUM_EXERCISE_BARS}, got ${o.bars}.`);
  if (o.hits.length === 0) throw new TrackEditError(400, 'no_hits', 'hits is empty: there is nothing to play.');
  const per = beatsPerBar(METRE);
  const bars = Array.from({ length: o.bars }, () => ({ notes: {} as Record<string, { type: 'note'; note: number }[]> }));
  o.hits.forEach((h, i) => {
    if (!SCHOOL_DRUM_NOTES.has(h.pitch)) throw new TrackEditError(400, 'invalid_pitch', `hits[${i}].pitch ${h.pitch} is not a drum of the school's kit.`);
    const bar = bars[Math.floor(h.start / per)];
    if (!bar) throw new TrackEditError(400, 'invalid_start', `hits[${i}].start is beat ${h.start}, outside the exercise's ${o.bars} bars.`);
    const beat = h.start % per;
    (bar.notes[Number.isInteger(beat) ? beat.toFixed(1) : String(beat)] ??= []).push({ type: 'note', note: h.pitch });
  });
  const kick = drumKit(KIT_GENRE).find((s) => s.role === 'bassDrum1')?.entry;
  if (!kick) throw new Error(`drumExerciseSong: the ${KIT_GENRE} kit has no kick drum`);
  const base = emptySong({ genre: KIT_GENRE, key: 'C', bpm: o.bpm, seed: 'drum-school', timeSignature: METRE });
  return parseSong({
    ...base,
    songStructure: [{ name: 'exercise', type: 'part', bars: bars.map(() => ({ chords: Array.from({ length: pulsesPerBar(METRE) }, () => 'C') })) }],
    arrangement: { exercise: { instruments: { Drums: true }, overrides: { Drums: { bars } }, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} } },
    instrumentDefinitions: [{ ...instrumentDefinitionFromCatalog('Drums', kick), details: { [DRUM_SOUNDS_DETAIL]: SCHOOL_DRUM_SOUNDS } }],
  });
}
