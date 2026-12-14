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

  // Review of Task 6 (controller ruling): "plays the same notes" only between a chord-relative part and a written-out
  // one, and only when no event carries anything else the engine plays (a velocity, a level).
  const keysSong = () => {
    const a = fixtureSong() as any;
    a.instrumentDefinitions.push({ id: 'k1', name: 'Keys', instrumentGroup: 'keys', lowLevelType: 'keysAcousticPiano', type: 'keysAcousticPiano' });
    a.arrangement.bridge1.instruments.Keys = true;
    a.arrangement.bridge1.overrides.Keys = { bars: [bar({ '0': [{ type: 'noteRelative', chord: 'C', distanceFromMiddleC: 0, duration: 1 } as any] }), bar({})] };
    return a;
  };

  it('compares two chord-relative parts as stored, even when they would play the same notes', () => {
    const a = keysSong();
    const b = clone(a);
    // C major from E: the same note 64 can be reached from another distance stored
    b.arrangement.bridge1.overrides.Keys.bars[0].notes['0'][0] = { type: 'noteRelative', chord: 'C', distanceFromMiddleC: 0, duration: 1, octave: 0 };
    expect(diffSongs(a, b).map((d) => d.where)).toEqual(['bridge1 / Keys (part)']);
  });

  it('does not count a written-out part with a velocity as the chord-relative part without one', () => {
    const a = keysSong();
    const b = clone(a);
    b.arrangement.bridge1.overrides.Keys = { bars: [bar({ '0': [{ ...synthNote(60), velocity: 0.5 } as any] }), bar({})] };
    expect(diffSongs(a, b).map((d) => d.where)).toEqual(['bridge1 / Keys (part)']);
  });

  it('compares two written-out parts as stored, the hand-drawn mark aside (the engine does not read it)', () => {
    const a = keysSong();
    a.arrangement.bridge1.overrides.Keys = { bars: [bar({ '0': [synthNote(60)] }), bar({})] };
    const b = clone(a);
    b.arrangement.bridge1.overrides.Keys.handWritten = true;
    expect(diffSongs(a, b)).toEqual([]);
    b.arrangement.bridge1.overrides.Keys.bars[0].notes['0'][0].duration = 2;
    expect(diffSongs(a, b).map((d) => d.where)).toEqual(['bridge1 / Keys (part)']);
  });

  it('counts the order of the tracks', () => {
    const a = fixtureSong() as any;
    const b = clone(a);
    b.instrumentDefinitions = [...b.instrumentDefinitions].reverse();
    expect(diffSongs(a, b).map((d) => d.where)).toEqual(['tracks (order)']);
  });

  it('compares the generator settings that change what is heard, and only those', () => {
    const a = fixtureSong() as any;
    const heard = { noteLevels: { verse1: { '0': -3 } }, vocalSendLifts: { chorus: { reverb: 4 } }, sungMelody: { verse: [1] }, lyrics: { verse1: ['la'] }, lyricRhythms: { verse: 'x' }, subPhrases: { verse: [1] }, lyricLineStarts: { verse1: [0] }, vocalFxRejected: ['fx1'] };
    for (const [k, v] of Object.entries(heard)) {
      const b = clone(a);
      b.generator.params.params[k] = v;
      expect(diffSongs(a, b).map((d) => d.where)).toEqual([`generator ${k}`]);
    }
    const b = clone(a);
    b.generator.params.params.melodyVariants = { verse: 3 };
    b.generator.seed = 'other';
    expect(diffSongs(a, b)).toEqual([]);
  });

  it('refuses one mix without the other', () => {
    expect(() => diffSongs(fixtureSong(), fixtureSong(), effectiveMix(null, STANDARD))).toThrow(/both mixes/);
  });
});
