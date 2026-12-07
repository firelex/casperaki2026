import { describe, expect, it } from 'vitest';

import { MIDDLE_C_POSITION, type Exercise } from '../src/schools/piano/exercise';
import { exerciseRequest, schoolScoreNotes, staffOfHand } from '../src/schools/piano/playback';
import { PIANO_SCHOOL } from '../src/schools/piano/volumes';
import { exerciseLoop, findExercise, findVolume } from '../src/schools/school';

const PIANO = { title: 'Piano school', volumes: PIANO_SCHOOL, itemName: 'exercise' as const };

/** A made-up exercise (the volume's data is written elsewhere): one right-hand C a beat, `bars` bars of `meter`. */
const synthetic = (meter: 3 | 4, bars: number): Exercise => ({
  number: 99,
  title: 'T',
  teaches: 't',
  meter,
  bpm: 72,
  bars,
  newThing: 'x',
  allowed: { right: [60], left: [], lengths: [1], rests: false, meters: [meter], dynamics: false, leaps: false, blackKeys: false },
  kind: 'piece',
  position: MIDDLE_C_POSITION,
 
  parentNote: 'p',
  childLine: 'c',
  notes: Array.from({ length: bars * meter }, (_, i) => ({ hand: 'right' as const, pitch: 60, start: i, length: 1, finger: 1 as const })),
});

describe('playing a piano-school exercise', () => {
  it('asks for the notes as written: no count-in, the music starts at once (owner: "no count-in")', () => {
    const e = synthetic(4, 4);
    const body = exerciseRequest(e, 60);
    expect(body).toEqual({ bpm: 60, meter: 4, notes: e.notes.map((n) => ({ pitch: n.pitch, start: n.start, length: 0.75 })) });
    expect(exerciseRequest(synthetic(3, 2), 90).notes[0]!.start).toBe(0);
  });

  it('plays each note a little shorter than written, so it does not ring into the next (owner: less sustain)', () => {
    const base = synthetic(4, 2);
    const e: Exercise = { ...base, notes: [{ ...base.notes[0]!, length: 0.5 }, { ...base.notes[1]!, start: 0.5, length: 2 }, { ...base.notes[2]!, start: 4, length: 4 }] };
    expect(exerciseRequest(e, 60).notes.map((n) => n.length)).toEqual([0.375, 1.75, 3.75]);
  });

  it('passes each note’s dynamic, so p and f are heard', () => {
    const base = synthetic(4, 2);
    const e: Exercise = { ...base, notes: base.notes.map((n, i) => (i === 0 ? { ...n, dynamic: 'p' as const } : i === 4 ? { ...n, dynamic: 'f' as const } : n)) };
    const body = exerciseRequest(e, e.bpm);
    expect(body.notes.filter((n) => n.dynamic === 'p').length).toBe(e.notes.filter((n) => n.dynamic === 'p').length);
    expect(body.notes.filter((n) => n.dynamic === 'f').length).toBe(e.notes.filter((n) => n.dynamic === 'f').length);
    // no dynamic key on the notes without one
    expect(body.notes.filter((n) => 'dynamic' in n).length).toBe(e.notes.filter((n) => n.dynamic !== undefined).length);
  });

  it('loops the exercise’s own length from its start (bars × meter beats), not the 4/4 song around it', () => {
    // 4/4, 4 bars at 60 bpm: 16 s
    expect(exerciseLoop(synthetic(4, 4), 60)).toEqual({ start: 0, end: 16 });
    // 3/4, 3 bars at 90 bpm: 9 beats of 2/3 s
    const loop = exerciseLoop(synthetic(3, 3), 90);
    expect(loop.start).toBe(0);
    expect(loop.end).toBeCloseTo(6, 9);
  });

  it('the score notes carry the hand (for the staff), the finger, the syllable and the dynamic', () => {
    const base = synthetic(4, 1);
    const e: Exercise = {
      ...base,
      notes: [
        { ...base.notes[0]!, syllable: 'Hel-' },
        { ...base.notes[1]!, syllable: 'lo', dynamic: 'f' },
        { hand: 'left', pitch: 59, start: 2, length: 2, finger: 2, syllable: 'there' },
      ],
    };
    const notes = schoolScoreNotes(e);
    const i = e.notes.findIndex((n) => n.dynamic !== undefined);
    expect(notes[i]).toMatchObject({ pitch: e.notes[i]!.pitch, hand: e.notes[i]!.hand, finger: e.notes[i]!.finger, dynamic: e.notes[i]!.dynamic });
    expect(notes[0]!.lyric).toBe(e.notes[0]!.syllable);
    expect(notes.map(staffOfHand)).toEqual(e.notes.map((n) => (n.hand === 'right' ? 'treble' : 'bass')));
  });

  it('finds a volume and an exercise by the address, and names what is not there', () => {
    expect(findVolume(PIANO, '1')).toMatchObject({ volume: { number: 1 } });
    expect(findVolume(PIANO, '9')).toEqual({ error: 'The piano school has no volume "9".' });
    expect(findVolume(PIANO, 'one')).toEqual({ error: 'The piano school has no volume "one".' });
    expect(findExercise(PIANO, '1', '25')).toMatchObject({ exercise: { number: 25 } });
    expect(findExercise(PIANO, '1', '26')).toEqual({ error: 'Volume 1 of the piano school has no exercise "26".' });
    expect(findExercise(PIANO, '2', '1')).toEqual({ error: 'Volume 2 of the piano school has no exercise "1".' });
    expect(findExercise(PIANO, 'x', '1')).toEqual({ error: 'The piano school has no volume "x".' });
  });
});
