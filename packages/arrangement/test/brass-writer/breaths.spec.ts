// The brass writer's breaths and phrase positions (docs/superpowers/specs/2026-12-09-brass-writer-design.md): the
// owner's "think of it as bar 4 and bar 8 – those could have a slide or a longer stab. And in the rest (say 2 and 6)
// it's shorter".
import { describe, expect, it } from 'vitest';

import { breaths, phrasePlace } from '../../src/arrangement-polish/brass-writer/breaths.js';
import type { VocalBar } from '../../src/vocals/types.js';

/** A lead of `bars` bars sung over the given [start, end] beat spans (from the section's start). */
const lead = (bars: number, spans: [number, number][]): VocalBar[] => {
  const out: VocalBar[] = Array.from({ length: bars }, () => ({ notes: {} }) as VocalBar);
  for (const [s, e] of spans) {
    const b = Math.floor(s / 4);
    const at = s - b * 4;
    (out[b]!.notes as Record<string, unknown[]>)[at === 0 ? '0.0' : String(at)] = [{ type: 'vocalNote', note: 60, duration: e - s, fullWord: 'la' }];
  }
  return out;
};

describe('phrase places', () => {
  it('bars 4 and 8 of an 8-bar section end a phrase; the others are its middle', () => {
    expect(Array.from({ length: 8 }, (_, b) => phrasePlace(b, 8))).toEqual(['middle', 'middle', 'middle', 'end', 'middle', 'middle', 'middle', 'end']);
  });
  it("a section's last bar ends a phrase whatever its length", () => {
    expect(Array.from({ length: 6 }, (_, b) => phrasePlace(b, 6))).toEqual(['middle', 'middle', 'middle', 'end', 'middle', 'end']);
    expect([phrasePlace(0, 2), phrasePlace(1, 2)]).toEqual(['middle', 'end']);
  });
});

describe('breaths', () => {
  it('a breath in bar 2 is the middle, one in bar 4 a phrase end', () => {
    // lines end on beat 2 of bars 2 and 4 (indexes 1 and 3) and start again on the next bar's downbeat
    const out = breaths(lead(5, [[0, 6], [8, 14], [16, 18]]), 5, '4/4');
    expect(out.slice(0, 2).map((b) => [b.at, b.room, b.place])).toEqual([[6, 2, 'middle'], [14, 2, 'end']]);
  });

  it('a line ending just before the phrase-end bar, with room into it, is answered as the phrase end', () => {
    // ends 10.5 (bar 3, index 2), next line at 13.5: the answer at 11 reaches beat 2 of bar 4
    expect(breaths(lead(4, [[0, 10.5], [13.5, 16]]), 4, '4/4').map((b) => [b.at, b.place])).toEqual([[11, 'end']]);
    // ends 11.5: answered on bar 4's downbeat
    expect(breaths(lead(4, [[0, 11.5], [14, 16]]), 4, '4/4').map((b) => [b.at, b.place])).toEqual([[12, 'end']]);
    // ends 10.5 but the next line starts at 12.5: no room into bar 4, a middle breath
    expect(breaths(lead(4, [[0, 10.5], [12.5, 16]]), 4, '4/4').map((b) => [b.at, b.place])).toEqual([[11, 'middle']]);
  });

  it('a breath carries its gap', () => {
    expect(breaths(lead(3, [[0, 3], [8, 12]]), 3, '4/4').map((b) => [b.at, b.room, b.gap])).toEqual([[3, 5, 5]]);
  });

  it('a dense lead with only short gaps has no breaths', () => {
    expect(breaths(lead(2, [[0, 1.5], [2, 3.5], [4, 5.5], [6, 8]]), 2, '4/4')).toEqual([]);
  });

  it('nothing sung, no breaths', () => {
    expect(breaths(lead(2, []), 2, '4/4')).toEqual([]);
  });
});
