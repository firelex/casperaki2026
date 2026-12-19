import { describe, expect, it } from 'vitest';

import { barAndBeat, lyricLines, stressGetsTheLength } from '../src/index.js';
import { timingGroups } from '../src/sung-ends.js';

describe('pickups: lead notes before their section (owner 2026-12-13)', () => {
  it('a pickup is in bar 0 at a negative beat', () => {
    expect(barAndBeat(-1.5, '4/4')).toEqual({ bar: 0, beat: -1.5 });
    expect(barAndBeat(5.5, '4/4')).toEqual({ bar: 1, beat: 1.5 });
    expect(() => barAndBeat(-4.5, '4/4')).toThrow(/more than a bar before/u);
    expect(barAndBeat(4, '3/4')).toEqual({ bar: 1, beat: 1 });
    expect(barAndBeat(-3, '6/8')).toEqual({ bar: 0, beat: -3 });
    expect(() => barAndBeat(-3.5, '3/4')).toThrow(/more than a bar before/u);
  });
  it('a pickup joins the first lyric line', () => {
    const bars = [{ notes: { '-1.0': [{ type: 'vocalNote', duration: 1 }], '0.0': [{ type: 'vocalNote', duration: 1 }], '1.0': [{ type: 'vocalNote', duration: 2 }] } }];
    const lines = lyricLines(bars as never, '4/4');
    expect(lines.map((l) => l.map((s) => s.start))).toEqual([[-1, 0, 1]]);
  });
  it('a pickup is sung in the first phrase', () => {
    expect(timingGroups([{ start: -1, end: 0 }, { start: 0, end: 1 }, { start: 1, end: 3 }], '4/4')).toEqual([[0, 1, 2]]);
  });
  it('the stress rule reads a section with a pickup', () => {
    const n = (start: number, duration: number, word: string, phonemes: string[]) => ({ start, duration, midi: 60, word, phonemes });
    expect(() => stressGetsTheLength([n(-1, 1, 'If', ['ih1', 'f']), n(0, 1, 'I', ['ay1']), n(1, 2, 'call', ['k', 'ao1', 'l'])], '4/4')).not.toThrow();
  });
});
