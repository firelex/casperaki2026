import { describe, expect, it } from 'vitest';
import {
  barsToBeats,
  barsToSeconds,
  beatsPerBar,
  formatBarBeat,
  parseBarBeat,
} from '../src/time.js';

describe('formatBarBeat', () => {
  it('emits zero as "0.0"', () => {
    expect(formatBarBeat(0)).toBe('0.0');
  });
  it('keeps a single trailing zero on integer beats', () => {
    expect(formatBarBeat(1)).toBe('1.0');
    expect(formatBarBeat(2)).toBe('2.0');
  });
  it('strips trailing zeros beyond one decimal', () => {
    expect(formatBarBeat(0.5)).toBe('0.5');
    expect(formatBarBeat(0.75)).toBe('0.75');
    expect(formatBarBeat(2.25)).toBe('2.25');
  });
});

describe('parseBarBeat round-trips formatBarBeat', () => {
  it('handles the canonical samples', () => {
    for (const v of [0, 0.5, 0.75, 1, 2.25, 3.875]) {
      expect(parseBarBeat(formatBarBeat(v))).toBeCloseTo(v, 8);
    }
  });
});

describe('time conversions', () => {
  it('beatsPerBar(ts): 4 in 4/4, 3 in 3/4 and 6/8', () => {
    expect(beatsPerBar('4/4')).toBe(4);
    expect(beatsPerBar('3/4')).toBe(3);
    expect(beatsPerBar('6/8')).toBe(3);
  });
  it('beatsPerBar throws on a missing or unknown metre', () => {
    expect(() => beatsPerBar(undefined as never)).toThrow(/unknown time signature/u);
    expect(() => beatsPerBar('2/4' as never)).toThrow(/unknown time signature "2\/4"/u);
  });
  it('barsToBeats multiplies', () => {
    expect(barsToBeats(2, '4/4')).toBe(8);
    expect(barsToBeats(2, '3/4')).toBe(6);
  });
  it('barsToSeconds at 120 bpm', () => {
    // 2 bars * 4 beats * 60/120 = 4 seconds
    expect(barsToSeconds(2, 120, '4/4')).toBeCloseTo(4, 6);
    expect(barsToSeconds(2, 120, '6/8')).toBeCloseTo(3, 6);
  });
  it('rejects non-positive bpm', () => {
    expect(() => barsToSeconds(1, 0, '4/4')).toThrow();
    expect(() => barsToSeconds(1, -1, '4/4')).toThrow();
  });
});
