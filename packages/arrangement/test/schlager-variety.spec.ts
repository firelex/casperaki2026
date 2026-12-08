// Schlager variety (owner 2026-12-08: "Clearly each song sounds different - what do they do that allows them to keep
// variety that we don't?"): the bank's own shapes, a register and lift drawn per song, leaps, motifs and contours drawn
// per section, endings by scale degree, each song's own bar rhythms, and a new melody that is a new tune.
// src/vocals/catchy/schlager-variety.ts

import { describe, expect, it } from 'vitest';
import { createRng } from '@casperaki/music-theory';

import { freshGenerateParams, generatorParams, newMelody, orchestrate } from '../src/index.js';
import { freshParamsOfGenre } from '../src/context.js';
import { canonicalStringifySong } from '@casperaki/song-schema';
import { repairMelody } from '../src/vocals/catchy/repair.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import {
  CHORUS_MEAN,
  contourOf,
  drawEndingDegrees,
  drawLiftUnder,
  drawRegister,
  drawShapeTargets,
  firstLineDistance,
  hasSchlagerVariety,
  lineSyllables,
  MOVED_REGISTER,
  NEW_CONTOUR_DISTANCE,
  SCHLAGER_VARIETY_PARAM,
  shapeMeasures,
  shapeVarietyCost,
  songCells,
  VERSE_MEAN,
  verseCeiling,
} from '../src/vocals/catchy/schlager-variety.js';

const notes = (pitches: readonly number[], length = 1) => pitches.map((midi, i) => ({ start: i * length, duration: length, midi }));

describe('which songs get the Schlager variety', () => {
  it('fresh Schlager songs carry the mark; other genres do not', () => {
    expect(freshParamsOfGenre({ genre: 'schlager', key: 'C', bpm: 120, seed: 's' }).params?.[SCHLAGER_VARIETY_PARAM]).toBe(true);
    for (const genre of ['brightPop', 'edm', 'latin', 'ballad', 'rock']) expect(freshParamsOfGenre({ genre, key: 'C', bpm: 120, seed: 's' }).params?.[SCHLAGER_VARIETY_PARAM], genre).toBeUndefined();
    const fresh = freshParamsOfGenre({ genre: 'schlager', key: 'C', bpm: 120, seed: 's' });
    const { [SCHLAGER_VARIETY_PARAM]: _, ...older } = fresh.params!;
    expect(hasSchlagerVariety({ params: { ...fresh, params: older }, recipeGenre: 'schlager' })).toBe(false);
  });

  it('a fresh Schlager song regenerates exactly as made (its chosen melodies are stored)', () => {
    const song = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'G', bpm: 124, seed: 'variety-regen' }));
    expect(canonicalStringifySong(orchestrate(generatorParams(song)), 2)).toBe(canonicalStringifySong(song, 2));
  });
});

describe('2: register and lift, per song', () => {
  it('draws the lift at the bank\'s rates (a quarter level or lower, half +3 to +6, a quarter +7 or more), always singable', () => {
    const rng = createRng('lifts');
    const draws = Array.from({ length: 4000 }, () => drawRegister(rng));
    const share = (f: (l: number) => boolean) => draws.filter((d) => f(d.lift)).length / draws.length;
    expect(share((l) => l <= 1)).toBeCloseTo(0.25, 1);
    expect(share((l) => l >= 3 && l <= 6)).toBeCloseTo(0.5, 1);
    expect(share((l) => l >= 7)).toBeCloseTo(0.25, 1);
    for (const d of draws) {
      expect(d.chorusMean).toBeGreaterThanOrEqual(CHORUS_MEAN.min);
      expect(d.chorusMean).toBeLessThanOrEqual(CHORUS_MEAN.max);
      expect(d.chorusMean - d.lift).toBeGreaterThanOrEqual(VERSE_MEAN.min);
      expect(d.chorusMean - d.lift).toBeLessThanOrEqual(VERSE_MEAN.max);
    }
  });

  it('a new verse under a sung chorus draws a lift that keeps the verse in range, and refuses when none can', () => {
    const rng = createRng('under');
    for (let i = 0; i < 300; i++) {
      const lift = drawLiftUnder(66, rng);
      expect(66 - lift).toBeGreaterThanOrEqual(VERSE_MEAN.min);
      expect(66 - lift).toBeLessThanOrEqual(VERSE_MEAN.max);
    }
    expect(() => drawLiftUnder(90, rng)).toThrow(/no lift puts a verse/u);
  });

  it('the verse\'s ceiling follows the lift, and a lift that would sing over the top is an error, not a clamp', () => {
    expect(verseCeiling(66, 4, 76)).toBe(68);
    expect(verseCeiling(66, -2, 76)).toBe(74);
    expect(() => verseCeiling(70, -4, 76)).toThrow(/over the highest note sung/u);
  });
});

describe('3: leaps, motifs and contours, per section', () => {
  it('reads a line\'s contour', () => {
    expect(contourOf(notes([64, 64, 64, 65, 64]))).toBe('flat');
    expect(contourOf(notes([60, 64, 67, 64, 60]))).toBe('arch');
    expect(contourOf(notes([67, 64, 62, 60]))).toBe('descending');
    expect(contourOf(notes([60, 64, 62, 67, 64, 69]))).toBe('zigzag');
  });

  it('measures the widest leap and the motifs that come back', () => {
    expect(shapeMeasures(notes([60, 62, 64, 72]), 1).largestLeap).toBe(8);
    expect(shapeMeasures(notes([60, 62, 64, 60, 62, 64, 60, 62]), 2).motif).toBeGreaterThan(0);
    expect(shapeMeasures(notes([60, 62, 65, 64, 69, 67, 72, 71]), 2).motif).toBe(0);
  });

  it('draws targets from the bank\'s sections, and a melody that meets them costs less', () => {
    const t = drawShapeTargets('verse', createRng('targets'));
    expect(t.largestLeap).toBeGreaterThan(0);
    const flat = notes([64, 64, 64, 64, 64, 64, 64, 64]);
    const leaping = notes([60, 64, 67, 72, 67, 64, 60, 62]);
    const wide = { largestLeap: 5, motif: 0, contours: { flat: 0, zigzag: 0, arch: 1, valley: 0, ascending: 0, descending: 0, level: 0 } };
    expect(shapeVarietyCost(leaping, 2, wide)).toBeLessThan(shapeVarietyCost(flat, 2, wide));
  });
});

describe('4: line endings by degree, and a repair that keeps the range', () => {
  it('draws each line\'s ending degree at the bank\'s shares (a Schlager verse\'s last line ends on the 3rd most often)', () => {
    const rng = createRng('degrees');
    const lasts = Array.from({ length: 3000 }, () => drawEndingDegrees('verse', 4, rng).last);
    expect(lasts.filter((d) => d === '3').length / lasts.length).toBeCloseTo(0.36, 1);
    expect(lasts.filter((d) => d === '4').length).toBe(0);
  });

  const base = { bars: 2, chordAt: () => 'C', scale: new Set([0, 2, 4, 5, 7, 9, 11]), low: 48, high: 84, repeats: [undefined] };
  it('the repair moves an inner note, or widens, before it narrows a line', () => {
    const line = notes([60, 64, 67, 69]);
    expect(repairMelody({ ...base, notes: line })!.notes.map((n) => n.midi)).toEqual([60, 64, 67, 67]);
    expect(repairMelody({ ...base, notes: line, keepRange: true })!.notes.map((n) => n.midi)).toEqual([60, 64, 67, 72]);
  });

  it('the repair ends a line on its drawn degree', () => {
    const phrasing = { tonic: 0, heldOff: [false], leaps: { offBeat: 0.5, turnBack: 0.5, jumpBack: 0.2 } };
    const line = notes([64, 65, 67, 64]);
    expect(repairMelody({ ...base, notes: line, phrasing })!.notes.at(-1)!.midi).toBe(64);
    expect(repairMelody({ ...base, notes: line, phrasing: { ...phrasing, endingDegrees: { last: '5' as const, lines: ['5' as const] } } })!.notes.at(-1)!.midi).toBe(67);
  });
});

describe('5: each song\'s own bar rhythms and line lengths', () => {
  it('draws two or three of the bank\'s bar rhythms per song, the same for the same song', () => {
    const a = songCells('song-a');
    expect(songCells('song-a')).toEqual(a);
    expect(a.size).toBeGreaterThan(0);
    const all = Array.from({ length: 40 }, (_, i) => [...songCells(`song-${i}`)].sort().join(' '));
    expect(new Set(all).size).toBeGreaterThan(15);
  });

  it('gives each part a line length from 5 to 10, verses of one song alike, spread across songs as the bank\'s', () => {
    const one = lineSyllables('seed-1', ['verse1', 'verse2', 'chorus']);
    expect(one['verse1']).toBe(one['verse2']);
    const verses = Array.from({ length: 300 }, (_, i) => lineSyllables(`seed-${i}`, ['verse'])['verse']!);
    for (const n of verses) {
      expect(n).toBeGreaterThanOrEqual(5);
      expect(n).toBeLessThanOrEqual(10);
    }
    const mean = verses.reduce((a, n) => a + n, 0) / verses.length;
    const sd = Math.sqrt(verses.reduce((a, n) => a + (n - mean) ** 2, 0) / verses.length);
    expect(sd).toBeGreaterThan(0.8);
    expect(() => lineSyllables('s', ['outro'])).toThrow(/no Schlager section type/u);
  });
});

describe('6: a new melody is a new tune', () => {
  it('measures how far apart two first lines are', () => {
    const a = notes([60, 62, 64, 65, 67, 65, 64, 62], 0.5);
    expect(firstLineDistance(a, a, 2)).toBe(0);
    expect(firstLineDistance(a, notes([67, 65, 64, 62, 60, 62, 64, 65], 0.5), 2)).toBeGreaterThan(NEW_CONTOUR_DISTANCE);
  });

  it('New melody on a fresh Schlager verse gives another shape, its first line far from the old one or its register moved', () => {
    for (const seed of ['nm-1', 'nm-2']) {
      const song = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'D', bpm: 120, seed }));
      const before = chosenMelodiesOf(generatorParams(song).params).verse!;
      const after = chosenMelodiesOf(generatorParams(newMelody(song, 'verse').song).params).verse!;
      expect(after.shape.id).not.toBe(before.shape.id);
      const mean = (ns: readonly { midi: number }[]) => ns.reduce((a, n) => a + n.midi, 0) / ns.length;
      expect(firstLineDistance(after.notes, before.notes, before.bars) >= NEW_CONTOUR_DISTANCE || Math.abs(mean(after.notes) - mean(before.notes)) >= MOVED_REGISTER).toBe(true);
    }
  });
});
