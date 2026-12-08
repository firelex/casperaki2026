// Melody styles (docs/superpowers/specs/2026-12-05-melody-styles-design.md).
import { MELODY_STYLES } from '@casperaki/song-schema/melody-styles';
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, generatorContext } from '../src/context.js';
import { copiedSong } from '../src/vocals/catchy/copy-check.js';
import { SUNG_TYPES } from '../src/vocals/catchy/habits.js';
import { loadCatchyHooks, loadStyleHooks } from '../src/vocals/catchy/hooks.js';
import { LINE_FORMS, lineForm, measureMelody, precedentNotes, type LineForm, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { melodyStyleOf } from '../src/vocals/catchy/params.js';
import { loadMelodyStyles } from '../src/vocals/catchy/styles.js';
import { loadPrecedentBank } from '../src/vocals/precedents.js';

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
    expect(MELODY_STYLES.map((s) => styles[s].songs)).toEqual([114, 22, 54, 12, 28]);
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

describe("the styles' own melodies", () => {
  const own = MELODY_STYLES.flatMap((s) => loadStyleHooks(s));

  it('60 for each style: 30 choruses and 10 each of the others; Schlager has 40 verses (owner 2026-12-08)', () => {
    for (const style of MELODY_STYLES) {
      const count = (type: string) => loadStyleHooks(style).filter((h) => h.properties.type === type).length;
      expect(['Chorus', 'Verse', 'Pre-chorus', 'Bridge'].map(count), style).toEqual([30, style === 'schlager' ? 40 : 10, 10, 10]);
      expect(loadStyleHooks(style).every((h) => String(h.id).startsWith(`style-${style}-`))).toBe(true);
    }
  });

  it('the choruses are as busy, as repetitive and as wide as the style', () => {
    for (const style of MELODY_STYLES) {
      const choruses = loadStyleHooks(style).filter((h) => h.properties.type === 'Chorus').map((h) => measureMelody(precedentNotes(h).notes, 8));
      for (const m of ['notesPerBar', 'pitchRepeat', 'sameNote', 'range'] as const) {
        const { mean, sd } = loadMelodyStyles()[style].sections.chorus.measures[m];
        const average = choruses.reduce((a, c) => a + c[m], 0) / choruses.length;
        expect(Math.abs(average - mean), `${style} ${m}: ${average}, not ${mean}`).toBeLessThanOrEqual(sd / 2);
      }
    }
  });

  it('none copies a known song, or shares a name or melody with another hook', () => {
    expect(own.filter((h) => copiedSong(precedentNotes(h).notes) !== undefined).map((h) => h.id)).toEqual([]);
    const all = [...loadPrecedentBank('hooks'), ...loadCatchyHooks(), ...own];
    expect(new Set(all.map((h) => JSON.stringify(h.melody))).size).toBe(all.length);
    expect(new Set(all.map((h) => h.properties.name)).size).toBe(all.length);
  });
});
