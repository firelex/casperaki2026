// Casperaki Techno's sequence (docs/74): one figure per song, following the chords, varied by section.
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { drawFigure, sequenceBars, SEQUENCE_SHAPES } from '../src/arrangement-polish/techno-lines.js';

const segment = (name: string, chords: string[]) => ({ name, bars: chords.map((c) => ({ chords: [c, c, c, c] })) }) as never;
const notesOf = (bars: { notes: Record<string, { note?: number; duration?: number }[]> }[]) =>
  bars.map((b) => Object.entries(b.notes).flatMap(([beat, es]) => es.map((e) => ({ beat: Number(beat), note: e.note!, duration: e.duration! }))));

describe('techno sequence', () => {
  for (const shape of SEQUENCE_SHAPES) {
    it(`${shape}: follows the chords, a thinner groove, the full figure in the drop`, () => {
      const figure = drawFigure(createRng(shape), shape);
      const drop = notesOf(sequenceBars(segment('bridge1', ['Fm', 'Fm', 'A#m', 'A#m']), 'bridge', figure));
      const groove = notesOf(sequenceBars(segment('verse1', ['Fm', 'Fm', 'A#m', 'A#m']), 'verse', figure));
      // F minor bars sound F-chord tones, B-flat minor bars B-flat-minor tones (pitch classes of the chord)
      const fm = new Set([5, 8, 0]);
      const bbm = new Set([10, 1, 5]);
      for (const n of drop[0]!) expect(fm.has(n.note % 12)).toBe(true);
      for (const n of drop[2]!) expect(bbm.has(n.note % 12)).toBe(true);
      const count = (bars: { beat: number }[][]) => bars.reduce((s, b) => s + b.length, 0);
      expect(count(groove)).toBeLessThan(count(drop));
      expect(count(groove)).toBeGreaterThan(0);
    });
  }

  it('the breakdown holds one chord tone a beat', () => {
    const figure = drawFigure(createRng('x'), 'rolling');
    const brk = notesOf(sequenceBars(segment('break1', ['Fm']), 'break', figure))[0]!;
    expect(brk.map((n) => n.beat)).toEqual([0, 1, 2, 3]);
    expect(brk.every((n) => n.duration === 1)).toBe(true);
  });

  it('the build rolls into the drop in its last bar', () => {
    const figure = drawFigure(createRng('x'), 'offbeat');
    const build = notesOf(sequenceBars(segment('preChorus1', ['Fm', 'Fm']), 'preChorus', figure));
    expect(build[1]!.filter((n) => n.beat >= 3).length).toBeGreaterThan(build[0]!.filter((n) => n.beat >= 3).length);
  });
});
