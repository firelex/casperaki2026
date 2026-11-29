import { describe, expect, it } from 'vitest';

import { exerciseLoop, exerciseRequest, findExercise, findVolume, musicPosition, schoolScoreNotes, staffOfHand } from '../src/schools/piano/playback';
import { VOLUME_1 } from '../src/schools/piano/volume1';

const ex = (n: number) => VOLUME_1.exercises.find((e) => e.number === n)!;

describe('playing a piano-school exercise', () => {
  it('asks for the notes one bar later: the first bar of the song is the count-in', () => {
    const e = ex(1);
    const body = exerciseRequest(e, 60);
    expect(body.bpm).toBe(60);
    expect(body.meter).toBe(4);
    expect(body.notes).toHaveLength(e.notes.length);
    expect(body.notes[0]).toEqual({ pitch: 60, start: 4, length: 1 });
    const three = ex(16);
    expect(three.meter).toBe(3);
    expect(exerciseRequest(three, three.bpm).notes[0]!.start).toBe(three.notes[0]!.start + 3);
  });

  it('passes each note’s dynamic, so p and f are heard', () => {
    const e = VOLUME_1.exercises.find((x) => x.notes.some((n) => n.dynamic === 'p') && x.notes.some((n) => n.dynamic === 'f'))!;
    const body = exerciseRequest(e, e.bpm);
    expect(body.notes.filter((n) => n.dynamic === 'p').length).toBe(e.notes.filter((n) => n.dynamic === 'p').length);
    expect(body.notes.filter((n) => n.dynamic === 'f').length).toBe(e.notes.filter((n) => n.dynamic === 'f').length);
    // no dynamic key on the notes without one
    expect(body.notes.filter((n) => 'dynamic' in n).length).toBe(e.notes.filter((n) => n.dynamic !== undefined).length);
  });

  it('loops the exercise’s own length after the count-in (bars × meter beats), not the 4/4 song around it', () => {
    // 4/4, 4 bars at 60 bpm: the count-in is 4 s, the exercise 16 s
    expect(exerciseLoop(ex(1), 60)).toEqual({ start: 4, end: 20 });
    // 3/4 at 90 bpm: a beat is 2/3 s; the count-in is 3 beats, the exercise bars × 3 beats
    const three = ex(16);
    const loop = exerciseLoop(three, 90);
    expect(loop.start).toBeCloseTo(2, 9);
    expect(loop.end).toBeCloseTo(2 + (three.bars * 3 * 2) / 3, 9);
  });

  it('the score notes carry the hand (for the staff), the finger, the syllable and the dynamic', () => {
    const e = VOLUME_1.exercises.find((x) => x.notes.some((n) => n.hand === 'left') && x.notes.some((n) => n.dynamic))!;
    const notes = schoolScoreNotes(e);
    const i = e.notes.findIndex((n) => n.dynamic !== undefined);
    expect(notes[i]).toMatchObject({ pitch: e.notes[i]!.pitch, hand: e.notes[i]!.hand, finger: e.notes[i]!.finger, dynamic: e.notes[i]!.dynamic });
    expect(notes[0]!.lyric).toBe(e.notes[0]!.syllable);
    expect(notes.map(staffOfHand)).toEqual(e.notes.map((n) => (n.hand === 'right' ? 'treble' : 'bass')));
  });

  it('finds a volume and an exercise by the address, and names what is not there', () => {
    expect(findVolume('1')).toMatchObject({ volume: { number: 1 } });
    expect(findVolume('9')).toEqual({ error: 'The piano school has no volume "9".' });
    expect(findVolume('one')).toEqual({ error: 'The piano school has no volume "one".' });
    expect(findExercise('1', '20')).toMatchObject({ exercise: { number: 20 } });
    expect(findExercise('1', '21')).toEqual({ error: 'Volume 1 of the piano school has no exercise "21".' });
    expect(findExercise('2', '1')).toEqual({ error: 'Volume 2 of the piano school has no exercise "1".' });
    expect(findExercise('x', '1')).toEqual({ error: 'The piano school has no volume "x".' });
  });

  it('the song beat as the music’s beat: still and counting during the count-in bar, then from 0', () => {
    expect(musicPosition(undefined, 4)).toEqual({ beat: undefined, countingIn: false, count: undefined });
    expect(musicPosition(0, 4)).toEqual({ beat: undefined, countingIn: true, count: 1 });
    expect(musicPosition(2.5, 3)).toEqual({ beat: undefined, countingIn: true, count: 3 });
    expect(musicPosition(3, 3)).toEqual({ beat: 0, countingIn: false, count: undefined });
    expect(musicPosition(5.5, 4)).toEqual({ beat: 1.5, countingIn: false, count: undefined });
  });
});
