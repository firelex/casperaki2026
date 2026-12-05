// Where lines end (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md).
import { MELODY_STYLES } from '@casperaki/song-schema/melody-styles';
import { describe, expect, it } from 'vitest';

import { ENDING_KINDS, loadEndings } from '../src/vocals/catchy/endings.js';
import { SUNG_TYPES } from '../src/vocals/catchy/habits.js';
import { endingOf, lineEndings } from '../src/vocals/catchy/measure.js';

const C = { root: 0, intervals: [4, 7] };

describe('a line ending', () => {
  it('is read against its chord and its key', () => {
    expect(endingOf(64, C, 0)).toEqual({ kind: 'third', degree: '3' });
    expect(endingOf(66, C, 0)).toEqual({ kind: 'outside', degree: 'chromatic' });
    expect(endingOf(74, { root: 7, intervals: [4, 7, 10] }, 0)).toEqual({ kind: 'fifth', degree: '2' });
    expect(endingOf(65, { root: 7, intervals: [4, 7, 10] }, 0)).toEqual({ kind: 'otherChord', degree: '4' });
    // A minor (the chord is A minor's third, C minor) is read in C major.
    expect(endingOf(60, { root: 0, intervals: [3, 7] }, 0)).toEqual({ kind: 'root', degree: '1' });
    expect(endingOf(69, { root: 9, intervals: [3, 7] }, 0)).toEqual({ kind: 'root', degree: '6' });
  });
});

describe('where a line ends', () => {
  it('is its last note before a breath, or its longest note without one', () => {
    const n = (start: number, duration: number, midi: number) => ({ start, duration, midi });
    // Line 1 breathes after its third note (a pickup into line 2 follows); line 2 has no breath until the section ends.
    const notes = [n(0, 1, 60), n(1, 1, 62), n(2, 2, 64), n(4.5, 0.5, 65), n(7.5, 0.5, 67), n(8, 1, 67), n(9, 3, 69), n(12, 4, 71)];
    expect(lineEndings(notes, 4).map((e) => [e.line, e.note.midi])).toEqual([[0, 65], [1, 71]]);
    // The section's last line: a pickup into the next section is not its ending.
    expect(lineEndings([n(0, 4, 60), n(8, 3, 64), n(11.5, 0.5, 67)], 3).map((e) => e.note.midi)).toEqual([60, 64]);
    expect(lineEndings([n(0, 1, 60), n(1, 3, 62), n(4, 1, 64), n(5, 2.5, 65), n(7.5, 0.5, 67), n(8, 2, 60)], 4).map((e) => e.note.midi)).toEqual([62, 60]);
  });
});

describe('the measured endings', () => {
  it('cover every style and section type, as shares, from enough lines', () => {
    const endings = loadEndings();
    for (const style of ['catchyHook', ...MELODY_STYLES] as const) {
      for (const type of SUNG_TYPES) {
        const e = endings[style][type];
        for (const lines of [e.last, e.other]) {
          expect(Object.values(lines.kind).reduce((a, x) => a + x, 0)).toBeCloseTo(1, 9);
          expect(Object.values(lines.degree).reduce((a, x) => a + x, 0)).toBeCloseTo(1, 9);
          expect(Object.keys(lines.kind)).toEqual([...ENDING_KINDS]);
        }
        if (type === 'bridge') expect(e.from).toBe('all');
        if (e.from === 'own') expect(e.n).toBeGreaterThanOrEqual(40);
      }
    }
  });
});
