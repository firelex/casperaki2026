// The snares of a snare roll are picked when the song is written and stored in it (owner 2026-12-06: "pick the sounds
// during song write ... save the sounds in the JSON and give the user the ability to change like the user can change
// all other sounds"). Before, they were picked at render time from a hash of the whole song, so every edit re-picked
// them.
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, loadValidatedCatalog, orchestrate, setTransition, transitionSoundChoices } from '../src/index.js';

type Roll = { soundId?: string; soundId2?: string; pattern: Record<string, string> };
const song = orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'roll-sounds' }));
const rolls = (s: typeof song) =>
  s.songStructure.flatMap((x) => Object.entries(s.arrangement[x.name]?.transitions ?? {}).filter(([k]) => k.split('@')[0] === 'edmSnareDrumRoll').map(([k, r]) => ({ section: x.name, key: k, roll: r as unknown as Roll })));
const catalog = loadValidatedCatalog();
const edmSnare = (id: string | undefined) => {
  const row = id === undefined ? undefined : catalog.byId.get(id);
  return row !== undefined && row.lowLevel === 'snareDrumsElectronic' && (row.mainStyle === 'edm' || (row.addStyles ?? []).includes('edm'));
};

describe('snare roll sounds', () => {
  it('every generated roll stores its two snares, EDM electronic snares from the library', () => {
    const all = rolls(song);
    expect(all.length).toBeGreaterThan(0);
    for (const { roll } of all) {
      expect(edmSnare(roll.soundId)).toBe(true);
      expect(edmSnare(roll.soundId2)).toBe(true);
    }
  });

  it('the same song written again gets the same snares', () => {
    const again = orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'roll-sounds' }));
    expect(rolls(again).map((r) => [r.roll.soundId, r.roll.soundId2])).toEqual(rolls(song).map((r) => [r.roll.soundId, r.roll.soundId2]));
  });

  it('a roll the user adds gets two snares; choosing a sound plays that snare on both channels', () => {
    const verse = song.songStructure.find((s) => s.name.startsWith('verse') && !rolls(song).some((r) => r.section === s.name))!.name;
    const added = setTransition(song, { segments: [verse], type: 'edmSnareDrumRoll', placement: 'endOfSegment', on: true });
    const roll = added.arrangement[verse]!.transitions!['edmSnareDrumRoll'] as unknown as Roll;
    expect(edmSnare(roll.soundId) && edmSnare(roll.soundId2)).toBe(true);
    const pick = transitionSoundChoices(catalog, 'edmSnareDrumRoll').find((e) => e.id !== roll.soundId)!;
    const chosen = setTransition(added, { segments: [verse], type: 'edmSnareDrumRoll', placement: 'endOfSegment', on: true, soundId: pick.id });
    const after = chosen.arrangement[verse]!.transitions!['edmSnareDrumRoll'] as unknown as Roll;
    expect([after.soundId, after.soundId2]).toEqual([pick.id, undefined]);
    expect(after.pattern).toEqual(roll.pattern);
  });

  it('refuses a sound that is not an electronic snare', () => {
    const verse = rolls(song)[0]!.section;
    expect(() => setTransition(song, { segments: [verse], type: 'edmSnareDrumRoll', placement: 'endOfSegment', on: true, soundId: catalog.entries.find((e) => e.lowLevel === 'fxUplifter')!.id })).toThrow(/not a snare roll sound/);
  });
});
