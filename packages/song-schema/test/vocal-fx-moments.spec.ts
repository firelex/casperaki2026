// The melody rules, extents and gap params of the two effects of the alternatives plan
// (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md): syllableDelay (the delay throw's echoes on the line's
// last word's last note) and reverbBloom (a wet-only big reverb rising over some words, its tail faded to silence
// before the next sung note).
import { describe, expect, it } from 'vitest';

import type { Song } from '../src/index.js';
import type { SungNote } from '../src/sung-melody.js';
import {
  DELAY_BEATS,
  extent,
  fixedMoment,
  gapParams,
  linesOf,
  melodyCheck,
  melodyRules,
  momentsOnWords,
  momentWords,
  ONSET_SLACK_SEC,
  REVERB_BLOOM_MIN_TAIL_SEC,
  type Candidate,
} from '../src/vocal-fx-moments.js';

const BPM = 120; // a beat is 0.5 s

const n = (start: number, duration: number, word: string, midi = 64): SungNote => ({ start, duration, midi, word, phonemes: ['ah'] }) as SungNote;

function song(sections: { name: string; bars: number; notes?: SungNote[] }[]): Song {
  const sungMelody: Record<string, SungNote[]> = {};
  for (const s of sections) if (s.notes) sungMelody[s.name] = s.notes;
  return {
    bpm: BPM,
    songStructure: sections.map((s) => ({ name: s.name, bars: Array.from({ length: s.bars }, () => ({})) })),
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody } } },
  } as unknown as Song;
}

// verse1 (16 beats):
//   line 0 "Away" (A- Way), written end 2, sung on to 3 (its coda); the next line at 8: 5 beats of gap.
//   line 1 "Casper Pop Now", written end 11, sung on to 12; the next line at 13: 1 beat of gap.
//   line 2 "Falling" (Fall- Ing), written end 14.5, sung on to 15.5; the section ends at 16: half a beat of gap.
// chorus1 (4 beats): "Baby" (Ba- By), its last note 0.1 beat (0.05 s) ending on the section end, the bridge singing on
//   its first beat (no coda).
const s = song([
  { name: 'verse1', bars: 4, notes: [n(0, 1, 'A-'), n(1, 1, 'Way'), n(8, 1, 'Casper'), n(9, 1, 'Pop'), n(10, 1, 'Now'), n(13, 1, 'Fall-'), n(14, 0.5, 'Ing')] },
  { name: 'chorus1', bars: 1, notes: [n(3, 0.9, 'Ba-'), n(3.9, 0.1, 'By')] },
  { name: 'bridge', bars: 1, notes: [n(0, 1, 'Oh')] },
]);
const lines = linesOf(s);

const cand = (over: Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'lastNote' | 'effect'>): Candidate => ({ reason: 'test', source: 'melody', strength: 1, ...over });
const sd = (segment: string, line: number, firstNote: number, lastNote = firstNote) => cand({ segment, line, firstNote, lastNote, effect: 'syllableDelay' });
const bloom = (line: number, firstNote: number, lastNote: number) => cand({ segment: 'verse1', line, firstNote, lastNote, effect: 'reverbBloom' });

describe('the fixture', () => {
  it('has the lines, sung ends and gaps the rules below assume', () => {
    expect(lines.map((l) => [l.segment, l.index, l.text, l.sungEnds])).toEqual([
      ['verse1', 0, 'Away', [1, 3]],
      ['verse1', 1, 'Casper Pop Now', [9, 10, 12]],
      ['verse1', 2, 'Falling', [14, 15.5]],
      ['chorus1', 0, 'Baby', [3.9, 4]],
      ['bridge', 0, 'Oh', [2]],
    ]);
  });
});

describe('syllableDelay: the delay throw on the line\'s last word\'s last note', () => {
  it('fits the last note of a line whose last word has 2 notes and a gap after it, with no warning', () => {
    expect(melodyCheck(sd('verse1', 0, 1), lines, BPM)).toEqual({ refusal: null, warnings: [] });
  });
  it('covers exactly the line\'s last note: the whole word, or another note, is refused (hard)', () => {
    expect(melodyRules(sd('verse1', 0, 0, 1), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/last note of a line/u) }]);
    expect(melodyRules(sd('verse1', 0, 0), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/last note of a line/u) }]);
  });
  it('is refused on a one-syllable last word (the whole-word delay throw is for it)', () => {
    expect(melodyRules(sd('verse1', 1, 2), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/2 notes.*delay throw/u) }]);
  });
  it('on a last note sung shorter than the onset slack: refused by the hard rule (Review Focus 5)', () => {
    const r = melodyRules(sd('chorus1', 0, 1), lines, BPM);
    expect(r.at(-1)).toEqual({ hard: true, why: expect.stringMatching(new RegExp(`${ONSET_SLACK_SEC.toFixed(2)} s`, 'u')) });
    expect(r.at(-1)!.why).toMatch(/0\.050 s/u);
  });
  it('the delay throw\'s gap rule (a beat, of taste), and a hard one: its first echo must end by the gap\'s end', () => {
    expect(melodyRules(sd('verse1', 2, 1), lines, BPM)).toEqual([
      { hard: false, why: expect.stringMatching(/gap of at least 1 beat/u) },
      { hard: true, why: expect.stringMatching(new RegExp(`first echo.*${DELAY_BEATS} beats`, 'u')) },
    ]);
  });
  it('its words are the whole last word; its gap param is the gap\'s end; its extent ends with the last echo that fits the gap', () => {
    expect(momentWords(sd('verse1', 0, 1), lines)).toBe('Away');
    expect(gapParams(sd('verse1', 0, 1), lines)).toEqual({ gapEnd: 8 });
    // sung end 3, gap end 8: all 4 echoes (each DELAY_BEATS later) end by then
    expect(extent(sd('verse1', 0, 1), lines, BPM)).toEqual([1, 3 + 4 * DELAY_BEATS]);
  });
  it('is found again on its words (a kept one), on the last note', () => {
    expect(momentsOnWords('verse1', 'syllableDelay', 'Away', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[0, 1, 1]]);
    expect(fixedMoment({ id: 'x', segment: 'verse1', effect: 'syllableDelay', words: 'Away', startSec: 0.5 - 0.03 + 0.006 }, lines, BPM)).toMatchObject({ line: 0, firstNote: 1, lastNote: 1 });
  });
});

describe('reverbBloom: a big wet reverb over some words', () => {
  it('fits whole words with room after them for its tail, with no warning', () => {
    expect(melodyCheck(bloom(1, 1, 2), lines, BPM)).toEqual({ refusal: null, warnings: [] });
    expect(melodyCheck(bloom(1, 0, 2), lines, BPM)).toEqual({ refusal: null, warnings: [] });
    expect(melodyCheck(bloom(0, 0, 1), lines, BPM)).toEqual({ refusal: null, warnings: [] });
  });
  it('covers whole words: part of a word is refused (hard)', () => {
    expect(melodyRules(bloom(0, 1, 1), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/whole words/u) }]);
  });
  it('words sung straight into the next one leave its tail no room: refused (hard)', () => {
    expect(melodyRules(bloom(1, 0, 1), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(new RegExp(`${REVERB_BLOOM_MIN_TAIL_SEC} s`, 'u')) }]);
  });
  it('its extent: its words, then the tail to REVERB_THROW_OVERHANG_SEC past the sung end, or the gap\'s end when sooner', () => {
    // "Pop Now": from beat 9, sung end 12, the next note at 13 (sooner than 12 + 4 beats)
    expect(extent(bloom(1, 1, 2), lines, BPM)).toEqual([9, 13]);
    expect(extent(bloom(1, 1, 2), lines, BPM, true)).toEqual([9, 13]);
    // "Away": sung end 3, the next note at 8: the tail is the 2 s overhang (4 beats)
    expect(extent(bloom(0, 0, 1), lines, BPM)).toEqual([0, 7]);
    expect(gapParams(bloom(1, 1, 2), lines)).toEqual({ gapEnd: 13 });
  });
  it('its words are the words it covers, and are found again on them', () => {
    expect(momentWords(bloom(1, 0, 1), lines)).toBe('Casper Pop');
    expect(momentsOnWords('verse1', 'reverbBloom', 'Casper Pop', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[1, 0, 1]]);
    expect(momentsOnWords('verse1', 'reverbBloom', 'Pop Now', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[1, 1, 2]]);
  });
});
