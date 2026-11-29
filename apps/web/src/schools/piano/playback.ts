// What the piano school's pages need from an exercise: where it is (by the page's address), its notes for the score,
// the keys and the hands, and what to ask the brain to play. The song played starts with one silent bar, the count-in
// (the metronome clicks it on the player's own clock), so the music starts exactly one bar after Play.

import type { PianoExerciseNote } from '../../api/schools';
import type { ScoreNote } from '../../editor/sequencer/notation';
import type { Exercise, Hand, Volume } from './exercise';
import { PIANO_SCHOOL } from './volumes';

/** A note of an exercise as the score, the flat keyboard and the 3D hands take it: the hand decides its staff. */
export interface SchoolScoreNote extends ScoreNote {
  readonly hand: Hand;
  readonly finger: number;
}

/** The score's staff for a note: the right hand's on the treble staff, the left hand's on the bass staff. */
export function staffOfHand(n: SchoolScoreNote): 'treble' | 'bass' {
  if (n.hand === 'right') return 'treble';
  if (n.hand === 'left') return 'bass';
  throw new Error(`staffOfHand: the note at beat ${n.start} has no hand ("${String(n.hand)}")`);
}

export function schoolScoreNotes(ex: Exercise): SchoolScoreNote[] {
  return ex.notes.map((n) => ({
    pitch: n.pitch,
    start: n.start,
    length: n.length,
    hand: n.hand,
    finger: n.finger,
    ...(n.syllable !== undefined ? { lyric: n.syllable } : {}),
    ...(n.dynamic !== undefined ? { dynamic: n.dynamic } : {}),
  }));
}

/** The exercise's beats (whole bars of its meter). */
export const exerciseBeats = (ex: Exercise): number => ex.bars * ex.meter;

/** The count-in: one bar of the exercise's meter, in beats. */
export const countInBeats = (ex: Exercise): number => ex.meter;

/** What to ask the brain for: the notes one count-in bar later, at `bpm`, each with its dynamic (p and f are heard). */
export function exerciseRequest(ex: Exercise, bpm: number): { bpm: number; meter: 3 | 4; notes: PianoExerciseNote[] } {
  const shift = countInBeats(ex);
  return {
    bpm,
    meter: ex.meter,
    notes: ex.notes.map((n) => ({ pitch: n.pitch, start: n.start + shift, length: n.length, ...(n.dynamic !== undefined ? { dynamic: n.dynamic } : {}) })),
  };
}

/** The loop (song seconds at `bpm`): the exercise itself, from after the count-in to its last bar's end. The song around
 *  it is in whole 4/4 bars, so a 3/4 exercise may have silence after its end, which the loop leaves out. */
export function exerciseLoop(ex: Exercise, bpm: number): { start: number; end: number } {
  const spb = 60 / bpm;
  return { start: countInBeats(ex) * spb, end: (countInBeats(ex) + exerciseBeats(ex)) * spb };
}

/** The volume an address names ("1"), or an error naming what is not there. */
export function findVolume(volume: string): { volume: Volume } | { error: string } {
  const v = /^\d+$/u.test(volume) ? PIANO_SCHOOL.find((x) => x.number === Number(volume)) : undefined;
  return v ? { volume: v } : { error: `The piano school has no volume "${volume}".` };
}

/** The exercise an address names (volume "1", exercise "16"), or an error naming what is not there. */
export function findExercise(volume: string, exercise: string): { volume: Volume; exercise: Exercise } | { error: string } {
  const found = findVolume(volume);
  if ('error' in found) return found;
  const e = /^\d+$/u.test(exercise) ? found.volume.exercises.find((x) => x.number === Number(exercise)) : undefined;
  return e ? { volume: found.volume, exercise: e } : { error: `Volume ${found.volume.number} of the piano school has no exercise "${exercise}".` };
}

/** Where the music is at a beat of the song played (undefined: stopped): during the count-in bar (the first `meter`
 *  beats) still, with the count (1..meter); then the exercise's beat, from 0. */
export function musicPosition(songBeat: number | undefined, meter: 3 | 4): { beat: number | undefined; countingIn: boolean; count: number | undefined } {
  if (songBeat === undefined) return { beat: undefined, countingIn: false, count: undefined };
  if (songBeat < meter) return { beat: undefined, countingIn: true, count: Math.floor(songBeat) + 1 };
  return { beat: songBeat - meter, countingIn: false, count: undefined };
}
