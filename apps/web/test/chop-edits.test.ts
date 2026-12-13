// Muting or deleting single vocal chops (docs/superpowers/specs/2026-12-13-chop-by-chop-design.md; owner 2026-12-13:
// "a separate chop track where I can remove or mute individual chops").
import { describe, expect, it } from 'vitest';
import type { ChopOptions } from '@casperaki/song-schema';

import { carryChopEdits, chopEdit } from '../src/editor/sequencer/chopEdits';
import { chopOverlaps } from '@casperaki/song-schema/schemas';

const base: ChopOptions = { pick: [0, 1], variation: 0, stutter: true, blips: 'some', lowpassHz: null, delay: null, gapsOnly: false };

describe('single chops changed', () => {
  it('mute, unmute and delete change the options the chops are cut again with', () => {
    const muted = chopEdit(base, ['chorus1:0:3'], 'mute');
    expect(muted.muted).toEqual(['chorus1:0:3']);
    expect(chopEdit(muted, ['chorus1:0:3'], 'unmute').muted).toEqual([]);
    const gone = chopEdit(muted, ['chorus1:0:3'], 'delete');
    expect(gone.removed).toEqual(['chorus1:0:3']);
    expect(gone.muted).toEqual([]);
    expect(chopEdit(muted, ['chorus1:0:3'], 'mute').muted).toEqual(['chorus1:0:3']);
  });
  it('several chops at once (one cut, one undo)', () => {
    const both = chopEdit(base, ['chorus1:0:1', 'chorus1:0:2'], 'mute');
    expect(both.muted).toEqual(['chorus1:0:1', 'chorus1:0:2']);
    expect(chopEdit(both, ['chorus1:0:2', 'chorus1:1:0'], 'delete')).toMatchObject({ muted: ['chorus1:0:1'], removed: ['chorus1:0:2', 'chorus1:1:0'] });
  });
  it('no chop named is a mistake', () => {
    expect(() => chopEdit(base, [], 'mute')).toThrow();
  });
});

describe("a chop running into the next word or cut clean (owner 2026-12-13: the overlap 'was actually quite nice'; 'switch this individually on each chop')", () => {
  it('the section setting: on for Every beat and Every 1 + 3, off for the Riff, unless chosen', () => {
    expect(chopOverlaps({ ...base, rhythm: 'beats' }, 'c:0:0')).toBe(true);
    expect(chopOverlaps({ ...base, rhythm: 'halves' }, 'c:0:0')).toBe(true);
    expect(chopOverlaps({ ...base, rhythm: 'riff' }, 'c:0:0')).toBe(false);
    expect(chopOverlaps(base, 'c:0:0')).toBe(false);
    expect(chopOverlaps({ ...base, rhythm: 'riff', overlap: true }, 'c:0:0')).toBe(true);
  });
  it('a single chop switched the other way, and back', () => {
    const o = { ...base, rhythm: 'beats' as const };
    const clean = chopEdit(o, ['c:0:1'], 'clean');
    expect(clean.overlapFlip).toEqual(['c:0:1']);
    expect(chopOverlaps(clean, 'c:0:1')).toBe(false);
    expect(chopOverlaps(clean, 'c:0:0')).toBe(true);
    expect(chopEdit(clean, ['c:0:1'], 'overlap').overlapFlip).toEqual([]);
    expect(chopEdit(clean, ['c:0:1'], 'clean').overlapFlip).toEqual(['c:0:1']);
  });
  it('Edit vocal chops… keeps single chops switched, unless the riff changed', () => {
    const was = { ...base, rhythm: 'beats' as const, overlapFlip: ['c:0:1'] };
    expect(carryChopEdits(was, { ...base, rhythm: 'beats', stutter: false }).overlapFlip).toEqual(['c:0:1']);
    expect(carryChopEdits(was, { ...base, rhythm: 'riff' }).overlapFlip).toBeUndefined();
  });
});

describe('Edit vocal chops… keeps the single chops changed', () => {
  const edited: ChopOptions = { ...base, muted: ['chorus1:0:3'], removed: ['chorus1:2:1'] };
  it('while the riff stays the same (the syllables, stutter, filter or echo may change)', () => {
    const next = carryChopEdits(edited, { ...base, stutter: false, lowpassHz: 2000, pick: [1] });
    expect(next.muted).toEqual(['chorus1:0:3']);
    expect(next.removed).toEqual(['chorus1:2:1']);
  });
  it('not when the riff changes: another riff, rhythm, notes or pitch places other chops', () => {
    for (const change of [{ variation: 1 }, { rhythm: 'beats' as const }, { notes: 'chord' as const }, { fifth: 1 as const }]) {
      const next = carryChopEdits(edited, { ...base, ...change });
      expect(next.muted, JSON.stringify(change)).toBeUndefined();
      expect(next.removed, JSON.stringify(change)).toBeUndefined();
    }
  });
  it('chops made without options: nothing to carry', () => {
    expect(carryChopEdits(undefined, base)).toEqual(base);
  });
});
