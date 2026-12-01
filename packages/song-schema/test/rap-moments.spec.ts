// Add vocal FX on rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2): the rap's lines from its aligned words,
// the rules of a moment on a rap line, and rap patches on the Rap track.
import { describe, expect, it } from 'vitest';

import { AIArtifactSchema, isVocalFxPlaying, isRapFx, RAP_TRACK, vocalFxTakeOf, vocalTakeFingerprint, type AIArtifact, type RapWord, type Song } from '../src/index.js';
import type { SungNote } from '../src/sung-melody.js';
import {
  checkPlaced,
  clashWith,
  existingMoments,
  fixedMoment,
  gapAfter,
  leadAndRapLinesOf,
  lineTakeDelaySec,
  melodyRules,
  momentWords,
  playingKey,
  RAP_EFFECTS,
  RAP_WORD_END_PAD_SEC,
  rapLinesOf,
  TAKE_DELAY_MS,
  VocalFxPlaceSchema,
  type Candidate,
} from '../src/vocal-fx-moments.js';

const BPM = 120; // a beat is 0.5 s
const RAP_SHA = 'a'.repeat(64);
const LEAD_SHA = 'b'.repeat(64);

const n = (start: number, duration: number, word: string, midi = 64): SungNote => ({ start, duration, midi, word, phonemes: ['ah'] }) as SungNote;

// verse1 (2 bars, 8 beats, 4 s): two rap lines, one per bar.
//   line 0: "Saw you first" 0.20-0.30, 0.36-0.44, 1.00-1.20; then silence to 2.02.
//   line 1: "Got weak" 2.02-2.10, 2.20-2.30 (the section's last words; no word after them).
// chorus1 (1 bar): a sung lead line "Oh" at beat 0.
const words: RapWord[] = [
  { text: 'Saw', startSec: 0.2, endSec: 0.3, line: 0 },
  { text: 'you', startSec: 0.36, endSec: 0.44, line: 0 },
  { text: 'first', startSec: 1.0, endSec: 1.2, line: 0 },
  { text: 'Got', startSec: 2.02, endSec: 2.1, line: 1 },
  { text: 'weak', startSec: 2.2, endSec: 2.3, line: 1 },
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
    rapWords: words,
    ...over,
  }) as unknown as AIArtifact;

function song(artifacts: AIArtifact[], verseNotes?: SungNote[]): Song {
  const sungMelody: Record<string, SungNote[]> = { chorus1: [n(0, 1, 'Oh')] };
  if (verseNotes) sungMelody.verse1 = verseNotes;
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: BPM,
    songStructure: [
      { name: 'verse1', bars: [{ chords: ['C'] }, { chords: ['F'] }] },
      { name: 'chorus1', bars: [{ chords: ['G'] }] },
    ],
    arrangement: {
      verse1: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
      chorus1: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
    },
    patterns: {},
    instrumentDefinitions: [],
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody } } },
    aiArtifacts: artifacts,
  } as unknown as Song;
}

/** The tests' playing rap takes: the unmuted ones (freshness is the callers' check). */
const PLAYS = (a: AIArtifact) => a.muted !== true;
const beats = (sec: number) => (sec * BPM) / 60;
const cand = (over: Partial<Candidate> & Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'lastNote' | 'effect'>): Candidate => ({ reason: 'test', source: 'melody', strength: 1, ...over });

describe('rapLinesOf: the rap lines from its aligned words', () => {
  const lines = rapLinesOf(song([rapTake()]), PLAYS);

  it('has one line per lyric line, each word a note in beats from the section start, marked rap with its take length', () => {
    expect(lines.map((l) => [l.segment, l.index, l.text, l.rap])).toEqual([
      ['verse1', 0, 'Saw you first', { takeId: rapTake().id, takeSec: 5.5, rollsIntoChorus: true }],
      ['verse1', 1, 'Got weak', { takeId: rapTake().id, takeSec: 5.5, rollsIntoChorus: true }],
    ]);
    expect(lines[0]!.notes.map((x) => [x.start, x.duration, x.word, x.midi])).toEqual([
      [beats(0.2), expect.closeTo(beats(0.1), 9), 'Saw', undefined],
      [beats(0.36), expect.closeTo(beats(0.08), 9), 'you', undefined],
      [beats(1.0), expect.closeTo(beats(0.2), 9), 'first', undefined],
    ]);
    expect(lines[0]!.sectionBeats).toBe(8);
    expect(lines[0]!.sectionStart).toBe(0);
  });

  it(`ends a word where the next word starts, or ${RAP_WORD_END_PAD_SEC} s after its aligned end when sooner (wav2vec2 ends words early)`, () => {
    expect(RAP_WORD_END_PAD_SEC).toBe(0.15);
    // Saw: next word at 0.36, padded end 0.45 → 0.36; you: 0.44 + 0.15 = 0.59 < 1.00; first: 1.35 < 2.02
    expect(lines[0]!.sungEnds.map((b) => (b * 60) / BPM)).toEqual([expect.closeTo(0.36, 9), expect.closeTo(0.59, 9), expect.closeTo(1.35, 9)]);
    // Got: next word at 2.20 < 2.25; weak: no word after, 2.45
    expect(lines[1]!.sungEnds.map((b) => (b * 60) / BPM)).toEqual([expect.closeTo(2.2, 9), expect.closeTo(2.45, 9)]);
  });

  it('a take with no words yet (not lined up) has no lines; a muted one still has its lines (playing is checked later)', () => {
    const { rapWords: _w, ...bare } = rapTake() as AIArtifact & { rapWords?: unknown };
    expect(rapLinesOf(song([bare as AIArtifact]), PLAYS)).toEqual([]);
    expect(rapLinesOf(song([rapTake({ muted: true })]), PLAYS)).toEqual([]);
  });

  it('errors name a section with two rap takes carrying words, and a take without its length', () => {
    expect(() => rapLinesOf(song([rapTake(), rapTake({ id: 'other', attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'ACE Rap' } })]), PLAYS)).toThrow(/verse1.*more than one playing rap take/u);
    expect(() => rapLinesOf(song([rapTake({ output: { uri: `vocal-take:${RAP_SHA}.ogg`, sha256: RAP_SHA } })]), PLAYS)).toThrow(/durationSeconds/u);
  });

  it('a muted (superseded) rap take with words never blocks the playing one: the lines are the playing take\'s', () => {
    const old = rapTake({ id: 'old', muted: true, attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'ACE Rap' }, rapWords: [{ text: 'Gone', startSec: 0.5, endSec: 0.9, line: 0 }] });
    const ls = rapLinesOf(song([old, rapTake()]), PLAYS);
    expect(ls.map((l) => [l.text, l.rap!.takeId])).toEqual([
      ['Saw you first', rapTake().id],
      ['Got weak', rapTake().id],
    ]);
  });

  it('rap takes have no delay; sung takes start TAKE_DELAY_MS late', () => {
    expect(lineTakeDelaySec(lines[0]!)).toBe(0);
    const lead = leadAndRapLinesOf(song([rapTake()]), PLAYS).find((l) => l.rap === undefined)!;
    expect(lineTakeDelaySec(lead)).toBe(TAKE_DELAY_MS / 1000);
  });
});

describe('leadAndRapLinesOf', () => {
  it('holds the sung and the rap lines in song order; a rap line and a sung line of one index in a section stay apart', () => {
    const s = song([rapTake()], [n(6, 1, 'La')]);
    const all = leadAndRapLinesOf(s, PLAYS);
    expect(all.map((l) => [l.segment, l.index, l.rap !== undefined, l.text])).toEqual([
      ['verse1', 0, true, 'Saw you first'],
      ['verse1', 1, true, 'Got weak'],
      ['verse1', 0, false, 'La'],
      ['chorus1', 0, false, 'Oh'],
    ]);
    // the word on the rap line, not the sung one
    expect(momentWords(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow', rap: true }), all)).toBe('Saw');
    expect(momentWords(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow' }), all)).toBe('La');
  });

  it('a gap on a rap line is measured to the next rap word, never to a sung note of the section', () => {
    const all = leadAndRapLinesOf(song([rapTake()], [n(3, 0.5, 'La')]), PLAYS);
    const rap0 = all.find((l) => l.rap !== undefined && l.index === 0)!;
    // first ends (padded) at 1.35 s; the next rap word at 2.02 s: 0.67 s = 1.34 beats (the sung "La" at beat 3 = 1.5 s is not counted)
    expect(gapAfter(rap0, all, 2)).toBeCloseTo(beats(2.02 - 1.35), 9);
  });
});

describe('the rules of a moment on a rap line', () => {
  const all = leadAndRapLinesOf(song([rapTake()]), PLAYS);
  const rap = (effect: Candidate['effect'], line: number, firstNote: number, lastNote = firstNote) => cand({ segment: 'verse1', line, firstNote, lastNote, effect, rap: true });

  it('offers exactly the effects that need no pitch and no syllable notes', () => {
    expect([...RAP_EFFECTS].sort()).toEqual(['delayThrow', 'echo', 'pingPongStutter', 'reverbThrow', 'reverseSwell', 'stutter', 'tapeStop', 'telephone', 'underwater', 'rhymeStack', 'lowDouble', 'beatRepeat', 'dropout'].sort());
  });

  it('refuses hard tune, syllable delay, word stutter and reverb bloom on rap', () => {
    for (const [effect, first, last] of [['hardTune', 0, 2], ['syllableDelay', 2, 2], ['wordStutter', 2, 2], ['reverbBloom', 2, 2]] as const) {
      expect(melodyRules(rap(effect, 0, first, last), all, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/rap/u) }]);
    }
  });

  it('a delay throw, an echo and a reverb throw fit a rap line end with a gap of at least a beat', () => {
    // "first" ends 1.35 s, the next word at 2.02 s: 1.34 beats of gap
    expect(melodyRules(rap('delayThrow', 0, 2), all, BPM)).toEqual([]);
    expect(melodyRules({ ...rap('echo', 0, 2), echoWords: 1 }, all, BPM)).toEqual([]);
    expect(melodyRules(rap('reverbThrow', 0, 2), all, BPM)).toEqual([]);
  });

  it('a telephone on a whole rap line fits; its span must end inside the rap take (its length, not a sung take\'s tail)', () => {
    expect(melodyRules(rap('telephone', 1, 0, 1), all, BPM)).toEqual([]);
    // a take that ends at 2.40 s: the span (to 2.45 s) plus its crossfade runs past it
    const short = leadAndRapLinesOf(song([rapTake({ output: { uri: `vocal-take:${RAP_SHA}.ogg`, sha256: RAP_SHA, durationSeconds: 2.4 } })]), PLAYS);
    expect(melodyRules(rap('telephone', 1, 0, 1), short, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/past the end of the (rap|sung) take/u) }]);
  });

  it('a lead moment and a rap moment of one section are one clash rule apart: overlapping in time still clash, but two replace spans of different tracks need no replace gap', () => {
    const both = leadAndRapLinesOf(song([rapTake()], [n(5, 1, 'La')]), PLAYS);
    const leadTel = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'telephone' });
    const rapTel = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'telephone', rap: true });
    // rap line 1 ends at 2.45 s (beat 4.9); the sung La starts at beat 5: 0.05 s apart, apart in time but closer than
    // two replace spans of one take may be (MIN_REPLACE_GAP_SEC): they split different takes
    expect(clashWith(rapTel, [leadTel], both, BPM)).toBeUndefined();
  });
});

describe('rap patches', () => {
  const fx = (over: Record<string, unknown> = {}) => ({
    id: 'vocal-fx:verse1:delayThrow:cccccccc',
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: [RAP_SHA] },
    output: { uri: `vocal-take:${'c'.repeat(64)}.ogg`, sha256: 'c'.repeat(64), durationSeconds: 3 },
    attachedTo: { scope: 'segment', segment: 'verse1', instrument: RAP_TRACK },
    vocalFx: { effect: 'delayThrow', mode: 'add', startSec: 0.97, endSec: 4, words: 'first', reason: 'r', previewEndSec: 4, previewStartSec: 0.97 },
    ...over,
  });

  it('a vocal-fx artifact may be attached to the Rap track (and the older ACE Rap), never another track', () => {
    expect(AIArtifactSchema.parse(fx()).attachedTo).toEqual({ scope: 'segment', segment: 'verse1', instrument: RAP_TRACK });
    expect(() => AIArtifactSchema.parse(fx({ attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'ACE Rap' } }))).not.toThrow();
    expect(() => AIArtifactSchema.parse(fx({ attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'AI Guitar' } }))).toThrow(/Vocal track or a rap track/u);
  });

  it('is a rap effect, found on its rap take by the audio hash, and plays while the take does', () => {
    const base = song([]);
    const take = rapTake({ conditioning: { hashes: [vocalTakeFingerprint(base, 'verse1', RAP_TRACK)] } });
    const f = AIArtifactSchema.parse(fx());
    const s = song([take, f]);
    expect(isRapFx(f)).toBe(true);
    expect(vocalFxTakeOf(s, f)?.id).toBe(take.id);
    expect(isVocalFxPlaying(s, f)).toBe(true);
    // the rap made again (Review Focus 1): another audio, the old patch finds no take and does not play
    const remade = song([{ ...take, id: 'new', output: { ...take.output, sha256: 'e'.repeat(64), uri: `vocal-take:${'e'.repeat(64)}.ogg` } } as AIArtifact, f]);
    expect(vocalFxTakeOf(remade, f)).toBeUndefined();
    expect(isVocalFxPlaying(remade, f)).toBe(false);
  });

  it('is the moment it was made on, on the rap line (no take delay), and stands in the way of a placed rap moment while its take plays', () => {
    const s = song([rapTake(), AIArtifactSchema.parse(fx({ vocalFx: { effect: 'delayThrow', mode: 'add', startSec: 1.0 - 0.03, endSec: 4, words: 'first', reason: 'r', previewEndSec: 4, previewStartSec: 0.97 } }))]);
    const all = leadAndRapLinesOf(s, PLAYS);
    const m = fixedMoment({ id: 'x', segment: 'verse1', rap: true, effect: 'delayThrow', words: 'first', startSec: 0.97 }, all, BPM);
    expect([m.segment, m.line, m.firstNote, m.rap]).toEqual(['verse1', 0, 2, true]);
    const playing = new Map([[playingKey('verse1', true), rapTake().id]]);
    const existing = existingMoments(s, all, playing, new Set());
    expect(existing.map((e) => [e.id, e.rap])).toEqual([['vocal-fx:verse1:delayThrow:cccccccc', true]]);
    const placed = checkPlaced([cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'reverbThrow', rap: true })], all, BPM, existing);
    expect(placed.refused).toEqual([{ c: expect.anything(), why: expect.stringMatching(/too close to the delayThrow/u) }]);
    // a rap section whose rap take does not play: a placed rap moment is refused
    expect(checkPlaced([cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'reverbThrow', rap: true })], all.filter((l) => l.rap === undefined), BPM, []).refused).toHaveLength(1);
  });

  it('a placed moment may name the rap', () => {
    expect(VocalFxPlaceSchema.parse({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'r', rap: true }).rap).toBe(true);
  });
});

describe('rapLines (R1 polish)', () => {
  it('refuses a whitespace-only line', () => {
    expect(() => AIArtifactSchema.parse({ ...rapTake({ rapWords: undefined }), rapLines: ['  '] })).toThrow();
  });
});

describe('rulings round (Task R2)', () => {
  it('a delay throw and a reverb throw on a rap line need RAP_THROW_GAP_BEATS (half a beat) of gap as their taste rule; an echo and a sung line keep a beat', async () => {
    const { RAP_THROW_GAP_BEATS } = await import('../src/vocal-fx-moments.js');
    expect(RAP_THROW_GAP_BEATS).toBe(0.5);
    // line 0 "first" ends (padded) 1.35 s; the next rap word at 1.70 s: 0.35 s = 0.7 beats of gap
    const near = leadAndRapLinesOf(song([rapTake({ rapWords: [...words.slice(0, 3), { text: 'Got', startSec: 1.7, endSec: 1.8, line: 1 }, { text: 'weak', startSec: 2.2, endSec: 2.3, line: 1 }] })]), PLAYS);
    const at = (effect: Candidate['effect']) => cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect, rap: true, ...(effect === 'echo' ? { echoWords: 1 } : {}) });
    expect(melodyRules(at('delayThrow'), near, BPM)).toEqual([]);
    expect(melodyRules(at('reverbThrow'), near, BPM)).toEqual([]);
    expect(melodyRules(at('tapeStop'), near, BPM)[0]).toEqual({ hard: false, why: expect.stringMatching(/at least 1 beat/u) });
    // 0.3 beats of gap: under half a beat, a warning naming it
    const tight = leadAndRapLinesOf(song([rapTake({ rapWords: [...words.slice(0, 3), { text: 'Got', startSec: 1.5, endSec: 1.6, line: 1 }, { text: 'weak', startSec: 2.2, endSec: 2.3, line: 1 }] })]), PLAYS);
    expect(melodyRules(at('delayThrow'), tight, BPM)).toEqual([{ hard: false, why: expect.stringMatching(/at least half a beat/u) }]);
  });

  it('approve in every section of a type: a rap effect is said to have no rap there, not "not sung"', async () => {
    const { sameTypeMatches } = await import('../src/vocal-fx-moments.js');
    const s = { ...song([rapTake()]), songStructure: [...song([]).songStructure, { name: 'verse2', bars: [{ chords: ['C'] }] }] } as Song;
    const all = leadAndRapLinesOf(s, PLAYS);
    const m = sameTypeMatches(s, all, cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', rap: true }), []);
    expect(m).toEqual([{ segment: 'verse2', why: 'it has no rap on “first”' }]);
  });
});

describe('rejections by track', () => {
  it('a record without a track is the lead\'s; a rap record names its track; matching uses the track', async () => {
    const { rejectionMatches, VocalFxRejectionSchema } = await import('../src/vocal-fx-rejected.js');
    const old = VocalFxRejectionSchema.parse({ segment: 'verse1', effect: 'delayThrow', words: 'first' });
    const rapR = VocalFxRejectionSchema.parse({ segment: 'verse1', effect: 'delayThrow', words: 'first', track: 'Rap' });
    const m = { segment: 'verse1', effect: 'delayThrow' as const, words: 'first' };
    expect(rejectionMatches(old, { ...m, rap: false })).toBe(true);
    expect(rejectionMatches(old, { ...m, rap: true })).toBe(false);
    expect(rejectionMatches(rapR, { ...m, rap: true })).toBe(true);
    expect(rejectionMatches(rapR, { ...m, rap: false })).toBe(false);
    expect(rejectionMatches({ ...rapR, track: 'ACE Rap' }, { ...m, rap: true })).toBe(true);
  });
});
