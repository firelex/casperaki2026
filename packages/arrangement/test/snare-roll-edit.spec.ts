// The snare-roll editor (Plan 2 Task 4): a roll's length, steps a bar, pattern, rise and two snares, edited on the
// roll a section has (the one at `atBar` in the middle of a long drop). Fixture: the Nobody knows route song (today's
// New song with seed-ieawq1, cut to its transitions) and the approved song's rolls.
import { readFileSync } from 'node:fs';

import { parseSong, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { setRoll, TrackEditError } from '../src/index.js';

type Roll = Record<string, unknown> & { pattern: Record<string, string>; rise: Record<string, number>; soundId: string; soundId2: string };
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/nobody-knows-rolls.json', import.meta.url), 'utf8')) as { route: unknown; finalRolls: Record<string, Roll> };
const ROUTE = parseSong(FIXTURE.route);
const FINAL = FIXTURE.finalRolls;

const transitionsOf = (song: Song, section: string) => (song.arrangement[section]?.transitions ?? {}) as Record<string, Roll>;
const rollOf = (song: Song, section: string) => transitionsOf(song, section)['edmSnareDrumRoll']!;

const refusal = (fn: () => unknown): TrackEditError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof TrackEditError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
};

/** Every section's transitions but `section`'s, to show nothing else changed. */
const othersOf = (song: Song, section: string) => song.songStructure.filter((s) => s.name !== section).map((s) => transitionsOf(song, s.name));

describe('setRoll', () => {
  it("sets both snares of preChorus1's roll and keeps its pattern and rise: the approved song's roll", () => {
    const before = rollOf(ROUTE, 'preChorus1');
    expect(before.soundId).not.toBe(FINAL.preChorus1!.soundId);
    const out = setRoll(ROUTE, { section: 'preChorus1', soundId: FINAL.preChorus1!.soundId, soundId2: FINAL.preChorus1!.soundId2 });
    expect(rollOf(out, 'preChorus1')).toEqual(FINAL.preChorus1);
    expect(rollOf(out, 'preChorus1').pattern).toEqual(before.pattern);
    expect(othersOf(out, 'preChorus1')).toEqual(othersOf(ROUTE, 'preChorus1'));
  });

  it("sets chorus2's pattern and rise to the approved song's (its snares stay)", () => {
    const before = rollOf(ROUTE, 'chorus2');
    expect(before.pattern).not.toEqual(FINAL.chorus2!.pattern);
    const out = setRoll(ROUTE, { section: 'chorus2', pattern: FINAL.chorus2!.pattern as { snareDrum1: string }, rise: FINAL.chorus2!.rise as { fromVelocity: number; semitones: number; toVelocity: number } });
    const roll = rollOf(out, 'chorus2');
    expect(roll.pattern).toEqual(FINAL.chorus2!.pattern);
    expect(roll.rise).toEqual(FINAL.chorus2!.rise);
    expect(roll.soundId).toBe(before.soundId);
    expect(roll.soundId2).toBe(before.soundId2);
    expect(othersOf(out, 'chorus2')).toEqual(othersOf(ROUTE, 'chorus2'));
  });

  it("edits bridge2's roll into bar 9 (atBar 9): 2 bars at 32 steps a bar, the approved song's roll", () => {
    const final = FINAL.bridge2!;
    expect(rollOf(ROUTE, 'bridge2')).toMatchObject({ atBar: 9, lengthInBars: 4, stepsPerBar: 192 });
    const out = setRoll(ROUTE, {
      section: 'bridge2',
      atBar: 9,
      lengthInBars: 2,
      stepsPerBar: 32,
      pattern: final.pattern as { snareDrum1: string; snareDrum2: string },
      rise: final.rise as { fromVelocity: number; semitones: number; toVelocity: number },
      soundId: final.soundId,
      soundId2: final.soundId2,
    });
    expect(rollOf(out, 'bridge2')).toEqual(final);
    expect(othersOf(out, 'bridge2')).toEqual(othersOf(ROUTE, 'bridge2'));
  });

  it('refuses a roll at a bar the section has none at, naming where its roll is', () => {
    const e = refusal(() => setRoll(ROUTE, { section: 'bridge2', atBar: 5, soundId: FINAL.bridge2!.soundId }));
    expect(e.message).toContain('bridge2');
    expect(e.message).toContain('bar 9');
    const end = refusal(() => setRoll(ROUTE, { section: 'chorus2', atBar: 5 }));
    expect(end.message).toContain('the end of chorus2');
  });

  it('refuses a section without a snare roll, naming it', () => {
    const e = refusal(() => setRoll(ROUTE, { section: 'verse1', soundId: FINAL.chorus2!.soundId }));
    expect(e.message).toContain('verse1');
    expect(e.message).toMatch(/no snare roll/u);
    expect(refusal(() => setRoll(ROUTE, { section: 'verse9' })).message).toContain('verse9');
  });

  it('refuses a pattern whose length is not lengthInBars × steps a bar, with both numbers', () => {
    const e = refusal(() => setRoll(ROUTE, { section: 'chorus2', pattern: { snareDrum1: 'x0'.repeat(50) } }));
    expect(e.message).toContain('100');
    expect(e.message).toContain('128');
    // A new length without a pattern of that length: the old pattern no longer fits.
    const len = refusal(() => setRoll(ROUTE, { section: 'chorus2', lengthInBars: 2 }));
    expect(len.message).toContain('128');
    expect(len.message).toContain('64');
    // 192 steps a bar: the roll's own grid counts.
    const fine = refusal(() => setRoll(ROUTE, { section: 'bridge2', atBar: 9, pattern: { snareDrum1: '0'.repeat(128) } }));
    expect(fine.message).toContain('768');
  });

  it('keeps soundId2 when only soundId is set, and the other way round', () => {
    const before = rollOf(ROUTE, 'chorus1');
    const one = rollOf(setRoll(ROUTE, { section: 'chorus1', soundId: FINAL.chorus1!.soundId }), 'chorus1');
    expect(one.soundId).toBe(FINAL.chorus1!.soundId);
    expect(one.soundId2).toBe(before.soundId2);
    const two = rollOf(setRoll(ROUTE, { section: 'chorus1', soundId2: FINAL.chorus1!.soundId2 }), 'chorus1');
    expect(two.soundId).toBe(before.soundId);
    expect(two.soundId2).toBe(FINAL.chorus1!.soundId2);
  });

  it('takes the rise away with rise: null, and the second snare with soundId2: null (blank fields in the panel)', () => {
    const before = rollOf(ROUTE, 'chorus2');
    expect(before.rise).toBeDefined();
    const noRise = rollOf(setRoll(ROUTE, { section: 'chorus2', rise: null }), 'chorus2');
    expect('rise' in noRise).toBe(false);
    expect(noRise.pattern).toEqual(before.pattern);
    const withSnare2 = setRoll(ROUTE, { section: 'preChorus1', soundId2: FINAL.preChorus1!.soundId2 });
    const noSnare2 = rollOf(setRoll(withSnare2, { section: 'preChorus1', soundId2: null }), 'preChorus1');
    expect('soundId2' in noSnare2).toBe(false);
    // left out: unchanged
    expect(rollOf(setRoll(ROUTE, { section: 'chorus2', lengthInBars: before.lengthInBars as number }), 'chorus2').rise).toEqual(before.rise);
  });

  it('a stored roll that is broken is a data error (thrown as is), not a 400 "no roll" (final review minor 2)', () => {
    const broken = JSON.parse(JSON.stringify(ROUTE)) as Song;
    (broken.arrangement['chorus2']!.transitions as Record<string, Record<string, unknown>>)['edmSnareDrumRoll']!['rise'] = { fromVelocity: 'loud' };
    let thrown: unknown;
    try {
      setRoll(broken, { section: 'chorus2', lengthInBars: 1 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(TrackEditError);
    expect((thrown as Error).message).toMatch(/rise/u);
    // a section without a roll is still the user's mistake: 400 no_roll
    const verse = ROUTE.songStructure.map((x) => x.name).find((n) => !Object.keys(transitionsOf(ROUTE, n)).some((k) => k.startsWith('edmSnareDrumRoll')))!;
    expect(refusal(() => setRoll(ROUTE, { section: verse, lengthInBars: 1 })).code).toBe('no_roll');
  });

  it('stores a second snare with no hits as none', () => {
    const p = FINAL.chorus2!.pattern['snareDrum1']!;
    const out = setRoll(ROUTE, { section: 'chorus2', pattern: { snareDrum1: p, snareDrum2: '0'.repeat(p.length) } });
    expect(rollOf(out, 'chorus2').pattern).toEqual({ snareDrum1: p });
  });

  it('refuses what a roll cannot be', () => {
    const p = FINAL.chorus2!.pattern['snareDrum1']!;
    expect(refusal(() => setRoll(ROUTE, { section: 'chorus2', pattern: { snareDrum1: p.replace('x', 'y') } })).message).toMatch(/x.*0/u);
    expect(refusal(() => setRoll(ROUTE, { section: 'chorus2', soundId: 'nope' })).message).toContain('nope');
    expect(refusal(() => setRoll(ROUTE, { section: 'chorus2', rise: { fromVelocity: 1.2, semitones: 12, toVelocity: 1 } })).message).toContain('1.2');
    expect(refusal(() => setRoll(ROUTE, { section: 'chorus2', rise: { fromVelocity: 0.6, semitones: 2.5, toVelocity: 1 } })).message).toContain('2.5');
    // bridge2's roll ends at bar 9: it has 8 bars of room.
    expect(refusal(() => setRoll(ROUTE, { section: 'bridge2', atBar: 9, lengthInBars: 9, pattern: { snareDrum1: '0'.repeat(9 * 192) } })).message).toContain('8');
  });
});
