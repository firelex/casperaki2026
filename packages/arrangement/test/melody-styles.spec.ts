// Melody styles (docs/superpowers/specs/2026-12-05-melody-styles-design.md).
import { MELODY_STYLES } from '@casperaki/song-schema/melody-styles';
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, generatorContext } from '../src/context.js';
import { SUNG_TYPES } from '../src/vocals/catchy/habits.js';
import { LINE_FORMS, lineForm, type LineForm, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { melodyStyleOf } from '../src/vocals/catchy/params.js';
import { loadMelodyStyles } from '../src/vocals/catchy/styles.js';

/** Four lines of five notes; the same letter is the same tune. */
const tune = (letters: string): MelodyNote[] =>
  [...letters].flatMap((l, i) => [0, 1, 2, 3, 4].map((k) => ({ start: i * 8 + k, duration: 1, midi: 60 + ({ A: 0, B: 10, C: 20, D: 30 } as Record<string, number>)[l]! + k })));

describe('what a style is measured by', () => {
  it('tells how the lines of a melody come back', () => {
    for (const form of LINE_FORMS) expect(lineForm(tune(form)), form).toBe(form);
  });

  it('a line with its ending changed is still the same line', () => {
    const notes = tune('ABAB').map((n) => (n.start === 20 ? { ...n, midi: 70 } : n));
    expect(lineForm(notes)).toBe('ABAB' satisfies LineForm);
  });

  it('every style has its melody and lyric habits', () => {
    const styles = loadMelodyStyles();
    expect(Object.keys(styles)).toEqual([...MELODY_STYLES]);
    for (const [name, s] of Object.entries(styles)) {
      expect(Object.keys(s.sections), name).toEqual([...SUNG_TYPES]);
      expect(Object.values(s.lyrics.forms).reduce((a, b) => a + b, 0), name).toBeCloseTo(1, 1);
    }
    expect(MELODY_STYLES.map((s) => styles[s].songs)).toEqual([114, 22, 54, 12]);
  });

  it('Short and sweet has short lines, few repeats and mostly major keys', () => {
    const s = loadMelodyStyles().shortAndSweet;
    expect(s.lyrics.verse.syllables).toBeGreaterThan(7.2);
    expect(s.lyrics.verse.syllables).toBeLessThan(8.2);
    expect(s.sections.chorus.measures.pitchRepeat.mean).toBeLessThan(0.45);
    expect(s.minorShare).toBeLessThan(0.25);
  });
});

describe("a song's melody style", () => {
  const params = (genre: string, melodyStyle?: string) => freshGenerateParams({ genre, key: 'C', bpm: 120, seed: 's', params: melodyStyle ? { melodyStyle } : {} });

  it('is recorded with the song; none is the standard, Catchy hook', () => {
    expect(melodyStyleOf(generatorContext(params('brightPop')))).toBeUndefined();
    for (const style of MELODY_STYLES) expect(melodyStyleOf(generatorContext(params('brightPop', style)))).toBe(style);
  });

  it('an unknown one is refused, and so is any for Casperaki Techno, which keeps its older melodies', () => {
    expect(() => params('brightPop', 'beatles')).toThrow(/melody style.*beatles/u);
    expect(() => params('casperakiTechno', 'smoothFlow')).toThrow(/melody style.*Techno/u);
  });
});
