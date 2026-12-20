// Chords per pulse (docs/superpowers/plans/2026-12-19-three-four-six-eight, task 3): a bar's `chords` has one entry
// per pulse (4 in 4/4, 3 in 3/4, 2 dotted quarters in 6/8), and every reader takes the chord of its beat by the metre.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';
import { parseSong, type Segment, type Song, type TimeSignature } from '@casperaki/song-schema';

import { generateChords } from '../src/chords/index.js';
import { freshGenerateParams, freshParamsOfGenre, generatorContext } from '../src/context.js';
import { setSectionChords, TrackEditError } from '../src/index.js';
import { emitAuthoredPatterns } from '../src/patterns/chord-tones.js';
import { generateAnsweringLine } from '../src/patterns/answering-lines.js';
import { generateSongStructure } from '../src/structure/index.js';
import { aiMelodyResultSchema } from '../src/edits/ai-melody-edit.js';

const fixture = (name: string): Song =>
  parseSong(JSON.parse(readFileSync(fileURLToPath(new URL(`../../song-schema/test/fixtures/metre/${name}`, import.meta.url)), 'utf8')));
const jig = fixture('jig-6-8.json');
const jigChorus = jig.songStructure.find((s) => s.name === 'chorus1')! as Segment;

/** The structure with chords of a ballad (or `genre`) song in `ts`, from the chord generator alone. */
function chordsIn(ts: TimeSignature, seed: string, genre = 'ballad') {
  const ctx = generatorContext(freshParamsOfGenre({ genre, key: 'C', bpm: 90, seed, ...(ts === '4/4' ? {} : { timeSignature: ts, allowAnyMetre: true }) }));
  expect(ctx.timeSignature).toBe(ts);
  return generateChords(ctx, generateSongStructure(ctx));
}

describe('chord generation by metre', () => {
  it('a ballad song generated in 3/4 has 3 chords in every bar', () => {
    for (const seed of ['w1', 'w2', 'w3']) {
      const out = chordsIn('3/4', seed);
      for (const s of out) for (const bar of s.bars) expect(bar.chords.length, `${seed} ${s.name}`).toBe(3);
    }
  });

  it('a ballad song generated in 6/8 has 2 chords in every bar', () => {
    for (const seed of ['j1', 'j2', 'j3']) {
      const out = chordsIn('6/8', seed);
      for (const s of out) for (const bar of s.bars) expect(bar.chords.length, `${seed} ${s.name}`).toBe(2);
    }
  });

  it('the 4/4 progression bar is mapped: 3/4 takes entries 0, 1, 2 and 6/8 entries 0 and 2', () => {
    // The ballad's structure is drawn the same in every metre (only its chords' count changes here).
    const common = chordsIn('4/4', 'map');
    const three = chordsIn('3/4', 'map');
    const six = chordsIn('6/8', 'map');
    common.forEach((s, i) =>
      s.bars.forEach((bar, b) => {
        expect(three[i]!.bars[b]!.chords).toEqual([bar.chords[0], bar.chords[1], bar.chords[2]]);
        expect(six[i]!.bars[b]!.chords).toEqual([bar.chords[0], bar.chords[2]]);
      }),
    );
  });
});

describe('6/8 chord changes at beat 1.5', () => {
  it('chord-tones: a note before beat 1.5 takes the first chord, one at or after it the second', () => {
    const style = { kind: 'chordTones', patterns: [{ bars: 1, timeSignature: '6/8', notes: [[0, 0, 1], [1, 0, 0.5], [1.5, 0, 1], [2.5, 0, 0.5]] }] } as const;
    const out = emitAuthoredPatterns(createRng('ct'), jigChorus, style as never, '6/8');
    const chordsAt = (bar: number) => Object.fromEntries(Object.entries(out.bars[bar]!.notes).map(([k, evs]) => [k, (evs as { chord: string }[])[0]!.chord]));
    expect(chordsAt(0)).toEqual({ '0.0': 'C', '1.0': 'C', '1.5': 'G', '2.5': 'G' });
    expect(chordsAt(1)).toEqual({ '0.0': 'D', '1.0': 'D', '1.5': 'G', '2.5': 'G' });
  });

  it('answering lines: every answer note takes the chord of its own half of the bar', () => {
    const base = generatorContext(freshGenerateParams({ genre: 'children', timeSignature: '4/4', key: 'C', bpm: 100, seed: 'answer-1' }));
    let afterChange = 0;
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const ctx = { ...base, rng: createRng(seed), timeSignature: '6/8' as const };
      const pattern = generateAnsweringLine(ctx, jigChorus, []);
      expect(pattern.bars.length).toBe(4);
      pattern.bars.forEach((bar, b) => {
        for (const [k, evs] of Object.entries(bar.notes)) {
          const beat = Number.parseFloat(k);
          expect(beat).toBeLessThan(3);
          const chord = (evs as { chord: string }[])[0]!.chord;
          expect(chord, `bar ${b} beat ${beat}`).toBe(jigChorus.bars[b]!.chords[beat < 1.5 ? 0 : 1]);
          // a note after the change in a bar whose chord changes (C to G, D to G, C to D)
          if (beat >= 1.5 && jigChorus.bars[b]!.chords[0] !== jigChorus.bars[b]!.chords[1]) afterChange++;
        }
      });
    }
    expect(afterChange).toBeGreaterThan(0);
  });
});

describe('chords given by hand, by metre', () => {
  const caught = (f: () => unknown): TrackEditError => {
    try {
      f();
    } catch (e) {
      return e as TrackEditError;
    }
    throw new Error('expected an error');
  };

  it('a 6/8 bar takes 1 or 2 chords', () => {
    const e = caught(() => setSectionChords(jig, ['verse1'], [['G', 'C', 'D'], ['G'], ['G'], ['G']]));
    expect(e).toBeInstanceOf(TrackEditError);
    expect(e.code).toBe('bad_bar');
    expect(e.message).toContain('a 6/8 bar takes 1 or 2 chords');
  });

  it('a 3/4 bar takes 1 or 3 chords', () => {
    const waltz = fixture('waltz-3-4.json');
    const e = caught(() => setSectionChords(waltz, ['verse1'], [['C', 'F'], ['C'], ['C'], ['C']]));
    expect(e.message).toContain('a 3/4 bar takes 1 or 3 chords');
  });

  it("the AI's sections need a chord per pulse of the song's metre", () => {
    const result = (perBar: number) => ({ types: ['chorus'], sections: { chorus: { chords: [Array.from({ length: perBar }, () => 'C')], vocal: [{ start: 0, duration: 1, midi: 60 }] } } });
    expect(aiMelodyResultSchema('4/4').safeParse(result(4)).success).toBe(true);
    expect(aiMelodyResultSchema('4/4').safeParse(result(3)).success).toBe(false);
    expect(aiMelodyResultSchema('3/4').safeParse(result(3)).success).toBe(true);
    expect(aiMelodyResultSchema('3/4').safeParse(result(4)).success).toBe(false);
    expect(aiMelodyResultSchema('6/8').safeParse(result(2)).success).toBe(true);
    expect(aiMelodyResultSchema('6/8').safeParse(result(3)).success).toBe(false);
  });
});
