import { describe, expect, it } from 'vitest';

import { diffSongs, effectiveMix, type RackChain } from './diff.js';
import { bar, clone, fixtureSong, synthNote } from './fixtures.js';

const STANDARD: RackChain[] = [{ bus: 'kicks', plugins: [{ factory: 'eq', params: [0.4, 1] }, { factory: 'comp', params: [0.5] }, { factory: 'tape', params: [0.5] }, { factory: 'sub', params: [0.62] }] }];
const userAudio = (id: string, name: string) => ({ id, kind: 'user-audio', attachedTo: { scope: 'song', instrument: name, group: 'synths', startSec: 0 }, output: { uri: `vocal-take:${id}.ogg` } });

describe('diffSongs', () => {
  it('finds nothing between a song and its copy', () => {
    expect(diffSongs(fixtureSong(), clone(fixtureSong()))).toEqual([]);
  });

  it('finds a changed sound, a changed bar, a removed artifact and a mix change', () => {
    const a = fixtureSong() as any;
    a.aiArtifacts = [userAudio('u1', 'Guitar'), userAudio('u2', 'Drop pad')];
    const b = clone(a);
    b.instrumentDefinitions[1] = { ...b.instrumentDefinitions[1], id: 's2', shortName: 'other - Lead' };
    b.arrangement.bridge1.overrides.Synths.bars[1] = bar({ '0': [synthNote(67)], '2': [synthNote(64)] });
    b.aiArtifacts = [b.aiArtifacts[0]];
    const mixA = effectiveMix({ lanes: {}, buses: { kicks: { '3': [0.6568] } } }, STANDARD);
    const mixB = effectiveMix(null, STANDARD);
    const where = diffSongs(a, b, mixA, mixB).map((d) => d.where);
    expect(where).toEqual(['track Synths (sound)', 'bridge1 / Synths (part)', 'artifact u2', 'mix / bus kicks slot 3']);
  });

  it('ignores the generator block, the order of artifacts, the order of hits on a beat and a bus setting stored at its standard value', () => {
    const a = fixtureSong() as any;
    a.aiArtifacts = [userAudio('u1', 'Guitar'), userAudio('u2', 'Drop pad')];
    const b = clone(a);
    b.generator.params.params = { melodyVariants: { chorus: 3 }, trackEdits: [{ kind: 'addTrack' }] };
    b.aiArtifacts = [...b.aiArtifacts].reverse();
    // the same hits, the beat key written "0.0" and the events in another order
    b.arrangement.verse1.overrides.Drums.bars[0] = { notes: { '0.0': [{ note: 36, type: 'note' }], '1.0': [{ note: 39, type: 'note' }], '2': [{ type: 'note', note: 36 }], '3': [{ note: 39, type: 'note' }] } };
    const mixA = effectiveMix({ lanes: { edmSnareDrumRoll__bridge2: { volumeDb: 4 } }, buses: { kicks: { '3': [0.62] } } }, STANDARD);
    const mixB = effectiveMix({ lanes: { edmSnareDrumRoll__bridge2: { volumeDb: 4 } }, buses: {} }, STANDARD);
    expect(diffSongs(a, b, mixA, mixB)).toEqual([]);
  });

  it('counts a part written out as notes equal to the chord-relative part that plays the same notes', () => {
    const a = fixtureSong() as any;
    a.instrumentDefinitions.push({ id: 'k1', name: 'Keys', instrumentGroup: 'keys', lowLevelType: 'keysAcousticPiano', type: 'keysAcousticPiano' });
    a.arrangement.bridge1.instruments.Keys = true;
    a.arrangement.bridge1.overrides.Keys = { bars: [bar({ '0': [{ type: 'noteRelative', chord: 'C', distanceFromMiddleC: 0, duration: 1 } as any] }), bar({})] };
    const b = clone(a);
    b.arrangement.bridge1.overrides.Keys = { bars: [bar({ '0': [synthNote(60)] }), bar({})], handWritten: true };
    expect(diffSongs(a, b)).toEqual([]);
  });

  it('refuses one mix without the other', () => {
    expect(() => diffSongs(fixtureSong(), fixtureSong(), effectiveMix(null, STANDARD))).toThrow(/both mixes/);
  });
});
