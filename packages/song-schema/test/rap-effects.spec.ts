// The rap's own effects (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R3): the rhyme stack, the low double and the
// beat repeat, rap-only, with their rules, extents and the moments they are found again on.
import { describe, expect, it } from 'vitest';

import { RAP_TRACK, type AIArtifact, type RapWord, type Song } from '../src/index.js';
import type { SungNote } from '../src/sung-melody.js';
import {
  BEAT_REPEAT_BEATS,
  beatRepeatSpan,
  checkPlaced,
  clashWith,
  extent,
  fixedMoment,
  leadAndRapLinesOf,
  melodyCheck,
  melodyRules,
  momentsOnWords,
  momentWords,
  RAP_EFFECTS,
  RAP_ONLY_EFFECTS,
  RHYME_STACK_LATEST_SEC,
  WORLD_MIN_WORD_SEC,
  SUGGESTED_EFFECTS,
  VocalFxPlaceSchema,
  type Candidate,
  type Line,
} from '../src/vocal-fx-moments.js';

const BPM = 120; // a beat is 0.5 s
const RAP_SHA = 'a'.repeat(64);
const beats = (sec: number) => (sec * BPM) / 60;

const n = (start: number, duration: number, word: string, midi = 64): SungNote => ({ start, duration, midi, word, phonemes: ['ah'] }) as SungNote;

// verse1 (2 bars, 8 beats, 4 s), its rap take 5.5 s (the rap runs on past the section):
//   line 0: "Saw you first" 0.20-0.30, 0.36-0.44, 1.00-1.20
//   line 1: "Got weak at night" 2.02-2.10, 2.20-2.30, 3.10-3.20, 3.50-3.80 ("at" and "night" in the last half bar,
//   3.0-4.0 s)
// chorus1 (1 bar): a sung lead line "Oh" at beat 0.
const WORDS: RapWord[] = [
  { text: 'Saw', startSec: 0.2, endSec: 0.3, line: 0 },
  { text: 'you', startSec: 0.36, endSec: 0.44, line: 0 },
  { text: 'first', startSec: 1.0, endSec: 1.2, line: 0 },
  { text: 'Got', startSec: 2.02, endSec: 2.1, line: 1 },
  { text: 'weak', startSec: 2.2, endSec: 2.3, line: 1 },
  { text: 'at', startSec: 3.1, endSec: 3.2, line: 1 },
  { text: 'night', startSec: 3.5, endSec: 3.8, line: 1 },
];

const rapTake = (over: Record<string, unknown> = {}): AIArtifact =>
  ({
    id: `ace-step-conditioned:verse1:${RAP_TRACK}:aaaaaaaa`,
    kind: 'ace-step-conditioned',
    modelId: 'ace-step',
    modelVersion: 'repaint',
    conditioning: { hashes: ['f'.repeat(64)] },
    output: { uri: `vocal-take:${RAP_SHA}.ogg`, sha256: RAP_SHA, durationSeconds: 5.5 },
    attachedTo: { scope: 'segment', segment: 'verse1', instrument: RAP_TRACK },
    rapWords: WORDS,
    ...over,
  }) as unknown as AIArtifact;

function song(artifacts: AIArtifact[]): Song {
  const blank = { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} };
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: BPM,
    songStructure: [
      { name: 'verse1', bars: [{ chords: ['C'] }, { chords: ['F'] }] },
      { name: 'chorus1', bars: [{ chords: ['G'] }] },
    ],
    arrangement: { verse1: blank, chorus1: blank },
    patterns: {},
    instrumentDefinitions: [],
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody: { chorus1: [n(0, 1, 'Oh')] } } } },
    aiArtifacts: artifacts,
  } as unknown as Song;
}

const PLAYS = (a: AIArtifact) => a.muted !== true;
const cand = (over: Partial<Candidate> & Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'lastNote' | 'effect'>): Candidate => ({ reason: 'test', source: 'melody', strength: 1, ...over });
const rap = (effect: Candidate['effect'], line: number, firstNote: number, lastNote = firstNote) => cand({ segment: 'verse1', line, firstNote, lastNote, effect, rap: true });
const lines = leadAndRapLinesOf(song([rapTake()]), PLAYS);

describe('the rap-only effects', () => {
  it('are the rhyme stack, the low double and the beat repeat: rap effects, suggested, placeable', () => {
    expect([...RAP_ONLY_EFFECTS]).toEqual(['rhymeStack', 'lowDouble', 'beatRepeat']);
    for (const e of RAP_ONLY_EFFECTS) {
      expect(RAP_EFFECTS).toContain(e);
      expect(SUGGESTED_EFFECTS).toContain(e);
    }
    expect(VocalFxPlaceSchema.parse({ segment: 'verse1', line: 1, firstNote: 2, lastNote: 3, effect: 'beatRepeat', reason: 'r', rap: true }).effect).toBe('beatRepeat');
  });

  it('are refused on a sung line, as a hard rule', () => {
    for (const effect of RAP_ONLY_EFFECTS) {
      expect(melodyRules(cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect }), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/only on rap/u) }]);
    }
  });
});

describe('rhymeStack', () => {
  it('fits the last word of every rap line, with no gap after it', () => {
    expect(melodyRules(rap('rhymeStack', 0, 2), lines, BPM)).toEqual([]);
    expect(melodyRules(rap('rhymeStack', 1, 3), lines, BPM)).toEqual([]);
    // "Got weak": "weak" is followed by "at" at once in a section with no room after a word; still fits (line 1 of the
    // fixture of Task R2's spec has the next word right after "first" too)
  });

  it('is refused on a word that does not end its line', () => {
    expect(melodyRules(rap('rhymeStack', 1, 1), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/last word of a line/u) }]);
  });

  it(`takes its word and the ${RHYME_STACK_LATEST_SEC} s its later copy runs on`, () => {
    expect(RHYME_STACK_LATEST_SEC).toBe(0.02);
    const [a, b] = extent(rap('rhymeStack', 1, 3), lines, BPM);
    expect(a).toBeCloseTo(beats(3.5), 9);
    expect(b).toBeCloseTo(beats(3.8 + 0.15 + 0.02), 9);
  });
});

describe('lowDouble', () => {
  it('fits any whole word of a rap line', () => {
    expect(melodyRules(rap('lowDouble', 0, 0), lines, BPM)).toEqual([]);
    expect(melodyRules(rap('lowDouble', 1, 3), lines, BPM)).toEqual([]);
  });

  it('is refused on a word too short for WORLD to find its pitch after the onset search', () => {
    const short = leadAndRapLinesOf(song([rapTake({ rapWords: [{ text: 'Go', startSec: 0.2, endSec: 0.25, line: 0 }, { text: 'now', startSec: 0.28, endSec: 0.5, line: 0 }] })]), PLAYS);
    expect(melodyRules(rap('lowDouble', 0, 0), short, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/low double needs a word sung for at least/u) }]);
  });
});

describe('beatRepeat (Review Focus 5)', () => {
  it('fits the words from the first one starting in the section\'s last half bar to the end of its line, over exactly that half bar', () => {
    expect(BEAT_REPEAT_BEATS).toBe(2);
    const c = rap('beatRepeat', 1, 2, 3);
    expect(melodyRules(c, lines, BPM)).toEqual([]);
    expect(momentWords(c, lines)).toBe('at night');
    expect(extent(c, lines, BPM)).toEqual([6, 8]);
  });

  it('is refused when it does not start at the first word in the half bar, or does not run to its line\'s end', () => {
    expect(melodyRules(rap('beatRepeat', 1, 3, 3), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/first one starting in the section's last half bar \("at"/u) }]);
    expect(melodyRules(rap('beatRepeat', 1, 2, 2), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/to the last one starting in it \("night"\)/u) }]);
  });

  it('is refused when no word starts in the last half bar', () => {
    const early = leadAndRapLinesOf(song([rapTake({ rapWords: WORDS.slice(0, 5) })]), PLAYS);
    expect(melodyRules(rap('beatRepeat', 1, 1, 1), early, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/at least one word starting in the section's last half bar/u) }]);
  });

  it('is refused in a section shorter than half a bar', () => {
    const tiny: Line = { segment: 'verse1', index: 0, notes: [{ start: 0.2, duration: 0.3, word: 'Yo' }], sungEnds: [0.6], text: 'Yo', sectionBeats: 1, sectionStart: 0, rap: { takeId: 't', takeSec: 3, rollsIntoChorus: true } };
    expect(melodyRules(rap('beatRepeat', 0, 0, 0), [tiny], BPM)).toEqual([{ hard: true, why: expect.stringMatching(/last half bar.*only 1 beats long/u) }]);
  });

  it('is refused when the rap take ends before the half bar\'s crossfade after the section end', () => {
    const ends = leadAndRapLinesOf(song([rapTake({ output: { uri: `vocal-take:${RAP_SHA}.ogg`, sha256: RAP_SHA, durationSeconds: 4.005 } })]), PLAYS);
    expect(melodyRules(rap('beatRepeat', 1, 2, 3), ends, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/past the end of the rap take/u) }]);
  });

  it('is found again on its words, and is a placed moment that clashes with an effect over its half bar', () => {
    expect(momentsOnWords('verse1', true, 'beatRepeat', 'at night', lines, 'r').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[1, 2, 3]]);
    // its patch starts on the half bar (3.0 s), the grid, not a word's onset
    expect(fixedMoment({ id: 'x', segment: 'verse1', rap: true, effect: 'beatRepeat', words: 'at night', startSec: 3.0 }, lines, BPM)).toMatchObject({ line: 1, firstNote: 2, lastNote: 3 });
    const stack = rap('rhymeStack', 1, 3);
    expect(clashWith(rap('beatRepeat', 1, 2, 3), [stack], lines, BPM)).toBe(stack);
    const { accepted, refused } = checkPlaced([rap('beatRepeat', 1, 2, 3)], lines, BPM, []);
    expect(refused).toEqual([]);
    expect(accepted.map((a) => a.c.effect)).toEqual(['beatRepeat']);
  });
});

describe('rulings round (Task R3)', () => {
  // "night" rapped on past the section end: 3.50-4.20 s, its padded end 4.35 s (beat 8.7)
  const longNight = (takeSec = 5.5) => leadAndRapLinesOf(song([rapTake({ rapWords: [...WORDS.slice(0, 6), { text: 'night', startSec: 3.5, endSec: 4.2, line: 1 }], output: { uri: `vocal-take:${RAP_SHA}.ogg`, sha256: RAP_SHA, durationSeconds: takeSec } })]), PLAYS);

  it('the span ends at the later of the section end and the padded end of the last word starting in the half bar', () => {
    expect(beatRepeatSpan(rap('beatRepeat', 1, 2, 3), lines, BPM)).toEqual([6, 8]); // "night" ends 3.95 s: the section end
    const [a, b] = beatRepeatSpan(rap('beatRepeat', 1, 2, 3), longNight(), BPM);
    expect(a).toBe(6);
    expect(b).toBeCloseTo(beats(4.35), 9);
    expect(extent(rap('beatRepeat', 1, 2, 3), longNight(), BPM)[1]).toBeCloseTo(beats(4.35), 9);
    expect(melodyRules(rap('beatRepeat', 1, 2, 3), longNight(), BPM)).toEqual([]);
  });

  it('...capped by the take (less its crossfade); the section end itself must still fit the take', () => {
    const [, b] = beatRepeatSpan(rap('beatRepeat', 1, 2, 3), longNight(4.3), BPM);
    expect(b).toBeCloseTo(beats(4.3 - 0.01), 9);
    expect(melodyRules(rap('beatRepeat', 1, 2, 3), longNight(4.3), BPM)).toEqual([]);
    expect(melodyRules(rap('beatRepeat', 1, 2, 3), longNight(4.005), BPM)).toEqual([{ hard: true, why: expect.stringMatching(/past the end of the rap take/u) }]);
  });

  it('a rap effect may overlap a lead effect where the lead effect\'s overlapping part lies before its own section (a lead-in into the next section)', () => {
    const roll = rap('beatRepeat', 1, 2, 3);
    for (const effect of ['stutter', 'pingPongStutter', 'reverseSwell'] as const) {
      const leadIn = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect });
      expect(clashWith(roll, [leadIn], lines, BPM)).toBeUndefined();
      expect(clashWith(leadIn, [roll], lines, BPM)).toBeUndefined();
    }
  });

  it('...but not where the overlap reaches into the lead effect\'s section, nor on one track', () => {
    // the roll runs on to beat 8.7, into chorus1, over "Oh"
    const long = longNight();
    const roll = rap('beatRepeat', 1, 2, 3);
    const stutter = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'stutter' });
    expect(clashWith(roll, [stutter], long, BPM)).toBe(stutter);
    expect(clashWith(stutter, [roll], long, BPM)).toBe(roll);
    // one track: a rap stutter into "night"'s line would clash as before (the exception is across tracks only)
    const stack = rap('rhymeStack', 1, 3);
    expect(clashWith(roll, [stack], lines, BPM)).toBe(stack);
  });
});

describe('fix round 1 (Task R3)', () => {
  it('the rhyme stack and the low double share one hard rule on the word\'s length (both are WORLD resyntheses)', () => {
    expect(WORLD_MIN_WORD_SEC).toBe(0.05);
    // "now" is the line's last word, sung 0.28-0.32 s with the next line right after it: 0.04 s
    const short = leadAndRapLinesOf(song([rapTake({ rapWords: [{ text: 'Go', startSec: 0.2, endSec: 0.25, line: 0 }, { text: 'now', startSec: 0.28, endSec: 0.3, line: 0 }, { text: 'yes', startSec: 0.32, endSec: 0.6, line: 1 }] })]), PLAYS);
    for (const effect of ['rhymeStack', 'lowDouble'] as const) {
      expect(melodyRules(rap(effect, 0, 1), short, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/needs a word sung for at least 0\.10 s, and this one lasts 0\.040 s/u) }]);
    }
  });

  it('a beat repeat names only the words starting inside its span, even when its line goes on after the section end', () => {
    // "yo" (4.10 s) is on line 1 too, after verse1's end (4 s)
    const on = leadAndRapLinesOf(song([rapTake({ rapWords: [...WORDS, { text: 'yo', startSec: 4.1, endSec: 4.3, line: 1 }] })]), PLAYS);
    const c = rap('beatRepeat', 1, 2, 3);
    expect(melodyRules(c, on, BPM)).toEqual([]);
    expect(momentWords(c, on)).toBe('at night');
    expect(melodyRules(rap('beatRepeat', 1, 2, 4), on, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/to the last one starting in it/u) }]);
    expect(momentsOnWords('verse1', true, 'beatRepeat', 'at night', on, 'r').map((x) => [x.line, x.firstNote, x.lastNote])).toEqual([[1, 2, 3]]);
  });

  it('a beat repeat elsewhere than at the end of a verse\'s rap before a pre-chorus or chorus is only warned about (a taste rule)', () => {
    const into = (rolls: boolean) => leadAndRapLinesOf(song([rapTake()]), PLAYS).map((l) => (l.rap !== undefined ? { ...l, rap: { ...l.rap, rollsIntoChorus: rolls } } : l));
    expect(melodyRules(rap('beatRepeat', 1, 2, 3), into(true), BPM)).toEqual([]);
    expect(melodyCheck(rap('beatRepeat', 1, 2, 3), into(false), BPM)).toEqual({ refusal: null, warnings: [expect.stringMatching(/end of a verse's rap just before a pre-chorus or chorus/u)] });
  });

  it('rap lines know whether their section is a verse followed by a pre-chorus or chorus', () => {
    expect(lines.filter((l) => l.rap !== undefined).map((l) => l.rap!.rollsIntoChorus)).toEqual([true, true]);
  });
});
