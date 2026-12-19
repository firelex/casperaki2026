import { beatsPerBar, parseSong, timeSignatureOf } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { LEARN_PIANO_ID, pianoExerciseSong } from '../src/index.js';

type Ev = { type: string; note: number; duration: number; velocity?: number };
const played = (song: ReturnType<typeof pianoExerciseSong>['song']) =>
  song.arrangement['exercise']!.overrides['Keys']!.bars!.flatMap((b, bar) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) => (evs as Ev[]).map((e) => ({ ...e, at: bar * beatsPerBar(timeSignatureOf(song)) + Number(beat) }))),
  );

const notes = [
  { pitch: 60, start: 0, length: 1, dynamic: 'p' as const },
  { pitch: 48, start: 1, length: 2 },
  { pitch: 64, start: 3, length: 1, dynamic: 'f' as const },
  { pitch: 67, start: 4, length: 2 },
];

describe('pianoExerciseSong', () => {
  it('is a valid song with one track, the concert grand', () => {
    const { song, pianoName } = pianoExerciseSong({ bpm: 80, meter: 4, notes });
    expect(() => parseSong(song)).not.toThrow();
    expect(song.instrumentDefinitions).toHaveLength(1);
    expect(song.instrumentDefinitions[0]!.id).toBe(LEARN_PIANO_ID);
    expect(song.genre).toBe('ballad');
    expect(song.bpm).toBe(80);
    expect(pianoName.length).toBeGreaterThan(0);
  });

  it('keeps every note: pitch, start and length', () => {
    const { song } = pianoExerciseSong({ bpm: 80, meter: 4, notes });
    expect(played(song).map((e) => [e.note, e.at, e.duration])).toEqual([[60, 0, 1], [48, 1, 2], [64, 3, 1], [67, 4, 2]]);
  });

  it('plays p at 50, f at 100 and no dynamic at 75; a dynamic applies from its note onward', () => {
    const solo = pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 60, start: 0, length: 1, dynamic: 'p' }] });
    expect(played(solo.song)[0]!.velocity).toBe(50);
    const plain = pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 60, start: 0, length: 1 }] });
    expect(played(plain.song)[0]!.velocity).toBe(75);
    const { song } = pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 60, start: 0, length: 1 }, ...notes] });
    expect(played(song).sort((a, b) => a.at - b.at).map((e) => e.velocity)).toEqual([50, 50, 50, 100, 100]);
  });

  it('is as long as the exercise in whole bars of its meter; a 3/4 exercise keeps its beats', () => {
    const three = pianoExerciseSong({ bpm: 90, meter: 3, notes: [{ pitch: 60, start: 0, length: 3 }, { pitch: 62, start: 3, length: 3 }] });
    expect(three.song.songStructure[0]!.bars).toHaveLength(2);
    expect(played(three.song).map((e) => e.at)).toEqual([0, 3]);
  });

  it('gives notes that start together one volume, whichever hand lists the dynamic', () => {
    const { song } = pianoExerciseSong({
      bpm: 80,
      meter: 4,
      notes: [{ pitch: 48, start: 0, length: 1 }, { pitch: 60, start: 0, length: 1, dynamic: 'f' }, { pitch: 62, start: 1, length: 1 }],
    });
    expect(played(song).sort((a, b) => a.at - b.at).map((e) => e.velocity)).toEqual([100, 100, 100]);
  });

  it('refuses an exercise longer than 64 bars, naming the field', () => {
    expect(() => pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 60, start: 255, length: 2 }] })).toThrow(/notes\[0\] ends at beat 257/);
    expect(() => pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 60, start: 254, length: 2 }] })).not.toThrow();
  });

  it('refuses a pitch outside the piano, naming it', () => {
    expect(() => pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 20, start: 0, length: 1 }] })).toThrow(/notes\[0\]\.pitch 20/);
    expect(() => pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 109, start: 0, length: 1 }] })).toThrow(/pitch 109/);
  });

  it('refuses no notes, a bad bpm, a bad meter, a bad length', () => {
    expect(() => pianoExerciseSong({ bpm: 80, meter: 4, notes: [] })).toThrow(/notes/);
    expect(() => pianoExerciseSong({ bpm: 0, meter: 4, notes })).toThrow(/bpm/);
    expect(() => pianoExerciseSong({ bpm: 80, meter: 5 as 4, notes })).toThrow(/meter/);
    expect(() => pianoExerciseSong({ bpm: 80, meter: 4, notes: [{ pitch: 60, start: 0, length: 0 }] })).toThrow(/length/);
  });
});
