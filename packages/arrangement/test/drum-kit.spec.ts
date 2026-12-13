import { describe, expect, it } from 'vitest';

import { addSection, drumKit, drumKits, DRUM_ROLES, editTrack, loadValidatedCatalog, orchestrate, songDrumSounds } from '../src/index.js';

const otherSnare = (genre: string) => {
  const def = drumKit(genre).find((s) => s.role === 'snareDrum1')!.entry!.id;
  return loadValidatedCatalog().entries.find((e) => e.family === 'snareDrums' && e.id !== def)!.id;
};

describe('drum kit', () => {
  it('has the 17 engine roles with a sound each by default', () => {
    const kit = drumKit('brightPop');
    expect(kit.map((s) => s.role)).toEqual(DRUM_ROLES);
    expect(kit.every((s) => s.entry && !s.overridden)).toBe(true);
  });

  it('setDrumSound replaces one drum, survives other edits, and can be reset', () => {
    const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'drum-kit-1' });
    const snare = otherSnare('brightPop');
    const { song: edited } = editTrack(song, { kind: 'setDrumSound', role: 'snareDrum1', soundId: snare });
    expect(songDrumSounds(edited)).toEqual({ snareDrum1: snare });
    expect(drumKit('brightPop', songDrumSounds(edited)).find((s) => s.role === 'snareDrum1')).toMatchObject({ overridden: true, entry: { id: snare } });
    // Parts are untouched.
    expect(edited.arrangement).toEqual(song.arrangement);
    // A new drum pattern (Drums regenerated) and a new section keep it.
    const { song: repat } = editTrack(edited, { kind: 'newPattern', track: 'Drums' });
    expect(songDrumSounds(repat)).toEqual({ snareDrum1: snare });
    const { song: added } = addSection(repat, 'bridge', 1);
    expect(songDrumSounds(added)).toEqual({ snareDrum1: snare });
    const { song: reset } = editTrack(added, { kind: 'setDrumSound', role: 'snareDrum1', soundId: null });
    expect(songDrumSounds(reset)).toEqual({});
  });

  it('rejects a sound of the wrong family and unknown roles', () => {
    const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'drum-kit-2' });
    const kick = drumKit('brightPop').find((s) => s.role === 'bassDrum1')!.entry!.id;
    expect(() => editTrack(song, { kind: 'setDrumSound', role: 'snareDrum1', soundId: kick })).toThrow(/kickDrums sound/);
    expect(() => editTrack(song, { kind: 'setDrumSound', role: 'cowbell', soundId: kick })).toThrow(/Unknown drum/);
  });

  it("drumKits lists each style's kit once, the song's own first", () => {
    const kits = drumKits('brightPop');
    expect(kits[0]!.kit).toBe('brightPop');
    const keys = kits.map((k) => JSON.stringify(k.sounds));
    expect(new Set(keys).size).toBe(keys.length);
    expect(kits.length).toBeGreaterThan(3);
  });

  it("setDrumKit swaps every drum for another style's kit in one edit, and null brings the song's own back", () => {
    const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'drum-kit-3' });
    const urban = drumKits('brightPop').find((k) => k.kit === 'urban')!;
    const { song: edited, track } = editTrack(song, { kind: 'setDrumKit', kit: 'urban' });
    expect(track).toBe('Drums');
    expect(songDrumSounds(edited)).toEqual(urban.sounds);
    expect(edited.arrangement).toEqual(song.arrangement);
    // one drum replaced afterwards keeps the rest of the kit; a new pattern keeps all
    const snare = otherSnare('urban');
    const { song: one } = editTrack(edited, { kind: 'setDrumSound', role: 'snareDrum1', soundId: snare });
    const { song: repat } = editTrack(one, { kind: 'newPattern', track: 'Drums' });
    expect(songDrumSounds(repat)).toEqual({ ...urban.sounds, snareDrum1: snare });
    const { song: back } = editTrack(repat, { kind: 'setDrumKit', kit: null });
    expect(songDrumSounds(back)).toEqual({});
    const { song: again } = editTrack(back, { kind: 'newPattern', track: 'Drums' });
    expect(songDrumSounds(again)).toEqual({});
    expect(() => editTrack(song, { kind: 'setDrumKit', kit: 'polka' })).toThrow(/no drum kit/i);
  });
});
