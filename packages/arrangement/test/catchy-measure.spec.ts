// What a melody is like, in numbers, and each genre's habits (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).
import { readFileSync } from 'node:fs';

import { GenreSchema } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { habitGroup, habitsOf, loadHabits } from '../src/vocals/catchy/habits.js';
import { COMMON_TIME_GRID, measureStress, measureMelody, metreGrid, notesByLineOn } from '../src/vocals/catchy/measure.js';

const n = (start: number, midi: number, duration = 1) => ({ start, duration, midi });

describe('measureMelody', () => {
  it('a line repeated after another line counts as a full repeat', () => {
    const line = (at: number) => [n(at, 60), n(at + 1, 62), n(at + 2, 64)];
    const m = measureMelody([...line(0), n(8, 67), n(12, 65), ...line(16), n(24, 60)], 8);
    expect(m.rhythmRepeat).toBe(1);
    expect(m.pitchRepeat).toBe(1);
  });

  it('line starts add up to 1 and tell a pickup from a late start', () => {
    const m = measureMelody([n(0, 60), n(7.5, 62, 0.5), n(8, 64), n(17, 60)], 6);
    expect([m.startOn, m.startBefore, m.startAfter].map((x) => Number(x.toFixed(2)))).toEqual([0.33, 0.33, 0.33]);
  });

  it('intervals inside lines only, and the rest at line ends', () => {
    // steps 60→62 (a step), 62→62 (the same note); 62→74 crosses into the next line and does not count
    const m = measureMelody([n(0, 60), n(1, 62), n(2, 62, 2), n(8, 74, 8)], 4);
    expect(m.step).toBe(0.5);
    expect(m.sameNote).toBe(0.5);
    expect(m.lineRest).toBe(2);
    expect(m.range).toBe(14);
  });
});

describe('habits', () => {
  it('every sung genre has habits for every section type; techno has none', () => {
    for (const g of [...GenreSchema.options, 'casperakiPop', 'casperakiPopBubblegum', 'casperakiPopCandidate', 'casperakiDanceExtended']) {
      for (const t of ['verse', 'preChorus', 'chorus', 'bridge'] as const) expect(habitsOf(g, t).notesPerBar.mean, `${g} ${t}`).toBeGreaterThan(1);
    }
    expect(() => habitGroup('casperakiTechno')).toThrow(/casperakiTechno/);
  });
});

describe('recordings.json', () => {
  it('holds numbers only: no notes, no words', () => {
    const songs = JSON.parse(readFileSync(new URL('../scripts/melody-reference/recordings.json', import.meta.url), 'utf8')) as { sections: object[] }[];
    expect(songs).toHaveLength(8);
    for (const s of songs) {
      expect(Object.keys(s).sort()).toEqual(['group', 'sections', 'song']);
      for (const sec of s.sections) expect(Object.keys(sec).sort()).toEqual(['measures', 'repeatedLines', 'stress', 'syllablesPerLine', 'type']);
    }
  });

  it('Sheeran and Guetta verses and choruses take their rhythm from their own songs', () => {
    for (const g of ['sheeran', 'guetta'] as const) for (const t of ['verse', 'chorus'] as const) expect(loadHabits()[g].sections[t].from).toEqual(['pitch: the drLuke bank']);
  });
});

describe('where the stresses fall', () => {
  const q = (start: number, duration = 1) => ({ start, duration, midi: 60 });
  it('a run-up before the bar belongs to the line it leads into', () => {
    // Line 1 starts on its beat; line 2 starts with two eighths before it.
    const notes = [q(0), q(1), q(2), q(3), q(7, 0.5), q(7.5, 0.5), q(8), q(9), q(10), q(11)];
    expect(measureStress(notes, 4)).toMatchObject({ syllables: 5, runUp: 0.5 });
  });
  it('two lines with the same stressed beats match', () => {
    expect(measureStress([q(0), q(1), q(2), q(8), q(9), q(10)], 4).neighbours).toBe(1);
  });
  it('every group has stress habits for verse and chorus', () => {
    for (const g of Object.values(loadHabits())) for (const t of ['verse', 'chorus'] as const) expect(g.stress[t].syllables).toBeGreaterThan(4);
  });
});

describe('a pickup is at most a bar of the grid\'s metre (final fix wave 2026-12-20)', () => {
  it('a 3/4 or 6/8 note more than a bar before the section is refused; one within the bar is the first line\'s', () => {
    for (const ts of ['3/4', '6/8'] as const) {
      const grid = metreGrid(ts, 4);
      expect(() => notesByLineOn(grid, [{ start: -3.5, duration: 0.5, midi: 60 }], 4)).toThrow(/outside the 4-bar melody/u);
      expect(notesByLineOn(grid, [{ start: -2.5, duration: 0.5, midi: 60 }], 4)[0]).toHaveLength(1);
    }
    expect(notesByLineOn(COMMON_TIME_GRID, [{ start: -3.5, duration: 0.5, midi: 60 }], 4)[0]).toHaveLength(1);
  });
});
