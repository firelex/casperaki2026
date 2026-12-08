// Genre recipes (docs/superpowers/specs/2026-11-28-genre-recipes-design.md).
import { describe, expect, it } from 'vitest';

import { formatGenreTempoRange, GenreSchema, isBpmInGenreTempoRange } from '../src/schemas/common.js';
import { STAND_IN_PIANO_TRACK, startingMix, baseGenre, GENRE_BLURBS, GENRE_LABELS, GENRE_RECIPES, genreLabel, genreRecipe, genreTempoRange, SongGenreSchema } from '../src/genres.js';

describe('genre recipes', () => {
  it('song genres are the base genres and the recipes', () => {
    expect(SongGenreSchema.options).toEqual([...GenreSchema.options, ...Object.keys(GENRE_RECIPES)]);
    expect(SongGenreSchema.options).toContain('casperakiPop');
  });

  it('a recipe runs as its base genre; a base genre is its own base', () => {
    expect(baseGenre('casperakiPop')).toBe('brightPop');
    expect(baseGenre('edm')).toBe('edm');
    expect(() => baseGenre('polka')).toThrow(/polka/u);
    expect(genreRecipe('ballad')).toBeUndefined();
    expect(genreRecipe('casperakiPop')).toMatchObject({ base: 'brightPop', drumLibrary: { library: 'drLuke' }, alwaysPlays: ['electricGuitarClean', 'synthsPlucked'] });
    expect(genreRecipe('casperakiPop')!.drumStyles.verse).toEqual(['casperaki-pop-verse']);
  });

  it('every song genre has a label and a blurb; EDM is shown as Dance (owner 2026-11-28)', () => {
    for (const g of SongGenreSchema.options) {
      expect(GENRE_LABELS[g], g).toBeTruthy();
      expect(GENRE_BLURBS[g], g).toBeTruthy();
    }
    expect(genreLabel('edm')).toBe('Dance');
    expect(genreLabel('casperakiPop')).toBe('Casperaki Pop');
    expect(() => genreLabel('polka')).toThrow(/polka/u);
  });

  it('a recipe takes its base genre tempo range', () => {
    expect(genreTempoRange('casperakiPop')).toEqual(genreTempoRange('brightPop'));
    expect(isBpmInGenreTempoRange('casperakiPop', 120)).toBe(true);
    expect(isBpmInGenreTempoRange('casperakiPop', 140)).toBe(false);
    expect(formatGenreTempoRange('casperakiPop')).toBe('95-129 bpm');
  });
});

// Owner 2026-12-05 on "Nobody knows" (Dance): "Louder drums [are] better", then "Give the louder drums to bright pop as
// well": new Dance and Bright pop songs start with Casperaki Pop's harder drums (drums +4 dB, the kick and drum buses
// pushed), without its pad, synth and keys cuts.
describe('harder drums', () => {
  const harder = { lanes: { Drums: { volumeDb: 4 } }, buses: { kicks: { '1': [0.65, 1], '3': [0.62] }, drums: { '1': [1, 0.499824703, 0.455113977], '3': [0.6] } } };
  it.each(['brightPop'])('%s starts with them', (genre) => {
    const mix = genreRecipe(genre)!.mix!;
    expect(mix.lanes['Drums']).toEqual(harder.lanes.Drums);
    expect(mix.buses).toEqual(harder.buses);
    for (const lane of ['Pad', 'Synths', 'PluckedSynths', 'Keys']) expect(mix.lanes[lane]).toBeUndefined();
  });
  // Owner 2026-12-05, of the whole kit louder or only the kick: "I like the harder kick" -> Dance: the kick bus carries
  // the kick as loud as with the whole kit +4 (its output 0.62 -> 0.7805, 4 dB more), the rest of the kit standard.
  it.each(['edm', 'casperakiDanceExtended'])('%s starts with only the kick louder', (genre) => {
    const mix = genreRecipe(genre)!.mix!;
    expect(mix.lanes['Drums']).toBeUndefined();
    expect(mix.buses).toEqual({ kicks: { '1': [0.65, 1], '3': [0.6568] } });
  });
  // Owner 2026-12-06: the EDM build rolls (ours, not the legacy app's) are their own mixer lanes, every one 4 dB up, in
  // every genre that has them (the EDM family); the legacy roll of Bright Pop, Latin and Schlager keeps the legacy level.
  it.each(['edm', 'casperakiDanceExtended', 'casperakiTechno'])('%s starts with every build roll 4 dB up', (genre) => {
    const mix = startingMix(genre, ['Drums', 'edmSnareDrumRoll__preChorus1', 'edmSnareDrumRoll__chorus1', 'edmSnareDrumRoll__bridge2'])!;
    for (const lane of ['edmSnareDrumRoll__preChorus1', 'edmSnareDrumRoll__chorus1', 'edmSnareDrumRoll__bridge2']) expect(mix.lanes[lane]).toEqual({ volumeDb: 4 });
    expect(mix.lanes['Drums']).toBeUndefined();
  });
  // Owner 2026-12-08: the stand-in piano (the melody before it is sung) was "audible now, but barely so".
  it.each(['schlager', 'edm', 'latin'])('%s starts the stand-in piano 10 dB up', (genre) => {
    expect(startingMix(genre, ['Drums', STAND_IN_PIANO_TRACK])!.lanes[STAND_IN_PIANO_TRACK]).toEqual({ volumeDb: 10 });
  });
  it('keeps the legacy roll of the other genres at its level', () => {
    expect(startingMix('brightPop', ['edmSnareDrumRoll__preChorus1'])?.lanes['edmSnareDrumRoll__preChorus1']).toBeUndefined();
    expect(startingMix('latin', ['edmSnareDrumRoll__preChorus1'])).toBeUndefined();
  });
  it('keeps a recipe mix on the tracks the song has', () => {
    expect(startingMix('edm', ['Drums'])!.buses).toEqual({ kicks: { '1': [0.65, 1], '3': [0.6568] } });
  });
  it('Bright pop keeps its chorus strings and edgy guitar', () => {
    const mix = genreRecipe('brightPop')!.mix!;
    expect(mix.lanes['PopStrings']).toBeDefined();
    expect(mix.inserts).toBeDefined();
  });
});

// Owner 2026-12-06: "let's use Your love is my drug for all Casperaki Pop versions".
describe('Casperaki Pop mastering', () => {
  it.each(['casperakiPop', 'casperakiPopBubblegum', 'casperakiPopCandidate'])('%s masters towards "Your Love Is My Drug"', (genre) => {
    expect(genreRecipe(genre)!.masteringReference).toBe('your-love-is-my-drug');
  });
});
