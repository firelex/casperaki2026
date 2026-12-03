import { describe, expect, it } from 'vitest';

import { addSection, editTrack, orchestrate, type GenerateParams } from '../src/index.js';
import { familySoundPool } from '../src/selection/index.js';

// "Sunlit Sidewalk" (song ba189d1762d0d253): verses with a one-note pad and a lead whose every other bar is almost
// empty.
const SUNLIT: GenerateParams = { genre: 'brightPop', key: 'C', bpm: 120, seed: 'seed-19ptbn' };
const isVerse = (name: string) => name.startsWith('verse');
const roster = (song: ReturnType<typeof orchestrate>) => song.instrumentDefinitions.map((d) => d.name);

describe('thin sections in orchestrate', () => {
  const song = orchestrate(SUNLIT);

  it('the thin verses of Sunlit Sidewalk get a partner track (Pad 2 or Synths 2) that plays in every verse', () => {
    const partners = roster(song).filter((n) => n === 'Pad 2' || n === 'Synths 2');
    expect(partners.length).toBeGreaterThan(0);
    for (const sec of song.songStructure.filter((s) => isVerse(s.name))) {
      for (const p of partners) {
        expect(song.arrangement[sec.name]!.instruments[p]).toBe(true);
        expect(song.arrangement[sec.name]!.overrides[p]).toBeDefined();
      }
    }
  });

  it('the choruses get no partner track', () => {
    const partners = roster(song).filter((n) => n === 'Pad 2' || n === 'Synths 2');
    for (const sec of song.songStructure.filter((s) => s.name.startsWith('chorus'))) {
      for (const p of partners) expect(song.arrangement[sec.name]!.instruments[p]).toBe(false);
    }
  });

  it('is deterministic', () => {
    expect(orchestrate(SUNLIT)).toEqual(song);
  });

  it('a track the user added keeps its name; a partner takes the next one', () => {
    const padSound = familySoundPool('pad', 'brightPop')[0]!.id;
    const edited = orchestrate({
      ...SUNLIT,
      params: { trackEdits: [{ kind: 'addTrack', track: 'Pad 2', family: 'pad', soundId: padSound, segments: ['chorus1'] }] },
    });
    expect(edited.arrangement.chorus1!.instruments['Pad 2']).toBe(true);
    expect(edited.arrangement.verse1!.instruments['Pad 2']).toBe(false);
    expect(roster(edited)).toContain('Pad 3');
    expect(edited.arrangement.verse1!.instruments['Pad 3']).toBe(true);
  });
});

describe('partner tracks are recorded with the song and replayed', () => {
  it('a new song records its partner tracks (none recorded as none) in the generator params', () => {
    const params = orchestrate(SUNLIT).generator!.params as { params?: { thinPartners?: { lane: string }[] } };
    // Since Bright Pop's own picker (3394a0a) this seed's roster differs: its partners are now Pad 2 (verses), Pad 3
    // (bridge) and the song's Guitar 2 carried into the verses and intro.
    expect([...new Set(params.params?.thinPartners?.map((p) => p.lane))].sort()).toEqual(['Guitar 2', 'Pad 2', 'Pad 3']);
  });

  it('recorded partners are replayed, not measured again: recorded none adds none', () => {
    const song = orchestrate({ ...SUNLIT, params: { thinPartners: [] } });
    expect(roster(song)).not.toContain('Pad 2');
    expect(roster(song)).not.toContain('Synths 2');
  });

  it('replaying the recorded partners reproduces the song', () => {
    const song = orchestrate(SUNLIT);
    const replayed = orchestrate({ ...SUNLIT, params: (song.generator!.params as { params: Record<string, unknown> }).params });
    expect(replayed).toEqual(song);
  });

  it('adding a section keeps the partner tracks, even with an edit on one of them (latin stab-31, Synths 2)', () => {
    const params: GenerateParams = { genre: 'latin', key: 'C', bpm: 120, seed: 'stab-31' };
    const song = orchestrate(params);
    // Synths 2 is a partner track the thin-section pass added to the verses, not part of the song's own roster.
    expect(roster(song)).toContain('Synths 2');
    expect(roster(orchestrate({ ...params, params: { thinPartners: [] } }))).not.toContain('Synths 2');
    const edited = editTrack(song, { kind: 'newPattern', track: 'Synths 2' }).song;
    const { song: grown, name } = addSection(edited, 'verse', 2);
    expect(roster(grown)).toContain('Synths 2');
    // The recorded partner is replayed in the new verse too.
    expect(grown.arrangement[name]!.instruments['Synths 2']).toBe(true);
  });
});
