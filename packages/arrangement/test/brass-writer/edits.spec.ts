// Track edits on the brass writer's two brass tracks (docs/superpowers/specs/2026-12-09-brass-writer-design.md, "User
// track edits"): adding brass adds both tracks; changing the sound or asking for a new pattern changes both; brass added
// to a genre without a brass style is written with the Schlager style.
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { BRASS_WRITER_PARAM } from '../../src/arrangement-polish/brass-writer/index.js';
import { freshParamsOfGenre } from '../../src/context.js';
import { editTrack, generatorParams } from '../../src/edits/track-edits.js';
import { orchestrate } from '../../src/index.js';

const TRUMPET_STACCATO = '1daa495acf694801';
const TRUMPET_LEGATO = '04d051feb0a84793';
const VINTAGE_STACCATO = '1975adae3d2c3ee4';
const VINTAGE_LEGATO = '990a833bbac143e8';

const soundOf = (song: Song, track: string) => {
  const def = song.instrumentDefinitions.find((d) => d.name === track);
  return def ? String(def.id) : undefined;
};
/** A track's notes per onset: the number of notes at each [section, bar, beat]. */
const chordSizes = (song: Song, track: string) =>
  song.songStructure.flatMap((s) => (song.arrangement[s.name]!.overrides[track]?.bars ?? []).flatMap((b) => Object.values(b.notes ?? {}).map((evs) => (evs as unknown[]).length)));
const barsOf = (song: Song, track: string) => song.songStructure.map((s) => JSON.stringify(song.arrangement[s.name]!.overrides[track]?.bars ?? null));

const latinWithBrass = orchestrate(freshParamsOfGenre({ genre: 'latin', key: 'C', bpm: 100, seed: 'bw-0' }));

describe('brass track edits', () => {
  it('adding brass to a Bright Pop song adds both brass tracks, a paired sound, written by the brass writer', () => {
    const song = orchestrate(freshParamsOfGenre({ genre: 'brightPop', key: 'C', bpm: 118, seed: 'bw-add' }));
    expect(song.instrumentDefinitions.some((d) => d.instrumentGroup === 'popBrass')).toBe(false);
    const choruses = song.songStructure.filter((s) => s.name.startsWith('chorus')).map((s) => s.name);
    const { song: out, track } = editTrack(song, { kind: 'addTrack', family: 'popBrass', segments: choruses, soundId: TRUMPET_STACCATO });
    expect(track).toBe('PopBrass');
    expect(soundOf(out, 'PopBrass')).toBe(TRUMPET_STACCATO);
    expect(soundOf(out, 'PopBrass Long')).toBe(TRUMPET_LEGATO);
    expect(generatorParams(out).params?.[BRASS_WRITER_PARAM]).toBe(true);
    for (const c of choruses) {
      expect(out.arrangement[c]!.instruments['PopBrass']).toBe(true);
      expect(out.arrangement[c]!.instruments['PopBrass Long']).toBe(true);
    }
    // a trumpet plays one note at a time
    expect(chordSizes(out, 'PopBrass').every((n) => n === 1)).toBe(true);
    // the rest of the song is untouched
    for (const d of song.instrumentDefinitions) expect(barsOf(out, d.name)).toEqual(barsOf(song, d.name));
  });

  it("changing either brass track's sound moves both; a solo sound plays single notes, a section chords", () => {
    expect(soundOf(latinWithBrass, 'PopBrass Long')).toBeDefined();
    const trumpet = editTrack(latinWithBrass, { kind: 'changeSound', track: 'PopBrass Long', soundId: TRUMPET_LEGATO }).song;
    expect([soundOf(trumpet, 'PopBrass'), soundOf(trumpet, 'PopBrass Long')]).toEqual([TRUMPET_STACCATO, TRUMPET_LEGATO]);
    expect([...chordSizes(trumpet, 'PopBrass'), ...chordSizes(trumpet, 'PopBrass Long')].every((n) => n === 1)).toBe(true);
    const vintage = editTrack(trumpet, { kind: 'changeSound', track: 'PopBrass', soundId: VINTAGE_STACCATO }).song;
    expect([soundOf(vintage, 'PopBrass'), soundOf(vintage, 'PopBrass Long')]).toEqual([VINTAGE_STACCATO, VINTAGE_LEGATO]);
    expect(chordSizes(vintage, 'PopBrass').some((n) => n >= 2)).toBe(true);
  });

  it('a new pattern redraws both brass tracks, and regenerating the song gives the same brass', () => {
    const { song: out } = editTrack(latinWithBrass, { kind: 'newPattern', track: 'PopBrass' });
    expect(barsOf(out, 'PopBrass').concat(barsOf(out, 'PopBrass Long'))).not.toEqual(barsOf(latinWithBrass, 'PopBrass').concat(barsOf(latinWithBrass, 'PopBrass Long')));
    const again = orchestrate(generatorParams(out));
    for (const t of ['PopBrass', 'PopBrass Long']) expect(barsOf(again, t)).toEqual(barsOf(out, t));
  });

  it('a song that opts out of the brass writer (the pattern lab) adds one brass track from the patterns', () => {
    const fresh = freshParamsOfGenre({ genre: 'brightPop', key: 'C', bpm: 118, seed: 'bw-add' });
    const song = orchestrate({ ...fresh, params: { ...(fresh.params ?? {}), [BRASS_WRITER_PARAM]: false } });
    const { song: out } = editTrack(song, { kind: 'addTrack', family: 'popBrass', segments: ['chorus1'], soundId: TRUMPET_LEGATO });
    expect(out.instrumentDefinitions.filter((d) => d.instrumentGroup === 'popBrass').map((d) => [d.name, String(d.id)])).toEqual([['PopBrass', TRUMPET_LEGATO]]);
    expect(generatorParams(out).params?.[BRASS_WRITER_PARAM]).toBe(false);
  });

  it('a brass sound with no Legato recording cannot be added', () => {
    const song = orchestrate(freshParamsOfGenre({ genre: 'brightPop', key: 'C', bpm: 118, seed: 'bw-add' }));
    expect(() => editTrack(song, { kind: 'addTrack', family: 'popBrass', segments: ['chorus1'], soundId: '81bf60e2eb4f16fa' })).toThrow(/Legato/u);
  });
});
