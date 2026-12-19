// A real song's pickup kept (owner 2026-12-13: "Keep them"): a line that opens a section may start up to two beats
// before it, where the rhythm it is cut from has a pickup there and the line opens on a weak syllable.
import { describe, expect, it } from 'vitest';

import type { Precedent } from '../src/vocals/precedents.js';
import { recutBars, recutRhythm } from '../src/vocals/recut.js';
import { lyricLines } from '../src/vocals/lyric-lines.js';

/** A rhythm precedent from [beat, duration] notes, its section from bar `from` for `bars` bars (beats before bar
 *  `from` are its pickup). */
const rhythm = (notes: readonly (readonly [number, number])[], from: number, bars: number): Precedent => ({
  id: 'pickup',
  properties: { start: from, end: from + bars, useOriginal: false, useRemix: true, source: { kind: 'casperaki' } },
  melody: Object.fromEntries(notes.map(([b, d]) => [Number.isInteger(b) ? `${b}.0` : String(b), [{ note: 'c4', midi: 48, duration: d }]])),
  chords: {},
});

// a pickup of two eighths ("and the") before bar 1, then quarters
const withPickup = rhythm([[3, 0.5], [3.5, 0.5], [4, 1], [5, 1], [6, 1], [7, 1], [8, 2], [10, 2], [12, 1], [13, 1], [14, 1], [15, 1], [16, 2], [18, 2]], 1, 4);
const lines = ['and the night is young and wild', 'running through the open street'];
const phrasing = { runs: [true], sixteenths: false } as const;

describe('a section opened with a pickup', () => {
  it('keeps the rhythm\'s pickup where the song keeps pickups', () => {
    const r = recutRhythm(withPickup, lines, { bpm: 110, bars: 4, phrasing: { ...phrasing, sectionPickups: true } });
    expect(r.notes[0]!.start).toBeLessThan(0);
    expect(r.notes[0]!.start).toBeGreaterThanOrEqual(-2);
    // the lines read back as written, the pickup with the first
    const read = lyricLines(recutBars(r), '4/4');
    expect(read.map((l) => l.length)).toEqual([7, 7]);
    expect(recutBars(r)[0]!.notes[String(r.notes[0]!.start)]).toBeDefined();
  });
  it('starts on the section where the song does not keep them', () => {
    const r = recutRhythm(withPickup, lines, { bpm: 110, bars: 4, phrasing });
    expect(r.notes[0]!.start).toBeGreaterThanOrEqual(0);
  });
  it('a line opening on a stressed word takes no pickup', () => {
    const r = recutRhythm(withPickup, ['night is young and wild and free', 'running through the open street'], { bpm: 110, bars: 4, phrasing: { ...phrasing, sectionPickups: true } });
    expect(r.notes[0]!.start).toBeGreaterThanOrEqual(0);
  });
});
