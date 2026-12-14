// Small songs for the route tests: three sections (verse1 2 bars, bridge1 2 bars, bridge2 4 bars, all on C), Drums,
// Synths and the Vocal track, generator params as New song leaves them.

import type { Song } from '@casperaki/song-schema/schemas';

type Notes = Record<string, { note: number; duration?: number; type: 'note' }[]>;
export const bar = (notes: Notes) => ({ notes });
export const synthNote = (note: number, duration = 1) => ({ note, duration, type: 'note' as const });
export const hit = (note: number) => ({ note, type: 'note' as const });

const SECTIONS: [string, number][] = [
  ['verse1', 2],
  ['bridge1', 2],
  ['bridge2', 4],
];

/** The kick on beats 1 and 3, the clap on 2 and 4, every bar. */
const drumBar = () => bar({ '0': [hit(36)], '1': [hit(39)], '2': [hit(36)], '3': [hit(39)] });

export function fixtureSong(): Song {
  const arrangement: Record<string, unknown> = {};
  for (const [name, bars] of SECTIONS) {
    arrangement[name] = {
      instruments: { Drums: true, Synths: name !== 'verse1', Vocal: true },
      overrides: {
        Drums: { bars: Array.from({ length: bars }, drumBar) },
        ...(name === 'verse1' ? {} : { Synths: { bars: Array.from({ length: bars }, (_, i) => bar({ '0': [synthNote(60 + i)], '2': [synthNote(64)] })) } }),
      },
      fills: {},
      mutes: {},
      signalProcessors: {},
      transitions: name === 'verse1' ? { percussionBreaksFills: { type: 'percussionBreaksFills', placement: 'midSegment', soundId: 'p1' } } : name === 'bridge2' ? { edmSnareDrumRoll: { type: 'edmSnareDrumRoll', placement: 'endOfSegment', atBar: 3, lengthInBars: 2, pattern: { snareDrum1: 'x0'.repeat(32) }, rise: { fromVelocity: 0.7, semitones: 7, toVelocity: 1 }, soundId: 'sA', soundId2: 'sB' }, fxUplifter: { type: 'fxUplifter', placement: 'endOfSegment', atBar: 3, soundId: 'u1' } } : {},
    };
  }
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: 128,
    genre: 'edm',
    songStructure: SECTIONS.map(([name, bars]) => ({ name, bars: Array.from({ length: bars }, () => ({ chords: ['C', 'C', 'C', 'C'] })) })),
    arrangement,
    instrumentDefinitions: [
      { id: 'd1', name: 'Drums', instrumentGroup: 'drums', lowLevelType: 'drums', type: 'drums' },
      { id: 's1', name: 'Synths', instrumentGroup: 'leadSynths', lowLevelType: 'leadSynthsAnalog', type: 'leadSynthsAnalog', shortName: 'omnisphere - Blood Force Lead' },
      { id: 'v1', name: 'Vocal', instrumentGroup: 'Vocal', lowLevelType: 'vocals', type: 'vocals' },
    ],
    aiArtifacts: [],
    generator: { seed: 'seed-x', params: { genre: 'edm', key: 'C', bpm: 128, params: { vocalMelody: false } } },
  } as unknown as Song;
}

export const clone = <T>(x: T): T => structuredClone(x);
