// What the piano school's pages need from an exercise: its notes for the score, the keys and the hands, and what to ask
// the brain to play. There is no count-in (owner 2026-11-29: "no count-in"):
// the music starts at once.

import type { PianoExerciseNote } from '../../api/schools';
import type { ScoreNote } from '../../editor/sequencer/notation';
import type { Exercise, Hand } from './exercise';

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

/** What to ask the brain for: the notes as written, at `bpm`, each with its dynamic (p and f are heard). */
export function exerciseRequest(ex: Exercise, bpm: number): { bpm: number; meter: 3 | 4; notes: PianoExerciseNote[] } {
  return {
    bpm,
    meter: ex.meter,
    notes: ex.notes.map((n) => ({ pitch: n.pitch, start: n.start, length: n.length, ...(n.dynamic !== undefined ? { dynamic: n.dynamic } : {}) })),
  };
}
