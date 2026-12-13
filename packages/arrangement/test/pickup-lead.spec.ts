// Pickups (owner 2026-12-13): a sung section's lead may start up to a bar before it, kept in bar 0 under a negative
// beat (as the legacy app had them); not in the song's first section.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { addLeadNote, moveLeadNotes, orchestrate, setLeadTiming, TrackEditError } from '../src/index.js';

const PARAMS = { genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' } as const;
const plain = orchestrate(PARAMS);
const second = plain.songStructure.find((s, i) => i > 0 && /^chorus/u.test(s.name))!.name;
const sung = (section: string) => [
  { start: 0, duration: 1, midi: 60, word: 'Hel-', phonemes: ['hh', 'ah0'] },
  { start: 1, duration: 1, midi: 62, word: 'lo', phonemes: ['l', 'ow1'] },
  { start: 2, duration: 2, midi: 64, word: 'world', phonemes: ['w', 'er1', 'l', 'd'] },
].map((n) => ({ ...n, section }));
const song = orchestrate({ ...PARAMS, params: { sungMelody: { [second]: sung(second).map(({ section: _s, ...n }) => n) } } });

const bar0 = (s: Song, section: string) => s.arrangement[section]!.overrides['Vocal']!.bars![0]!.notes ?? {};

describe('pickups on a sung section', () => {
  it('a note drawn a beat before the section is kept in bar 0 at beat -1', () => {
    const out = addLeadNote(song, { section: second, start: -1, duration: 1, midi: 59 });
    expect(Object.keys(bar0(out, second))).toContain('-1.0');
    expect((out.generator!.params.params as { sungMelody: Record<string, { start: number }[]> }).sungMelody[second]![0]!.start).toBe(-1);
  });
  it('the first note moved half a bar earlier becomes a pickup, its word with it', () => {
    const out = setLeadTiming(song, { section: second, start: 0, to: -2, duration: 1 });
    const ev = bar0(out, second)['-2.0']![0] as { fullWord?: string };
    expect(ev.fullWord).toBe('Hel-');
    const moved = moveLeadNotes(song, { section: second, starts: [0, 1], rows: 0, shift: -1 });
    expect(Object.keys(bar0(moved, second))).toEqual(expect.arrayContaining(['-1.0', '0.0']));
  });
  it('not more than a bar early', () => {
    expect(() => addLeadNote(song, { section: second, start: -4.5, duration: 0.5, midi: 59 })).toThrow(TrackEditError);
  });
});
