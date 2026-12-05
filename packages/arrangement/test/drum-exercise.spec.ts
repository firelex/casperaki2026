import { describe, expect, it } from 'vitest';

import { drumExerciseSong } from '../src/index.js';
import { drumKit, songDrumSounds } from '../src/drums/kit.js';

describe('drumExerciseSong', () => {
  it('plays every hit at its beat, on a Drums track alone, as long as the exercise', () => {
    const song = drumExerciseSong({ bpm: 80, bars: 2, hits: [{ pitch: 42, start: 0 }, { pitch: 36, start: 0 }, { pitch: 38, start: 5.5 }] });
    expect(song.instrumentDefinitions.map((d) => d.name)).toEqual(['Drums']);
    const bars = song.arrangement['exercise']!.overrides['Drums']!.bars!;
    expect(bars.map((b) => b.notes)).toEqual([{ '0.0': [{ type: 'note', note: 42 }, { type: 'note', note: 36 }] }, { '1.5': [{ type: 'note', note: 38 }] }]);
    expect(song.songStructure[0]!.bars).toHaveLength(2);
  });

  it('plays recordings of real drums, and three different toms', () => {
    const kit = drumKit('rock', songDrumSounds(drumExerciseSong({ bpm: 80, bars: 1, hits: [{ pitch: 36, start: 0 }] })));
    const sound = (role: string) => kit.find((s) => s.role === role)!.entry!;
    for (const role of ['bassDrum1', 'snareDrum1', 'hiHatClosed1', 'hiHatOpen', 'tom1', 'tom2', 'tom3']) expect(sound(role).lowLevel, role).toMatch(/Acoustic$/u);
    expect(new Set(['tom1', 'tom2', 'tom3'].map((role) => sound(role).id)).size).toBe(3);
  });

  it('refuses what cannot be played, naming it', () => {
    expect(() => drumExerciseSong({ bpm: 80, bars: 1, hits: [] })).toThrow(/hits is empty/u);
    expect(() => drumExerciseSong({ bpm: 80, bars: 1, hits: [{ pitch: 36, start: 4 }] })).toThrow(/hits\[0\]\.start/u);
    expect(() => drumExerciseSong({ bpm: 0, bars: 1, hits: [{ pitch: 36, start: 0 }] })).toThrow(/bpm/u);
  });
});
