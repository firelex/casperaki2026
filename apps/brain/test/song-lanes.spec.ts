import { STAND_IN_PIANO_TRACK } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '@casperaki/arrangement';

import { songLaneNames } from '../src/songLanes.js';

// The adapter gives each build roll its own mixer lane, "<transition key>__<section>" (engine-adapter transitions.ts),
// so a Pro-mode change can be made for it, and a genre's starting mix can set it (owner 2026-12-06: the louder build
// roll into the drop "for all EDM songs").
describe('songLaneNames', () => {
  it("lists each build roll's own lane", () => {
    const song = orchestrate(freshGenerateParams({ genre: 'edm', key: 'A', bpm: 128, seed: 'roll-lanes' }));
    const rolls = Object.entries(song.arrangement).flatMap(([section, s]) =>
      Object.keys(s.transitions ?? {}).filter((k) => k.split('@')[0] === 'edmSnareDrumRoll').map((k) => `${k}__${section}`),
    );
    expect(rolls).toContain('edmSnareDrumRoll__chorus1');
    const lanes = songLaneNames(song);
    for (const r of rolls) expect(lanes).toContain(r);
  });

  // Owner 2026-12-08: the stand-in vocals get their own lane, so its fader can be set and saved.
  it('lists the stand-in piano while the melody is not sung', () => {
    const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'stand-in-lane' });
    expect(songLaneNames(song)).toContain(STAND_IN_PIANO_TRACK);
    const noVocal = { ...song, instrumentDefinitions: song.instrumentDefinitions.filter((d) => d.name !== 'Vocal') };
    expect(songLaneNames(noVocal)).not.toContain(STAND_IN_PIANO_TRACK);
  });
});
