// The wetter chorus (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md, "The wetter chorus"): the section
// types, the per-genre vocal send lift, and the engine lanes of a vocal track (one track however many lanes).
import { describe, expect, it } from 'vitest';

import { GENRE_RECIPES, SongGenreSchema, vocalSendLiftDb } from '../src/genres.js';
import { sectionTypeOf, SONG_SECTION_TYPES } from '../src/section-types.js';
import { isVocalTrackLane, lanesOfTrackArtifact, liftedWetLane, trackOfLane, WET_SUFFIX, wetLane, wetLaneOfSection } from '../src/vocal-lanes.js';
import { userAudioNameProblem } from '../src/user-audio.js';

describe('section types', () => {
  it('a section name is its type and a number', () => {
    expect(SONG_SECTION_TYPES).toEqual(['intro', 'verse', 'preChorus', 'chorus', 'bridge', 'break', 'outro']);
    expect(sectionTypeOf('chorus1')).toBe('chorus');
    expect(sectionTypeOf('preChorus2')).toBe('preChorus');
    expect(sectionTypeOf('intro')).toBe('intro');
    expect(sectionTypeOf('outro')).toBe('outro');
    expect(sectionTypeOf('break1')).toBe('break');
  });
  it('a name of no known type throws, naming it', () => {
    expect(() => sectionTypeOf('postChorus1')).toThrow(/postChorus1/u);
    expect(() => sectionTypeOf('chorusX')).toThrow(/chorusX/u);
    expect(() => sectionTypeOf('')).toThrow();
  });
});

describe('the vocal send lift per genre', () => {
  it('Casperaki Pop and Bright Pop: chorus +4/+3 dB, preChorus +2/0 dB, verse 0', () => {
    for (const g of ['brightPop', 'casperakiPop']) {
      expect(vocalSendLiftDb(g, 'chorus')).toEqual({ reverb: 4, delay: 3 });
      expect(vocalSendLiftDb(g, 'preChorus')).toEqual({ reverb: 2, delay: 0 });
      expect(vocalSendLiftDb(g, 'verse')).toEqual({ reverb: 0, delay: 0 });
    }
  });
  it('every other genre: chorus +3/+2 dB, the rest 0', () => {
    const others = SongGenreSchema.options.filter((g) => g !== 'brightPop' && !(g in GENRE_RECIPES));
    expect(others.length).toBeGreaterThan(3);
    for (const g of others) {
      expect(vocalSendLiftDb(g, 'chorus')).toEqual({ reverb: 3, delay: 2 });
      for (const t of SONG_SECTION_TYPES.filter((t) => t !== 'chorus')) expect(vocalSendLiftDb(g, t)).toEqual({ reverb: 0, delay: 0 });
    }
  });
  it('an unknown genre or section type throws', () => {
    expect(() => vocalSendLiftDb('polka', 'chorus')).toThrow(/polka/u);
    expect(() => vocalSendLiftDb('edm', 'postChorus')).toThrow(/postChorus/u);
  });
});

describe('the lanes of a vocal track', () => {
  it('its wet lane and its lifted wet lanes all belong to the track', () => {
    expect(wetLane('Vocal')).toBe(`Vocal${WET_SUFFIX}`);
    expect(liftedWetLane('Vocal', 'chorus')).toBe('Vocal wet+chorus');
    expect(trackOfLane('Vocal')).toBe('Vocal');
    expect(trackOfLane('Vocal wet')).toBe('Vocal');
    expect(trackOfLane('Vocal wet+chorus')).toBe('Vocal');
    expect(trackOfLane('Backing vocals 1 wet+preChorus')).toBe('Backing vocals 1');
    expect(trackOfLane('Drums')).toBe('Drums');
    expect(trackOfLane('Vocal wet+nothing')).toBe('Vocal wet+nothing');
    expect(isVocalTrackLane('Vocal wet+chorus', 'Vocal')).toBe(true);
    expect(isVocalTrackLane('Vocal 2 wet', 'Vocal')).toBe(false);
  });
  it('a section plays on its track\'s lifted lane when its type has a lift, else on the wet lane', () => {
    const song = { genre: 'brightPop' };
    expect(wetLaneOfSection(song, 'Vocal', 'chorus2')).toEqual({ lane: 'Vocal wet+chorus', liftDb: { reverb: 4, delay: 3 } });
    expect(wetLaneOfSection(song, 'Vocal', 'preChorus1')).toEqual({ lane: 'Vocal wet+preChorus', liftDb: { reverb: 2, delay: 0 } });
    expect(wetLaneOfSection(song, 'Backing vocals 1', 'verse1')).toEqual({ lane: 'Backing vocals 1 wet', liftDb: { reverb: 0, delay: 0 } });
    expect(wetLaneOfSection({ genre: 'rock' }, 'Vocal', 'preChorus1')).toEqual({ lane: 'Vocal wet', liftDb: { reverb: 0, delay: 0 } });
  });
  it('the lanes a track artifact may play on: its track, its wet lane, a SoulX take\'s section lane', () => {
    const song = { genre: 'brightPop' };
    const at = (segment: string, instrument = 'Vocal') => ({ scope: 'segment' as const, segment, instrument });
    expect(lanesOfTrackArtifact(song, { kind: 'soulx-vocal', attachedTo: at('chorus1') })).toEqual(['Vocal', 'Vocal wet', 'Vocal wet+chorus']);
    expect(lanesOfTrackArtifact(song, { kind: 'soulx-vocal', attachedTo: at('verse1') })).toEqual(['Vocal', 'Vocal wet']);
    expect(lanesOfTrackArtifact(song, { kind: 'yue2-vocal', attachedTo: at('chorus1') })).toEqual(['Vocal', 'Vocal wet']);
    expect(lanesOfTrackArtifact(song, { kind: 'soulx-vocal', attachedTo: { scope: 'song' } })).toEqual([]);
  });
  it('a song without a genre throws', () => {
    expect(() => wetLaneOfSection({}, 'Vocal', 'chorus1')).toThrow(/genre/u);
  });
  it('an uploaded track cannot take a name that would join another track\'s lanes', () => {
    expect(userAudioNameProblem('Keys wet+chorus')).toMatch(/cannot be used/u);
    expect(userAudioNameProblem('Keys wet')).toMatch(/cannot be used/u);
    expect(userAudioNameProblem('Keys wet+lots')).toBeUndefined();
  });
});
