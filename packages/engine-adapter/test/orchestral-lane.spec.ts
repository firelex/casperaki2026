// The Orchestral lane (harp, solo woodwinds, fiddle) reaches the engine as an inst of type "orchestral".

import { describe, expect, it } from 'vitest';

import { editTrack, orchestrate, type Song } from '@casperaki/arrangement';

import { toEngineFixture } from '../src/index.js';

const HARP = '1f878ef3be67c8fa';
const FLUTE = '65e83ce10a5ffc1c';
const params = { genre: 'organicVibes', key: 'C', bpm: 100, seed: 'orch-eng-1' } as const;

function withOrchestral(soundId: string): Song {
  const song = orchestrate(params);
  return editTrack(song, { kind: 'addTrack', family: 'orchestral', soundId, segments: song.songStructure.map((s) => s.name) }).song;
}

describe('engine-adapter orchestral lane', () => {
  it('emits an inst of type "orchestral" for the harp track (it used to be dropped)', () => {
    const song = withOrchestral(HARP);
    const fixture = toEngineFixture(song, { brainHash: 'fake-hash', generatorParams: params });
    const inst = fixture.instruments.map((f) => f.json as Record<string, unknown>).find((j) => j['name'] === 'Orchestral');
    expect(inst).toBeDefined();
    expect(inst!['type']).toBe('orchestral');
    expect(inst!['instrumentGroup']).toBe('orchestral');
    expect(inst!['lowLevelType']).toBe('orchestralHarp');
    expect(inst!['catalogId']).toBe(HARP);
  });

  it('a second Orchestral track gets its own inst file', () => {
    const song = withOrchestral(HARP);
    const two = editTrack(song, { kind: 'addTrack', family: 'orchestral', soundId: FLUTE, segments: song.songStructure.map((s) => s.name) }).song;
    const fixture = toEngineFixture(two, { brainHash: 'fake-hash', generatorParams: params });
    const names = fixture.instruments.map((f) => (f.json as Record<string, unknown>)['name']);
    expect(names).toContain('Orchestral');
    expect(names).toContain('Orchestral 2');
    const files = fixture.instruments.map((f) => f.filename);
    expect(new Set(files).size).toBe(files.length);
  });

  it('a song with an unknown instrument group throws instead of dropping the lane', () => {
    const song = orchestrate(params);
    const bad: Song = { ...song, instrumentDefinitions: [...song.instrumentDefinitions, { ...song.instrumentDefinitions[0]!, name: 'Mystery', instrumentGroup: 'theremin' }] };
    expect(() => toEngineFixture(bad, { brainHash: 'fake-hash', generatorParams: params })).toThrow(/theremin/);
  });
});
