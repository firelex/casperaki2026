// The wetter chorus (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md, "The wetter chorus"): the section
// types, the per-genre vocal send lift, and the engine lanes of a vocal track (one track however many lanes).
import { describe, expect, it } from 'vitest';

import { GENRE_RECIPES, SongGenreSchema, vocalSendLiftDb } from '../src/genres.js';
import { sectionTypeOfName, sectionTypeOfSegment, SONG_SECTION_TYPES } from '../src/section-types.js';
import { isVocalTrackLane, lanesOfTrackArtifact, liftedWetLane, trackOfLane, WET_SUFFIX, wetLane, wetLaneOfSection } from '../src/vocal-lanes.js';
import { userAudioNameProblem } from '../src/user-audio.js';

describe('section types', () => {
  it('a section name is its type and a number, in any case, with or without a space', () => {
    expect(SONG_SECTION_TYPES).toEqual(['intro', 'verse', 'preChorus', 'chorus', 'bridge', 'break', 'outro']);
    expect(sectionTypeOfName('chorus1')).toBe('chorus');
    expect(sectionTypeOfName('preChorus2')).toBe('preChorus');
    expect(sectionTypeOfName('intro')).toBe('intro');
    expect(sectionTypeOfName('outro')).toBe('outro');
    expect(sectionTypeOfName('break1')).toBe('break');
    expect(sectionTypeOfName('Chorus1')).toBe('chorus');
    expect(sectionTypeOfName('Chorus 2')).toBe('chorus');
    expect(sectionTypeOfName('PRECHORUS')).toBe('preChorus');
  });
  it('a name of no known type has no type (renamed sections are free text)', () => {
    for (const n of ['Hook', 'part1', 'postChorus1', 'chorusX', '']) expect(sectionTypeOfName(n)).toBeUndefined();
  });
  it('a section\'s type stored on the song wins over its name', () => {
    const song = { songStructure: [{ name: 'Hook', type: 'Chorus' }, { name: 'part1' }, { name: 'verse1', type: 'whatever' }] };
    expect(sectionTypeOfSegment(song, 'Hook')).toBe('chorus');
    expect(sectionTypeOfSegment(song, 'part1')).toBeUndefined();
    expect(sectionTypeOfSegment(song, 'verse1')).toBe('verse');
  });
});

describe('the vocal send lift per genre', () => {
  it('the wetter chorus is turned off (owner 2026-11-29): no genre lifts any section type', () => {
    for (const g of [...SongGenreSchema.options, 'casperakiPop']) {
      for (const t of SONG_SECTION_TYPES) expect(vocalSendLiftDb(g, t)).toEqual({ reverb: 0, delay: 0 });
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
  it('every section plays on its track\'s wet lane, lift 0', () => {
    const structure = ['verse1', 'preChorus1', 'chorus2'].map((name) => ({ name }));
    const none = { reverb: 0, delay: 0 };
    for (const genre of ['brightPop', 'casperakiPop', 'rock']) {
      const song = { genre, songStructure: structure };
      expect(wetLaneOfSection(song, 'Vocal', 'chorus2')).toEqual({ lane: 'Vocal wet', liftDb: none });
      expect(wetLaneOfSection(song, 'Vocal', 'preChorus1')).toEqual({ lane: 'Vocal wet', liftDb: none });
      expect(wetLaneOfSection(song, 'Backing vocals 1', 'verse1')).toEqual({ lane: 'Backing vocals 1 wet', liftDb: none });
    }
  });
  it('the lanes a track artifact may play on: its track, its wet lane, a SoulX take\'s section lane', () => {
    const song = { genre: 'brightPop', songStructure: [{ name: 'chorus1' }, { name: 'verse1' }] };
    const at = (segment: string, instrument = 'Vocal') => ({ scope: 'segment' as const, segment, instrument });
    expect(lanesOfTrackArtifact(song, { kind: 'soulx-vocal', attachedTo: at('chorus1') })).toEqual(['Vocal', 'Vocal wet']);
    expect(lanesOfTrackArtifact(song, { kind: 'soulx-vocal', attachedTo: at('verse1') })).toEqual(['Vocal', 'Vocal wet']);
    expect(lanesOfTrackArtifact(song, { kind: 'yue2-vocal', attachedTo: at('chorus1') })).toEqual(['Vocal', 'Vocal wet']);
    expect(lanesOfTrackArtifact(song, { kind: 'soulx-vocal', attachedTo: { scope: 'song' } })).toEqual([]);
  });
  it('rule: a song with no genre gets no lift', () => {
    expect(wetLaneOfSection({ songStructure: [{ name: 'chorus1' }] }, 'Vocal', 'chorus1')).toEqual({ lane: 'Vocal wet', liftDb: { reverb: 0, delay: 0 } });
  });
  it('rule: a section whose type cannot be told gets no lift ("Hook", an empty song\'s "part1")', () => {
    const song = { genre: 'brightPop', songStructure: [{ name: 'Hook' }, { name: 'part1' }, { name: 'Refrain', type: 'chorus' }, { name: 'Chorus 2' }] };
    expect(wetLaneOfSection(song, 'Vocal', 'Hook')).toEqual({ lane: 'Vocal wet', liftDb: { reverb: 0, delay: 0 } });
    expect(wetLaneOfSection(song, 'Vocal', 'part1')).toEqual({ lane: 'Vocal wet', liftDb: { reverb: 0, delay: 0 } });
    expect(wetLaneOfSection(song, 'Vocal', 'Refrain').lane).toBe('Vocal wet');
    expect(wetLaneOfSection(song, 'Vocal', 'Chorus 2').lane).toBe('Vocal wet');
  });
  it('an unknown genre still throws', () => {
    expect(() => wetLaneOfSection({ genre: 'polka', songStructure: [{ name: 'chorus1' }] }, 'Vocal', 'chorus1')).toThrow(/polka/u);
  });
  it('an uploaded track cannot take a name that would join another track\'s lanes', () => {
    expect(userAudioNameProblem('Keys wet+chorus')).toMatch(/cannot be used/u);
    expect(userAudioNameProblem('Keys wet')).toMatch(/cannot be used/u);
    expect(userAudioNameProblem('Keys wet+lots')).toBeUndefined();
  });
});

describe('a song\'s own vocal send lifts (vocalSendLifts)', () => {
  const song = (lifts: unknown) => ({ genre: 'casperakiPop', songStructure: [{ name: 'verse1' }, { name: 'chorus1' }], generator: { params: { params: { vocalSendLifts: lifts } } } });
  it('lifts only the named section types, over the genre\'s', () => {
    const s = song({ chorus: { reverb: 4, delay: 0 } });
    expect(wetLaneOfSection(s, 'Vocal', 'chorus1')).toEqual({ lane: 'Vocal wet+chorus', liftDb: { reverb: 4, delay: 0 } });
    expect(wetLaneOfSection(s, 'Vocal', 'verse1')).toEqual({ lane: 'Vocal wet', liftDb: { reverb: 0, delay: 0 } });
  });
  it('refuses a malformed value', () => {
    expect(() => wetLaneOfSection(song({ hook: { reverb: 4, delay: 0 } }), 'Vocal', 'chorus1')).toThrow(/vocalSendLifts\.hook/);
    expect(() => wetLaneOfSection(song({ chorus: { reverb: 4 } }), 'Vocal', 'chorus1')).toThrow(/vocalSendLifts\.chorus/);
  });
});
