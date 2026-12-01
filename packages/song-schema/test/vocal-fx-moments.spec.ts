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
    expect(momentsOnWords('verse1', false, 'syllableDelay', 'Away', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[0, 1, 1]]);
    expect(fixedMoment({ id: 'x', segment: 'verse1', rap: false, effect: 'syllableDelay', words: 'Away', startSec: 0.5 - 0.03 + 0.006 }, lines, BPM)).toMatchObject({ line: 0, firstNote: 1, lastNote: 1 });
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
    expect(momentsOnWords('verse1', false, 'reverbBloom', 'Casper Pop', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[1, 0, 1]]);
    expect(momentsOnWords('verse1', false, 'reverbBloom', 'Pop Now', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[1, 1, 2]]);
  });
});

describe('pingPongStutter: the lead-in stutter\'s slices bounced hard left and right (Task P)', () => {
  /** verse1 (8 beats) "So" at 0, then "Far" at `at` (1 beat, sung on a beat past its written end); chorus1 "Here We
   *  Go" from its beat 0, "Beautiful" (three syllables) at 4.25, off the half-beat grid, and "Now" at 7.5. */
  const across = (at: number, bpm = BPM) => {
    const t = song([
      { name: 'verse1', bars: 2, notes: [n(0, 1, 'So'), n(at, 1, 'Far')] },
      { name: 'chorus1', bars: 3, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), n(4.25, 0.25, 'Beau-'), n(4.5, 0.25, 'Ti-'), n(4.75, 0.25, 'Ful'), n(7.5, 0.1, 'Now')] },
    ]);
    return { ...t, bpm } as Song;
  };
  /** Every one-word and two-word span of every line, as a candidate of `effect`. */
  const spans = (ls: ReturnType<typeof linesOf>, effect: Candidate['effect']) =>
    ls.flatMap((l) => l.notes.flatMap((_, i) => [i, i + 1].filter((j) => j < l.notes.length).map((j) => cand({ segment: l.segment, line: l.index, firstNote: i, lastNote: j, effect }))));
  const asLeadIn = (rules: { why: string; hard: boolean }[]) => rules.map((r) => ({ ...r, why: r.why.replaceAll('a ping-pong stutter', 'a lead-in stutter').replace('pingPongStutter', 'stutter') }));

  it('passes and fails exactly the lead-in stutter\'s rules, its beat in the section before included', () => {
    for (const at of [4.5, 5, 6]) {
      const ls = linesOf(across(at));
      const ping = spans(ls, 'pingPongStutter');
      const lead = spans(ls, 'stutter');
      expect(ping.map((c) => asLeadIn(melodyRules(c, ls, BPM)))).toEqual(lead.map((c) => melodyRules(c, ls, BPM)));
      for (const [i, c] of ping.entries()) expect(extent(c, ls, BPM)).toEqual(extent(lead[i]!, ls, BPM));
    }
    // fires on the chorus's first word when the verse's sung end leaves a beat plus the onset slack (Far 4.5, sung to 6.5)
    const fits = linesOf(across(4.5));
    const here = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'pingPongStutter' });
    expect(melodyCheck(here, fits, BPM)).toEqual({ refusal: null, warnings: [] });
    // not when the sung extension reaches into that beat (Far 5, sung to 7): a rule of taste, naming the section before
    expect(melodyRules(here, linesOf(across(5)), BPM)).toEqual([{ hard: false, why: expect.stringMatching(/^a ping-pong stutter needs a beat plus 0.11 s without singing before the word.*\(in the section before\)$/u) }]);
    // the song's first word leaves no beat before the song starts: hard
    const so = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'pingPongStutter' });
    expect(melodyRules(so, fits, BPM).at(-1)).toEqual({ hard: true, why: expect.stringMatching(/^a ping-pong stutter fills the beat before the word.*before the song starts$/u) });
    // its extent: the beat and the onset slack before its word, across the section start
    expect(extent(here, fits, BPM)).toEqual([8 - 1 - (ONSET_SLACK_SEC * BPM) / 60, 9]);
  });

  it('has no tempo limit of its own: its slices are a 1/16 note long, whatever the tempo (the lead-in stutter\'s 0.06 s slice has one)', () => {
    const ls = linesOf(across(4.5, 300));
    const here = (effect: Candidate['effect']) => cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect });
    expect(melodyRules(here('stutter'), ls, 300).at(-1)!.hard).toBe(true);
    expect(melodyRules(here('pingPongStutter'), ls, 300).filter((r) => r.hard)).toEqual([]);
  });

  it('warns on a word sung shorter than its own slice, a 1/16 note plus the late onset (not the lead-in stutter\'s 0.06 s)', () => {
    // "Now" 0.3 beats (0.15 s) between "Go" and "Here": long enough for a 0.06 s slice, not for a 0.125 s one
    const ls = linesOf(song([{ name: 'verse1', bars: 2, notes: [n(1, 1, 'Go'), n(2, 0.3, 'Now'), n(2.3, 1, 'Here')] }]));
    const now = (effect: Candidate['effect']) => melodyRules(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect }), ls, BPM).map((r) => r.why);
    expect(now('stutter').filter((w) => /sung for at least/u.test(w))).toEqual([]);
    expect(now('pingPongStutter').filter((w) => /sung for at least/u.test(w))).toEqual(['a ping-pong stutter needs a word sung for at least 0.175 s, its slice of a 1/16 note']);
  });

  it('is found again on its word, a beat before it (a kept one)', () => {
    const ls = linesOf(across(4.5));
    expect(momentsOnWords('chorus1', false, 'pingPongStutter', 'Here', ls, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[0, 0, 0]]);
    // its patch starts a beat before "Here" (chorus1's beat 0): -0.5 s, less the onset lead, plus the take's delay
    expect(fixedMoment({ id: 'x', segment: 'chorus1', rap: false, effect: 'pingPongStutter', words: 'Here', startSec: -0.5 - 0.03 + 0.006 }, ls, BPM)).toMatchObject({ line: 0, firstNote: 0, lastNote: 0 });
  });
});
