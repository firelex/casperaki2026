// Pickups (owner 2026-12-13): a sung section's lead may start up to a bar before it, kept in bar 0 under a negative
// beat (as the legacy app had them); not in the song's first section.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { addLeadNote, freshGenerateParams, moveLeadNotes, orchestrate, setLeadMelody, setLeadTiming, TrackEditError } from '../src/index.js';
import { freshParamsOfGenre } from '../src/context.js';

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

describe('pickups on a chosen melody (a fresh song: recut.ts sectionPickups)', () => {
  const chosenOf = (s: Song) => (s.generator!.params.params as { chosenMelodies: Record<string, { notes: { start: number }[] }> }).chosenMelodies;
  const fresh = orchestrate(freshGenerateParams(PARAMS));
  const chorus = fresh.songStructure.find((s, i) => i > 0 && /^chorus/u.test(s.name))!.name;
  it('its first note moved before the section goes there in the type\'s melody, up to two beats; none is drawn there', () => {
    const first = chosenOf(fresh)['chorus']!.notes[0]!.start;
    const out = setLeadTiming(fresh, { section: chorus, start: first, to: -1, duration: 0.5 });
    expect(chosenOf(out)['chorus']!.notes[0]!.start).toBe(-1);
    expect(Object.keys(bar0(out, chorus))).toContain('-1.0');
    expect(() => setLeadTiming(fresh, { section: chorus, start: first, to: -3, duration: 0.5 })).toThrow(TrackEditError);
    expect(() => addLeadNote(fresh, { section: chorus, start: -1, duration: 0.5, midi: 60 })).toThrow(/outside/u);
  });
});

describe('a pickup is at most a bar of the song\'s metre (final fix wave 2026-12-20)', () => {
  const played = (ts: '3/4' | '6/8' | undefined) => {
    const base = orchestrate(freshParamsOfGenre({ genre: 'ballad', key: 'C', bpm: 90, seed: `pickup-room-${ts ?? '4-4'}`, ...(ts ? { timeSignature: ts, allowAnyMetre: true } : {}) }));
    const section = base.songStructure[1]!.name;
    return { section, song: setLeadMelody(base, { sections: [section], notes: [{ start: 0, duration: 1, midi: 60 }, { start: 2, duration: 1, midi: 62 }] }) };
  };
  const refusal = (fn: () => unknown): TrackEditError => {
    try {
      fn();
    } catch (e) {
      return e as TrackEditError;
    }
    throw new Error('the edit was not refused');
  };
  it.each(['3/4', '6/8'] as const)('in %s a note at -3.5 is refused (400 note_outside), one at -2.5 kept', (ts) => {
    const { song, section } = played(ts);
    for (const fn of [
      () => addLeadNote(song, { section, start: -3.5, duration: 0.5, midi: 59 }),
      () => setLeadTiming(song, { section, start: 0, to: -3.5, duration: 0.5 }),
      () => moveLeadNotes(song, { section, starts: [0], rows: 0, shift: -3.5 }),
    ]) {
      const err = refusal(fn);
      expect(err).toBeInstanceOf(TrackEditError);
      expect(err.status).toBe(400);
      expect(err.code).toBe('note_outside');
    }
    expect(addLeadNote(song, { section, start: -2.5, duration: 0.5, midi: 59 }).timeSignature).toBe(ts);
    expect(setLeadTiming(song, { section, start: 0, to: -2.5, duration: 0.5 }).timeSignature).toBe(ts);
  });
  it('in 4/4 a note at -3.5 is still kept', () => {
    const { song, section } = played(undefined);
    expect(Object.keys(bar0(addLeadNote(song, { section, start: -3.5, duration: 0.5, midi: 59 }), section))).toContain('-3.5');
    expect(Object.keys(bar0(setLeadTiming(song, { section, start: 0, to: -3.5, duration: 0.5 }), section))).toContain('-3.5');
  });
});
