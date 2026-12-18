// The `orchestral` lane family: harp, solo woodwinds and solo violin on their own "Orchestral" track.

import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { editTrack, laneFamilyOf, LANE_BASE_NAMES, orchestrate, trackOptions, userSoundFamily, userSoundFor } from '../src/index.js';
import { loadValidatedCatalog } from '../src/catalog/validated-catalog.js';

const HARP = '1f878ef3be67c8fa';
const FLUTE = '65e83ce10a5ffc1c';

const base = (genre: 'organicVibes' | 'ballad' = 'organicVibes'): Song => orchestrate({ genre, key: 'C', bpm: 100, seed: 'orch-lane-1' });

describe('orchestral lane family', () => {
  it('a catalogue row of family orchestral is an orchestral track sound', () => {
    const harp = loadValidatedCatalog().entries.find((e) => e.id === HARP)!;
    expect(harp.family).toBe('orchestral');
    expect(userSoundFamily(harp)).toBe('orchestral');
    expect(LANE_BASE_NAMES.orchestral).toBe('Orchestral');
    expect(laneFamilyOf('Orchestral')).toBe('orchestral');
    expect(laneFamilyOf('Orchestral 2')).toBe('orchestral');
  });

  it('every orchestral sound is an Orchestral track sound (it used to borrow another family\'s part)', () => {
    const rows = loadValidatedCatalog().entries.filter((e) => e.family === 'orchestral');
    expect(rows.length).toBeGreaterThan(20);
    for (const e of rows) expect(userSoundFamily(e), e.id).toBe('orchestral');
  });

  it('Use in song with the flute on an Organic Vibes song makes an Orchestral track', () => {
    const song = base();
    expect(userSoundFor('orchestral', 'organicVibes', FLUTE)?.id).toBe(FLUTE);
    const { song: edited, track } = editTrack(song, { kind: 'addTrack', family: 'orchestral', soundId: FLUTE, segments: song.songStructure.map((s) => s.name) });
    expect(track).toBe('Orchestral');
    const def = edited.instrumentDefinitions.find((d) => d.name === 'Orchestral')!;
    expect(def.id).toBe(FLUTE);
    const notes = song.songStructure.some((s) => JSON.stringify(edited.arrangement[s.name]!.overrides['Orchestral'] ?? {}).includes('"note'));
    expect(notes).toBe(true);
  });

  it('a second orchestral track is named Orchestral 2, and the harp can be added', () => {
    const song = base();
    const all = song.songStructure.map((s) => s.name);
    const first = editTrack(song, { kind: 'addTrack', family: 'orchestral', soundId: HARP, segments: all });
    expect(first.song.instrumentDefinitions.find((d) => d.name === 'Orchestral')!.id).toBe(HARP);
    const second = editTrack(first.song, { kind: 'addTrack', family: 'orchestral', soundId: FLUTE, segments: all });
    expect(second.track).toBe('Orchestral 2');
  });

  it('the track options offer an Orchestral family', () => {
    const opts = trackOptions(base('ballad'));
    expect(opts.families.map((f) => f.family)).toContain('orchestral');
  });

  it('a generated song of an existing genre never rolls an Orchestral lane', () => {
    for (const genre of ['ballad', 'brightPop', 'edm', 'latin', 'organicVibes', 'rock', 'schlager', 'urban'] as const) {
      const s = orchestrate({ genre, key: 'C', bpm: 100, seed: 'orch-none' });
      expect(s.instrumentDefinitions.map((d) => d.name).filter((n) => n.startsWith('Orchestral')), genre).toEqual([]);
    }
  });
});
