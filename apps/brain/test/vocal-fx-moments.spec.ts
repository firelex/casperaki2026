// Add vocal FX: choosing the moments on the sung lead melody (src/vocalFx/moments.ts).
import type { SungNote } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { TAKE_DELAY_MS } from '../src/sing/singTask.js';

import {
  checkPlaced,
  chooseMoments,
  clashWith,
  GAP_EFFECTS,
  LINE_END_GROUP,
  MAX_GROUP,
  MAX_ON,
  MAX_ON_PER_EFFECT,
  MAX_SUGGESTIONS,
  TITLE_STRENGTH,
  copyMoments,
  isOlderVersionFx,
  melodyCheck,
  sameTypeMatches,
  sameTypeSections,
  echoWordsThatFit,
  extent,
  fitsMelody,
  hardTuneEnd,
  RETIRED_EFFECTS,
  SUGGESTED_EFFECTS,
  fixedMoment,
  gapParams,
  linesOf,
  melodyCandidates,
  momentWords,
  tickMoments,
  type Candidate,
  type Line,
} from '../src/vocalFx/moments.js';

/** A sung note: start and length in beats from the section start. */
const n = (start: number, duration: number, word: string, midi = 64): SungNote => ({ start, duration, midi, word, phonemes: ['ah'] });

const BPM = 120;
/** A title no test line sings (no reverb bloom on title words). */
const NO_TITLE = 'Zebra Quartz';

/** A song with just the parts the moment picker reads: tempo, sections and the sung melody. */
function song(sections: { name: string; bars: number; notes?: SungNote[] }[], bpm = BPM): Song {
  const sungMelody: Record<string, SungNote[]> = {};
  for (const s of sections) if (s.notes) sungMelody[s.name] = s.notes;
  return {
    bpm,
    songStructure: sections.map((s) => ({ name: s.name, bars: Array.from({ length: s.bars }, () => ({})) })),
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm, params: { sungMelody } } },
  } as unknown as Song;
}

const cand = (over: Partial<Candidate> & Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'lastNote' | 'effect'>): Candidate => ({
  reason: 'test',
  source: 'melody',
  strength: 1,
  ...over,
});

describe('linesOf', () => {
  it('linesOf splits at a 1-beat gap and joins "Un-" syllables', () => {
    const s = song([
      { name: 'intro', bars: 4 },
      // "Un- der the sky" then a gap of exactly 1 beat, then "Run- ning a- way" (gap of 0.5 inside: same line)
      { name: 'verse1', bars: 4, notes: [n(0, 1, 'Un-'), n(1, 1, 'Der'), n(2, 0.5, 'The'), n(2.5, 0.5, 'Sky'), n(4, 1, 'Run-'), n(5.5, 0.5, 'Ning'), n(6, 1, 'A-'), n(7, 1, 'Way')] },
      { name: 'chorus1', bars: 4, notes: [n(0, 2, 'Oh')] },
    ]);
    const lines = linesOf(s);
    expect(lines.map((l) => [l.segment, l.index, l.text, l.notes.length])).toEqual([
      ['verse1', 0, 'Under The Sky', 4],
      ['verse1', 1, 'Running Away', 4],
      ['chorus1', 0, 'Oh', 1],
    ]);
    expect(lines[0]!.sectionBeats).toBe(16);
    expect(lines.map((l) => l.sectionStart)).toEqual([16, 16, 32]);
  });

  it('throws naming the section when a sung note has no word', () => {
    const s = song([{ name: 'verse1', bars: 4, notes: [{ start: 0, duration: 1, midi: 60 }] }]);
    expect(() => linesOf(s)).toThrow(/verse1.*beat 0.*no word/u);
  });
});

describe('melodyCandidates', () => {
  const kinds = (s: Song) => melodyCandidates(s, linesOf(s), NO_TITLE).map((c) => [c.effect, c.segment, c.line, c.firstNote, c.lastNote, c.strength]);

  it('hardTune covers a line with at least 2 pitch changes (strength = changes / 2), not one with 1 or a held note (WORLD rebuild, owner 2026-11-29)', () => {
    const s = song([
      {
        name: 'verse1',
        bars: 4,
        notes: [
          // line 0: a melisma "Oh-" over 60, 62, 62 then 64: 2 changes
          n(1, 0.5, 'Oh-', 60), n(1.5, 0.5, '-', 62), n(2, 0.5, '-', 62), n(2.5, 1, 'Yeah', 64),
          // line 1: 1 change
          n(6, 1, 'Hold', 60), n(7, 1, 'On', 62),
          // line 2: one held note
          n(10, 4, 'Me', 67),
        ],
      },
    ]);
    expect(kinds(s).filter((k) => k[0] === 'hardTune')).toEqual([['hardTune', 'verse1', 0, 0, 3, 1]]);
    const c = melodyCandidates(s, linesOf(s), NO_TITLE).find((x) => x.effect === 'hardTune')!;
    expect(c.reason).toBe('The melody changes note 2 times in this line.');
    // more changes rank higher
    const busier = song([{ name: 'verse1', bars: 4, notes: [n(1, 0.5, 'A', 60), n(1.5, 0.5, 'B', 62), n(2, 0.5, 'C', 60), n(2.5, 0.5, 'D', 62), n(3, 1, 'E', 64)] }]);
    expect(kinds(busier).filter((k) => k[0] === 'hardTune')).toEqual([['hardTune', 'verse1', 0, 0, 4, 2]]);
  });

  it('suggests no word stutter (still retired)', () => {
    const s = song([{ name: 'chorus1', bars: 4, notes: [n(1, 1, 'Did'), n(2, 1, 'You'), n(3, 1, 'No-'), n(4, 1, 'Tice'), n(9, 1, 'Me')] }]);
    expect(kinds(s).filter((k) => k[0] === 'wordStutter')).toEqual([]);
    expect(SUGGESTED_EFFECTS).toContain('hardTune');
    expect(SUGGESTED_EFFECTS).not.toContain('wordStutter');
    expect(RETIRED_EFFECTS).toEqual(['wordStutter']);
  });

  it('delayThrow fires on the last word of a line with a 1-beat gap after the voice stops, not on a 0.75-beat gap', () => {
    const s = song([
      { name: 'verse1', bars: 2, notes: [n(0, 1, 'Call'), n(3, 1, 'Me'), n(4.75, 0.5, 'Back'), n(5.25, 0.5, 'Home'), n(5.75, 1.5, 'Now')] },
    ]);
    // "Call" (written gap 2) is sung a beat longer, to 2: 1 beat of gap, it fires; "Me" (gap 0.75, inside a phrase)
    // does not; "Now" ends at 7.25 of 8 beats and is sung past the section end: no throw
    const throws = kinds(s).filter((k) => k[0] === 'delayThrow');
    expect(throws).toEqual([['delayThrow', 'verse1', 0, 0, 0, 0.5]]);
    // a written gap of 1.5 beats leaves 0.5 after the voice stops (it keeps half a beat of breath): no throw
    const tight = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Call'), n(2.5, 1, 'Me'), n(4, 1, 'Back')] }]);
    expect(kinds(tight).filter((k) => k[0] === 'delayThrow' && k[2] === 0)).toEqual([]);
  });

  it('reverseSwell fires on the first word of a chorus after another section, not on a song that opens with a chorus or on a verse', () => {
    const notes = [n(0, 0.5, 'Here'), n(0.5, 0.5, 'We'), n(1, 0.5, 'Go')];
    const after = song([{ name: 'verse1', bars: 2, notes: [n(0, 0.5, 'So')] }, { name: 'chorus1', bars: 2, notes }]);
    expect(kinds(after).filter((k) => k[0] === 'reverseSwell')).toEqual([['reverseSwell', 'chorus1', 0, 0, 0, 2.5]]);
    const first = song([{ name: 'chorus1', bars: 2, notes }, { name: 'verse1', bars: 2, notes }]);
    expect(kinds(first).filter((k) => k[0] === 'reverseSwell')).toEqual([]);
  });

  it('tapeStop fires on any line\'s last word with a beat after the voice stops (owner 2026-11-29), not with half a beat', () => {
    // "Now" ends at 3 and is sung a beat longer, to 4: 4 beats to the section end (not its line end's turn: 0.25 lower)
    const fires = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Slow-'), n(1, 1, 'Ing'), n(2, 1, 'Now')] }]);
    expect(kinds(fires).filter((k) => k[0] === 'tapeStop')).toEqual([['tapeStop', 'verse1', 0, 2, 2, 1.75]]);
    // "Call" (a line of its own) is sung to 2, half a beat before "Me": no tape stop there
    const not = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Call'), n(2.5, 1, 'Me'), n(4, 1, 'Back')] }]);
    expect(kinds(not).filter((k) => k[0] === 'tapeStop' && k[2] === 0)).toEqual([]);
  });

  it('tapeStop measures the word as sung: a quarter-beat last word is sung a beat longer and fits', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Stop'), n(1, 0.25, 'It')] }]);
    expect(kinds(s).filter((k) => k[0] === 'tapeStop')).toHaveLength(1);
  });

  it('tapeStop needs the word to be sung for half a beat plus the 0.05 s the onset search may start it late', () => {
    // 120 bpm: half a beat is 0.25 s, so the word needs 0.3 s = 0.6 beats (the lines built by hand, sung as written)
    const line = (len: number): Line => ({ segment: 'verse1', index: 0, notes: [n(0, 1, 'Stop'), n(1, len, 'It')], sungEnds: [1, 1 + len], text: 'Stop It', sectionBeats: 8, sectionStart: 0 });
    const c = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'tapeStop' });
    expect(fitsMelody(c, [line(0.55)], BPM)).toMatch(/half a beat plus 0.05 s/u);
    expect(fitsMelody(c, [line(0.6)], BPM)).toBeNull();
  });
});

describe('fitsMelody', () => {
  // verse1: line 0 "Go now" (0..2, sung to 3), line 1 "Wait for me" (4.5..7): 1.5 beats between the voice and "Wait"
  const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(4.5, 0.5, 'Wait'), n(5, 0.5, 'For'), n(5.5, 1.5, 'Me')] }]);
  const lines = linesOf(s);

  it('fitsMelody rejects a stutter with no gap before', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'stutter' }), lines, BPM)).toMatch(/a beat plus 0.11 s without singing before/u);
  });

  it('rejects a lead-in stutter whose beat before lies before the song starts', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'stutter' }), lines, BPM)).toMatch(/before the song starts/u);
  });

  it('accepts a stutter on a short word on the half beat with a beat free before it', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'stutter' }), lines, BPM)).toBeNull();
  });

  it('rejects a stutter off the beat and half beat, and on a long word', () => {
    const t = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(2.25, 0.5, 'Wait'), n(4, 0.5, 'Ev-'), n(4.5, 0.5, 'Er-'), n(5, 0.5, 'Y')] }]);
    const l = linesOf(t);
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'stutter' }), l, BPM)).toMatch(/beat or half beat/u);
    expect(fitsMelody(cand({ segment: 'verse1', line: 2, firstNote: 0, lastNote: 2, effect: 'stutter' }), l, BPM)).toMatch(/1 or 2 syllables/u);
  });

  it('delayThrow needs a 1-beat gap after the word', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow' }), lines, BPM)).toMatch(/gap of at least 1 beat after/u);
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'delayThrow' }), lines, BPM)).toBeNull();
  });

  it('tapeStop needs the last word of a line with a beat after it', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'tapeStop' }), lines, BPM)).toMatch(/last word of a line/u);
    // "Now" is sung to 3, 1.5 beats before "Wait"
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'tapeStop' }), lines, BPM)).toBeNull();
    // "Me" is sung to the section end
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 2, lastNote: 2, effect: 'tapeStop' }), lines, BPM)).toMatch(/gap of at least 1 beat/u);
  });

  it('a line effect must cover its whole line, a word effect exactly one word', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 2, effect: 'telephone' }), lines, BPM)).toBeNull();
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'telephone' }), lines, BPM)).toMatch(/whole line/u);
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'hardTune' }), lines, BPM)).toMatch(/whole line/u);
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'stutter' }), lines, BPM)).toMatch(/one whole word/u);
  });

  it('hardTune needs 2 pitch changes in its line', () => {
    // "Wait for me" is all on one pitch
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 2, effect: 'hardTune' }), lines, BPM)).toMatch(/at least 2 changes; this one has 0/u);
  });

  it('hardTune needs its line sung for longer than the 0.05 s the onset search may start it late', () => {
    // lines built by hand (sung as written): at 120 bpm 0.1 beats is 0.05 s
    const line = (len: number): Line => ({
      segment: 'verse1', index: 0, notes: [n(1, len / 3, 'A', 60), n(1 + len / 3, len / 3, 'B', 62), n(1 + (2 * len) / 3, len / 3, 'C', 64)],
      sungEnds: [1 + len / 3, 1 + (2 * len) / 3, 1 + len], text: 'A B C', sectionBeats: 8, sectionStart: 0,
    });
    const c = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 2, effect: 'hardTune' });
    expect(fitsMelody(c, [line(0.1)], BPM)).toMatch(/sung for more than 0.05 s/u);
    expect(fitsMelody(c, [line(0.12)], BPM)).toBeNull();
  });

  it('rejects a replace effect whose word starts too near the section start for the onset search and crossfade', () => {
    // 120 bpm: "Go" at beat 0 leaves 0 s; 0.12 s is needed (0.11 s onset slack + 0.01 s crossfade)
    for (const effect of ['hardTune', 'telephone', 'underwater'] as const) {
      expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 1, effect }), lines, BPM)).toMatch(/before its first word inside the section/u);
    }
    // an add effect is not held to it, but a reverse swell must not start before the song does (review ruling)
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell' }), lines, BPM)).toMatch(/before the song starts/u);
    // 0.25 beats = 0.125 s is enough
    const t = song([{ name: 'verse1', bars: 2, notes: [n(0.25, 1, 'Go')] }]);
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'telephone' }), linesOf(t), BPM)).toBeNull();
  });

  it('throws on a candidate naming a line that does not exist', () => {
    expect(() => fitsMelody(cand({ segment: 'verse1', line: 7, firstNote: 0, lastNote: 0, effect: 'hardTune' }), lines, BPM)).toThrow(/verse1 line 7/u);
  });
});

describe('hardTuneEnd (the hard tune span runs through the sung extension and the release, owner 2026-11-29)', () => {
  // 120 bpm: a beat is 0.5 s. The release (0.3 s) is 0.6 beats, the service's lock reach (0.75 s) 1.5 beats past the
  // last note's written end, the replace gap before a next note (0.13 s: 2 crossfades + the onset slack) 0.26 beats,
  // the take's tail (2 s) 4 beats less the 0.02-beat crossfade handle.
  /** "A B C" rising (2 changes), written 1..3 in a section of `beats` beats, the last note sung to `sungLast`. */
  const line = (sungLast: number, beats = 16, segment = 'verse1', sectionStart = 0): Line => ({
    segment, index: 0, notes: [n(1, 0.5, 'A', 60), n(1.5, 0.5, 'B', 62), n(2, 1, 'C', 64)],
    sungEnds: [1.5, 2, sungLast], text: 'A B C', sectionBeats: beats, sectionStart,
  });
  const next = (at: number, segment = 'verse1', sectionStart = 0, beats = 16): Line => ({
    segment, index: segment === 'verse1' ? 1 : 0, notes: [n(at, 1, 'D', 60)], sungEnds: [at + 1], text: 'D', sectionBeats: beats, sectionStart,
  });
  const tune = { segment: 'verse1', line: 0, firstNote: 0, lastNote: 2, effect: 'hardTune' as const };

  it('is the last note\'s sung end plus the release', () => {
    const l = line(3.4);
    expect(hardTuneEnd(l, [l], BPM)).toBeCloseTo(4.0, 9);
  });

  it('is capped at the lock reach, 0.75 s past the last note\'s written end', () => {
    const l = line(4);
    expect(hardTuneEnd(l, [l], BPM)).toBeCloseTo(4.5, 9);
  });

  it('is capped 0.13 s before the next sung note, in the section or the next section', () => {
    const l = line(3.6);
    expect(hardTuneEnd(l, [l, next(4.2)], BPM)).toBeCloseTo(4.2 - 0.26, 9);
    // the next section's first note at its beat 0 (song beat 4)
    const short = line(3.5, 4);
    expect(hardTuneEnd(short, [short, next(0, 'chorus1', 4, 8)], BPM)).toBeCloseTo(4 - 0.26, 9);
  });

  it('is capped by the take (its section plus 2 s, less the crossfade handle)', () => {
    // a note written past the section end (2 beats): the take ends at 2 + 4 beats
    const l: Line = { ...line(5.5, 2), notes: [n(1, 0.5, 'A', 60), n(1.5, 0.5, 'B', 62), n(2, 3, 'C', 64)] };
    expect(hardTuneEnd(l, [l], BPM)).toBeCloseTo(6 - 0.02, 9);
  });

  it('never ends before the voice stops singing the line', () => {
    const l = line(3.9);
    expect(hardTuneEnd(l, [l, next(4)], BPM)).toBeCloseTo(3.9, 9);
  });

  it('is the end of a hard tune\'s extent, so spacing and overlap checks use it', () => {
    const l = line(3.4);
    expect(extent(cand(tune), [l], BPM)).toEqual([1, hardTuneEnd(l, [l], BPM)]);
    // a telephone on the same line still ends where the voice stops
    expect(extent(cand({ ...tune, effect: 'telephone' }), [l], BPM)).toEqual([1, 3.4]);
  });

  it('throws on a line whose sung ends do not match its notes', () => {
    const l = line(3.4);
    expect(() => hardTuneEnd({ ...l, sungEnds: [1.5, 2] }, [l], BPM)).toThrow(/3 notes but 2 sung ends/u);
  });
});

describe('momentWords', () => {
  it('is the word for a word effect and the whole line for a line effect', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Call-'), n(1, 1, 'Ing'), n(2, 1, 'You')] }]);
    const lines = linesOf(s);
    expect(momentWords(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 1, effect: 'stutter' }), lines)).toBe('Calling');
    expect(momentWords(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 2, effect: 'underwater' }), lines)).toBe('Calling You');
  });
});

describe('chooseMoments', () => {
  /** Sections of 8 bars with three 2-beat lines each (beats 1, 9, 17), each line rising over three notes (2 pitch
   *  changes: hard tune fits) and sung to a beat after its end. */
  function many(sections: number): { s: Song; lines: Line[] } {
    const line = (at: number) => [n(at, 0.5, 'One', 60), n(at + 0.5, 0.5, 'Two', 62), n(at + 1, 1, 'Three', 64)];
    const secs = Array.from({ length: sections }, (_, i) => ({ name: `verse${i + 1}`, bars: 8, notes: [...line(1), ...line(9), ...line(17)] }));
    const s = song(secs);
    return { s, lines: linesOf(s) };
  }
  /** A line effect on a whole line of many(). */
  const whole = (segment: string, line: number, effect: 'telephone' | 'underwater' | 'hardTune', strength = 1) => cand({ segment, line, firstNote: 0, lastNote: 2, effect, strength });

  it('keeps a reverse swell on a chorus word at beat 0 after an unsung section', () => {
    const s = song([{ name: 'verse1', bars: 2 }, { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), n(3, 1, 'On'), n(4, 1, 'And'), n(5, 1, 'On'), n(6, 1.75, 'Now')] }]);
    const lines = linesOf(s);
    const { chosen } = chooseMoments(melodyCandidates(s, lines, NO_TITLE), lines, BPM);
    expect(chosen.filter((c) => c.effect === 'reverseSwell').map((c) => [c.segment, c.firstNote, c.on])).toEqual([['chorus1', 0, true]]);
  });

  it('keeps a reverse swell on a chorus word at beat 0 (the case it is for: its swell rises before the section)', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'So')] }, { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), n(3, 1, 'On'), n(4, 1, 'And'), n(5, 1, 'On'), n(6, 1.75, 'Now')] }]);
    const lines = linesOf(s);
    const { chosen } = chooseMoments(melodyCandidates(s, lines, NO_TITLE), lines, BPM);
    expect(chosen.filter((c) => c.effect === 'reverseSwell').map((c) => [c.segment, c.firstNote, c.on])).toEqual([['chorus1', 0, true]]);
  });

  it('drops overlaps, counting the beat a stutter takes before its word', () => {
    // line 0 "Go now" is sung to 3 and the echoes of a throw on "Now" run 3 beats more, to 6; line 1 "Wait" starts at
    // 6.5: only the stutter's beat (5.5..6.5) overlaps them
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(6.5, 1, 'Wait')] }]);
    const lines = linesOf(s);
    const throwNow = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'delayThrow', strength: 3 });
    const stutter = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'stutter', strength: 1 });
    const { chosen, dropped } = chooseMoments([throwNow, stutter], lines, BPM);
    expect(chosen.map((c) => c.effect)).toEqual(['delayThrow']);
    expect(dropped).toEqual([{ c: stutter, why: expect.stringMatching(/too close to the delayThrow/u) }]);
  });

  it('measures a stutter\'s free beat from where the voice stops, not the written end', () => {
    // "Now" ends at 2 as written; the voice sings it on to 3 ("Wait" at 4.5 leaves room for the beat and a breath),
    // so "Wait" at 4 (2 beats after the written end) has only 1 beat after the voice: too little with the onset slack
    const near = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(4, 1, 'Wait')] }]);
    const stutter = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'stutter' });
    expect(linesOf(near)[0]!.sungEnds).toEqual([1, 3]);
    expect(fitsMelody(stutter, linesOf(near), BPM)).toMatch(/after the voice stops/u);
    const far = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(4.5, 1, 'Wait')] }]);
    expect(fitsMelody(stutter, linesOf(far), BPM)).toBeNull();
  });

  it('drops overlaps across sections in song time, counting a delay throw\'s echoes', () => {
    // verse1 (8 beats): "Home" ends at beat 4 and is sung to 5, its echoes run 3 beats more, to 8; chorus1 starts at
    // 8 and its swell rises from 6
    const s = song([
      { name: 'verse1', bars: 2, notes: [n(1, 1, 'Go'), n(2, 2, 'Home')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    const lines = linesOf(s);
    const thrown = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'delayThrow', strength: 3 });
    const swell = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell', strength: 1 });
    // the swell leads into the chorus: it ranks first, and the stronger throw yields to it
    const r = chooseMoments([thrown, swell], lines, BPM);
    expect(r.chosen.map((c) => c.effect)).toEqual(['reverseSwell']);
    expect(r.dropped).toEqual([{ c: thrown, why: expect.stringMatching(/too close to the reverseSwell on "Here", which leads into the chorus/u) }]);
    // with the verse 1 bar longer the swell (from beat 10) clears the echoes (to 8)
    const longer = song([
      { name: 'verse1', bars: 3, notes: [n(1, 1, 'Go'), n(2, 2, 'Home')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    expect(chooseMoments([thrown, swell], linesOf(longer), BPM).chosen).toHaveLength(2);
  });

  it('ticks every one of fewer than 6 moments on lines not next to each other', () => {
    const { lines } = many(2);
    const cands = [whole('verse1', 0, 'hardTune'), whole('verse1', 2, 'telephone'), whole('verse2', 1, 'underwater')];
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(dropped).toEqual([]);
    expect(chosen.map((c) => c.on)).toEqual([true, true, true]);
  });

  it('with every moment on lines in a row, ticks every other line', () => {
    const effects = ['telephone', 'underwater', 'hardTune', 'stutter', 'delayThrow', 'tapeStop'] as const;
    const ms = effects.map((effect, position) => ({ effect, position }));
    expect([...tickMoments(ms, (m) => m.position)].map((m) => m.position)).toEqual([0, 2, 4]);
  });

  it('counts a section\'s last line and the next section\'s first line as adjacent for the ticks', () => {
    const s = song([
      { name: 'verse1', bars: 4, notes: [n(1, 1, 'One'), n(9, 1, 'Two')] },
      { name: 'verse2', bars: 4, notes: [n(1, 1, 'Three'), n(9, 1, 'Four')] },
    ]);
    const lines = linesOf(s);
    const at = (segment: string, line: number, strength: number) => cand({ segment, line, firstNote: 0, lastNote: 0, effect: 'telephone', strength });
    // verse1's last line and verse2's first line are next to each other: only the stronger is ticked
    const { chosen } = chooseMoments([at('verse1', 1, 3), at('verse2', 0, 2), at('verse2', 1, 1)], lines, BPM);
    expect(chosen.map((c) => [c.segment, c.line, c.on])).toEqual([
      ['verse1', 1, true],
      ['verse2', 0, false],
      ['verse2', 1, true],
    ]);
  });

  it('suggests at most 3 of one effect and ticks at most 2 of them, naming the ones left out', () => {
    const { lines } = many(2);
    const cands = lines.slice(0, 5).map((l, i) => whole(l.segment, l.index, 'telephone', 5 - i));
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(chosen).toHaveLength(3);
    expect(chosen.filter((c) => c.on)).toHaveLength(2);
    expect(dropped.map((d) => d.why)).toEqual(['at most 3 telephone effects are suggested per song', 'at most 3 telephone effects are suggested per song']);
  });

  it('tickMoments keeps the ticks it is given and adds the next allowed ones in rank order', () => {
    const m = (position: number) => ({ position, effect: 'telephone' as const });
    const [a, b, c, d] = [m(0), m(1), m(3), m(5)];
    // b was ticked; a (next to b) is not added; c is; d is not (2 telephones ticked already)
    expect([...tickMoments([a, c, d, b], (x) => x.position, new Set([b]))]).toEqual([b, c]);
    expect([...tickMoments([a, c, d, b], (x) => x.position, new Set([b]))].length).toBe(2);
  });

  it('drops a candidate that does not fit the melody, naming why', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now')] }]);
    const bad = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow', source: 'lyrics' });
    const { chosen, dropped } = chooseMoments([bad], linesOf(s), BPM);
    expect(chosen).toEqual([]);
    expect(dropped[0]!.why).toMatch(/gap of at least 1 beat after/u);
  });

  it('keeps at most one per line, the stronger one', () => {
    const { lines } = many(1);
    const weak = whole('verse1', 0, 'telephone', 1.5);
    const strong = cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', strength: 2 });
    const { chosen, dropped } = chooseMoments([weak, strong], lines, BPM);
    expect(chosen.map((c) => c.effect)).toEqual(['delayThrow']);
    expect(dropped).toEqual([{ c: weak, why: expect.stringMatching(/another effect on this line/u) }]);
  });

  it('keeps 10, ticks 6, never ticks two on adjacent lines of a section, spreads across sections', () => {
    const { lines } = many(6);
    // one moment per line, the effects in turn (4 effects: at most 3 each fills 10), the strongest in verse1
    const effects = ['telephone', 'underwater', 'hardTune', 'delayThrow'] as const;
    const cands = lines.map((l, i) => {
      const effect = effects[i % 4]!;
      const strength = 10 - Number(l.segment.slice(5)) - l.index / 10;
      return effect === 'delayThrow' ? cand({ segment: l.segment, line: l.index, firstNote: 2, lastNote: 2, effect, strength }) : whole(l.segment, l.index, effect, strength);
    });
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(chosen).toHaveLength(10);
    expect(dropped).toHaveLength(8);
    expect(dropped.every((d) => /at most 10|at most 3 \w+ effects/u.test(d.why))).toBe(true);
    const on = chosen.filter((c) => c.on);
    for (const e of effects) {
      expect(chosen.filter((c) => c.effect === e).length).toBeLessThanOrEqual(3);
      expect(on.filter((c) => c.effect === e).length).toBeLessThanOrEqual(2);
    }
    expect(on).toHaveLength(6);
    const pos = (c: { segment: string; line: number }) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
    for (const a of on) for (const b of on) if (a !== b) expect(Math.abs(pos(a) - pos(b))).not.toBe(1);
    // round robin: every section has a tick
    expect(new Set(on.map((c) => c.segment)).size).toBe(6);
    // song order
    const order = chosen.map((c) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('ranks lyric cues first, whatever the strength', () => {
    const { lines } = many(2);
    const melody = lines.map((l) => whole(l.segment, l.index, 'underwater', 5));
    const lyric = cand({ segment: 'verse2', line: 2, firstNote: 0, lastNote: 2, effect: 'telephone', source: 'lyrics', strength: 0 });
    const { chosen } = chooseMoments([...melody, lyric], lines, BPM);
    expect(chosen.find((c) => c.segment === 'verse2' && c.line === 2)).toMatchObject({ effect: 'telephone', on: true });
  });

  it('keeps two replace effects of a section far enough apart for both crossfades and the onset search', () => {
    // at 240 bpm a beat is 0.25 s: "Now" is sung on to 3, and telephone on "Wait" (3.6) starts 0.6 beats = 0.15 s after
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0.5, 0.5, 'Go'), n(1, 1, 'Now'), n(3.6, 1, 'Wait')] }], 240);
    const lines = linesOf(s);
    const a = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 1, effect: 'underwater', strength: 2 });
    const b = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'telephone', strength: 1 });
    expect(chooseMoments([a, b], lines, 240).chosen).toHaveLength(2);
    // with "Wait" at 3.4 the voice stops at 2.9 (half a beat of breath): 0.125 s, under the 0.13 s a replace pair needs
    const near = song([{ name: 'verse1', bars: 2, notes: [n(0.5, 0.5, 'Go'), n(1, 1, 'Now'), n(3.4, 1, 'Wait')] }], 240);
    expect(chooseMoments([a, b], linesOf(near), 240).chosen).toHaveLength(1);
    // at 480 bpm a beat is 0.125 s: "Now" is sung to 2.5, half a beat (0.06 s) before "Wait": under the 0.13 s a replace pair needs
    const close = song([{ name: 'verse1', bars: 2, notes: [n(1, 0.5, 'Go'), n(1.5, 0.5, 'Now'), n(3, 1, 'Wait')] }], 480);
    const l2 = linesOf(close);
    const r = chooseMoments([a, cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'telephone', strength: 1 })], l2, 480);
    expect(r.chosen).toHaveLength(1);
    expect(r.dropped[0]!.why).toMatch(/too close to the underwater/u);
  });
});

describe('the add-on effects (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md)', () => {
  // 120 bpm: a beat is 0.5 s; the onset slack 0.11 s is 0.22 beats, the late onset 0.05 s 0.1 beats
  const kinds = (s: Song, effect: string) =>
    melodyCandidates(s, linesOf(s), NO_TITLE).filter((c) => c.effect === effect).map((c) => [c.segment, c.line, c.firstNote, c.lastNote, c.echoWords ?? null]);

  describe('lead-in stutter (Review Focus 1: its beat in the previous section)', () => {
    /** verse1 (8 beats) ends with "Far" at `at` (1 beat, sung on up to a beat but half a beat before the chorus);
     *  chorus1 starts with "Here" on its beat 0. */
    const across = (at: number) =>
      song([
        { name: 'verse1', bars: 2, notes: [n(0, 1, 'So'), n(at, 1, 'Far')] },
        { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go')] },
      ]);
    const lead = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'stutter' });

    it('fires on a chorus\'s first word at beat 0 when the previous section\'s sung end leaves a beat plus the onset slack', () => {
      // "Far" 4.5..5.5 is sung to 6.5: 1.5 beats of silence before the chorus (1.22 needed)
      const s = across(4.5);
      expect(linesOf(s)[1]!.sungEnds).toEqual([6.5]);
      expect(fitsMelody(lead, linesOf(s), BPM)).toBeNull();
      expect(kinds(s, 'stutter')).toContainEqual(['chorus1', 0, 0, 0, null]);
    });

    it('does not fire when SoulX\'s sung extension reaches into that beat (the written end alone would leave 2 beats)', () => {
      // "Far" 5..6 is sung to 7: 1 beat before the chorus, under 1.22
      const s = across(5);
      expect(linesOf(s)[1]!.sungEnds).toEqual([7]);
      expect(fitsMelody(lead, linesOf(s), BPM)).toMatch(/a beat plus 0.11 s without singing before the word.*1 beats after the voice stops \(in the section before\)/u);
    });

    it('is an add effect: no replace section-start rule, and its beat overlaps the previous section\'s effects in song time', () => {
      const s = across(4.5);
      const lines = linesOf(s);
      // "Far" sung to 6.5; a delay throw's echoes run 3 beats on, to 9.5, over the stutter's beat (from 8 - 1.22)
      const thrown = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'delayThrow', strength: 3 });
      // the stutter leads into the chorus: the throw yields to it
      const r = chooseMoments([thrown, { ...lead, strength: 1 }], lines, BPM);
      expect(r.chosen.map((c) => c.effect)).toEqual(['stutter']);
      expect(r.dropped[0]!.why).toMatch(/too close to the stutter on "Here", which leads into the chorus/u);
    });

    it('is suggested on a section\'s first word, a chorus\'s above a verse\'s', () => {
      const s = song([
        { name: 'verse1', bars: 2, notes: [n(2, 1, 'So')] },
        { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
      ]);
      const c = melodyCandidates(s, linesOf(s), NO_TITLE).filter((x) => x.effect === 'stutter');
      expect(c.map((x) => x.segment)).toEqual(['verse1', 'chorus1']);
      expect(c[1]!.strength).toBeGreaterThan(c[0]!.strength);
    });
  });

  describe('ping-pong stutter (Task P: the lead-in stutter\'s slices bounced hard left and right)', () => {
    const s = song([
      { name: 'verse1', bars: 2, notes: [n(2, 1, 'So')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
      { name: 'verse2', bars: 2, notes: [n(2, 1, 'So')] },
      { name: 'chorus2', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    const lines = linesOf(s);

    it('is suggested on every first word the lead-in stutter is, ranked just below it', () => {
      const all = melodyCandidates(s, lines, NO_TITLE);
      const at = (effect: string) => all.filter((c) => c.effect === effect).map((c) => [c.segment, c.line, c.firstNote, c.lastNote]);
      expect(at('pingPongStutter')).toEqual(at('stutter'));
      for (const p of all.filter((c) => c.effect === 'pingPongStutter')) {
        const lead = all.find((c) => c.effect === 'stutter' && c.segment === p.segment)!;
        expect(p.strength).toBeLessThan(lead.strength);
        // below the lead-in stutter, above everything else that ranked under it
        for (const o of all.filter((c) => c !== p && c !== lead && c.effect !== 'reverseSwell')) expect(o.strength < lead.strength && o.strength > p.strength).toBe(false);
      }
    });

    it('on a chorus\'s first word it is an alternative with the reverse swell and the lead-in stutter, after them', () => {
      const { chosen } = chooseMoments(melodyCandidates(s, lines, NO_TITLE), lines, BPM);
      const entries = chosen.filter((c) => c.segment.startsWith('chorus')).map((c) => [c.segment, c.effect, ...c.alternatives.map((a) => a.effect)]);
      expect(entries).toEqual([
        ['chorus1', 'reverseSwell', 'stutter', 'pingPongStutter'],
        ['chorus2', 'stutter', 'reverseSwell', 'pingPongStutter'],
      ]);
      // a section's first word ("So", also the line's last: a tape stop leads there): the lead-in stutter, then the
      // ping-pong one; before the first chorus "So" is also the last word before it, where the song's one dropout
      // (Task R4) sits beside them at a position of its own (the band, not the voice)
      expect(chosen.filter((c) => c.segment.startsWith('verse')).map((c) => [c.effect, ...c.alternatives.map((a) => a.effect)])).toEqual([
        ['dropout'],
        ['tapeStop', 'stutter', 'pingPongStutter'],
        ['tapeStop', 'stutter', 'pingPongStutter'],
      ]);
    });
  });

  describe('word stutter (Review Focus 3)', () => {
    const at = (notes: SungNote[]) => linesOf(song([{ name: 'chorus1', bars: 4, notes }]));
    const ws = (firstNote: number, lastNote: number) => cand({ segment: 'chorus1', line: 0, firstNote, lastNote, effect: 'wordStutter' });

    it('fires on a two-syllable word whose first note is long enough for its slices and the compression', () => {
      // "No-tice" 1..3, sung to 4: first note 1 beat (3 slices of 1/16), the word 2.9 beats after a late onset
      expect(fitsMelody(ws(0, 1), at([n(1, 1, 'No-'), n(2, 1, 'Tice')]), BPM)).toBeNull();
    });

    it('refuses a word whose first note is shorter than the slices it repeats, allowing for a late onset', () => {
      // a first note of half a beat (0.25 s) gets 2 slices (0.25 s), but the onset may be found 0.05 s late
      expect(fitsMelody(ws(0, 1), at([n(1, 0.5, 'No-'), n(1.5, 1.5, 'Tice')]), BPM)).toMatch(/first note .* shorter than its 2 slices/u);
    });

    it('refuses a word under the shape: a first note under half a beat, a one-syllable word under a beat', () => {
      expect(fitsMelody(ws(0, 1), at([n(1, 0.25, 'No-'), n(1.25, 2, 'Tice')]), BPM)).toMatch(/first note lasts at least half a beat/u);
      expect(fitsMelody(ws(0, 0), at([n(1, 0.75, 'Go'), n(1.75, 1, 'Now')]), BPM)).toMatch(/at least 2 syllables, or one lasting at least a beat/u);
    });

    it('refuses a word it would play more than twice as fast after its slices (fx.py WORD_STUTTER_MAX_FACTOR)', () => {
      // "Go" 1..2 (stopped by "Now"): 3 slices (0.375 s) of a word 0.45 s long after a late onset: 6 times faster
      expect(fitsMelody(ws(0, 0), at([n(1, 1, 'Go'), n(2, 1, 'Now')]), BPM)).toMatch(/6\.00 times faster .* limit 2/u);
      // "Go" 1..3 (stopped by "Now"): 3 slices of a word 0.95 s long: 1.65 times
      expect(fitsMelody(ws(0, 0), at([n(1, 2, 'Go'), n(3, 1, 'Now')]), BPM)).toBeNull();
    });

    it('is a replace effect: not too near the section start', () => {
      expect(fitsMelody(ws(0, 1), at([n(0, 1, 'No-'), n(1, 1, 'Tice')]), BPM)).toMatch(/before its first word inside the section/u);
    });

    it('is no longer suggested, even on a word that fits (owner 2026-11-29: in-word stutters make no impact)', () => {
      const notes = [n(1, 0.5, 'Did'), n(1.5, 0.5, 'You'), n(2, 1, 'No-'), n(3, 1, 'Tice')];
      const s = song([{ name: 'verse1', bars: 4, notes }, { name: 'chorus1', bars: 4, notes }]);
      expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 3, effect: 'wordStutter' }), linesOf(s), BPM)).toBeNull();
      expect(melodyCandidates(s, linesOf(s), NO_TITLE).filter((x) => x.effect === 'wordStutter')).toEqual([]);
    });
  });

  describe('reverse swell (owner 2026-11-29: into a word on a bar\'s first beat)', () => {
    it('fires on a line\'s first word on a downbeat, not off it', () => {
      const lines = linesOf(song([{ name: 'verse1', bars: 4, notes: [n(4, 1, 'Here'), n(9, 1, 'Now')] }]));
      expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell' }), lines, BPM)).toBeNull();
      expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'reverseSwell' }), lines, BPM)).toMatch(/bar's first beat/u);
    });

    it('takes turns with the lead-in stutter over the choruses: the first chorus swells, the second stutters', () => {
      const chorus = [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go')];
      const s = song([
        { name: 'verse1', bars: 2, notes: [n(1, 1, 'So')] },
        { name: 'chorus1', bars: 2, notes: chorus },
        { name: 'verse2', bars: 2, notes: [n(1, 1, 'So')] },
        { name: 'chorus2', bars: 2, notes: chorus },
      ]);
      const lines = linesOf(s);
      const { chosen } = chooseMoments(melodyCandidates(s, lines, NO_TITLE), lines, BPM);
      expect(chosen.filter((c) => c.segment.startsWith('chorus')).map((c) => [c.segment, c.effect])).toEqual([
        ['chorus1', 'reverseSwell'],
        ['chorus2', 'stutter'],
      ]);
    });
  });

  describe('echo (Review Focus 2) and reverb throw', () => {
    // "Did You Know" 1..3, sung to 4; "Yes" at 7.25: a gap of 3.25 beats (from 2 s to 3.625 s)
    const s = song([{ name: 'verse1', bars: 4, notes: [n(1, 0.5, 'Did'), n(1.5, 0.5, 'You'), n(2, 1, 'Know'), n(7.25, 1, 'Yes')] }]);
    const lines = linesOf(s);
    const echo = (echoWords: number, note = 2) => cand({ segment: 'verse1', line: 0, firstNote: note, lastNote: note, effect: 'echo', echoWords });

    it('copies the most of the line\'s last words whose copy, moved to the next 1/8, ends by the gap end (the tail rings on)', () => {
      // 2 words (from 0.75 s, perhaps found 0.11 s early): moved 6 eighths, the copy ending 2 + 1.5 = 3.5 s, before
      // 3.625 s; 3 words (from 0.5 s): moved 7 eighths, ending 3.75 s, after it
      expect(echoWordsThatFit(echo(3), lines, BPM)).toBe(2);
      expect(echoWordsThatFit(echo(1), lines, BPM)).toBe(1);
      expect(fitsMelody(echo(3), lines, BPM)).toBeNull();
      const { chosen } = chooseMoments([echo(3)], lines, BPM);
      expect(chosen.map((c) => c.echoWords)).toEqual([2]);
      expect(momentWords(chosen[0]!, lines)).toBe('You Know');
      // with "Yes" at 6 (3 s) not even one word fits: its copy ends at 2 + 1.25 = 3.25 s
      const near = linesOf(song([{ name: 'verse1', bars: 4, notes: [n(1, 0.5, 'Did'), n(1.5, 0.5, 'You'), n(2, 1, 'Know'), n(6, 1, 'Yes')] }]));
      expect(fitsMelody(echo(3), near, BPM)).toMatch(/an echo of 1 word needs .* the gap ends at beat 6/u);
    });

    it('its tail (1.2 s) under the next line clashes with an add effect on that line\'s first word only', () => {
      // the gap ends at "Yes" (7.25), the tail rings on to 9.65
      const dt = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'delayThrow', strength: 1 });
      const r = chooseMoments([{ ...echo(3), strength: 3 }, dt], lines, BPM);
      expect(r.chosen.map((c) => c.effect)).toEqual(['echo']);
      expect(r.dropped[0]!.why).toMatch(/too close to the echo/u);
      const tel = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'telephone', strength: 1 });
      expect(chooseMoments([{ ...echo(3), strength: 3 }, tel], lines, BPM).chosen).toHaveLength(2);
    });

    it('is suggested on a line end with up to 3 words', () => {
      expect(kinds(s, 'echo').filter((k) => k[1] === 0)).toEqual([['verse1', 0, 2, 2, 3]]);
    });

    it('refuses a word that is not the line\'s last, and a gap under a beat', () => {
      expect(fitsMelody(echo(1, 1), lines, BPM)).toMatch(/an echo goes on the last word of a line/u);
      const tight = linesOf(song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Know'), n(3, 1, 'Yes')] }]));
      expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'echo', echoWords: 1 }), tight, BPM)).toMatch(/gap of at least 1 beat/u);
    });

    it('throws on an echo with no word count, or a word count on another effect', () => {
      expect(() => fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'echo' }), lines, BPM)).toThrow(/echoWords/u);
      expect(() => fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', echoWords: 1 }), lines, BPM)).toThrow(/echoWords/u);
    });

    it('ends its gap at the section end, and must not run into the next section\'s first line', () => {
      // verse1 (8 beats): "Know" 5..6 is sung to 7 (half a beat before the chorus's "Here" at 0): 1 beat to the
      // section end, too little for an echo, enough for a reverb throw
      const edge = song([
        { name: 'verse1', bars: 2, notes: [n(4, 0.5, 'Did'), n(4.5, 0.5, 'You'), n(5, 1, 'Know')] },
        { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here')] },
      ]);
      const l = linesOf(edge);
      expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'echo', echoWords: 3 }), l, BPM)).toMatch(/the gap ends at beat 8/u);
      expect(kinds(edge, 'echo').filter((k) => k[0] === 'verse1')).toEqual([]);
      const rt = cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'reverbThrow' });
      expect(fitsMelody(rt, l, BPM)).toBeNull();
      expect(gapParams(rt, l)).toEqual({ gapEnd: 8 });
    });

    it('gapParams: an echo\'s copied words\' start, the gap from the line\'s sung end to the next note', () => {
      expect(gapParams(echo(2), lines)).toEqual({ wordsStart: 1.5, gapStart: 4, gapEnd: 7.25 });
      expect(gapParams(cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'reverbThrow' }), lines)).toEqual({ gapEnd: 7.25 });
      expect(() => gapParams(cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow' }), lines)).toThrow(/delayThrow/u);
    });

    it('reverb throw: the last word of a line with at least a beat after the voice stops', () => {
      const rt = (note: number) => cand({ segment: 'verse1', line: 0, firstNote: note, lastNote: note, effect: 'reverbThrow' });
      expect(fitsMelody(rt(2), lines, BPM)).toBeNull();
      expect(fitsMelody(rt(1), lines, BPM)).toMatch(/a reverb throw goes on the last word of a line/u);
      const tight = linesOf(song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Know'), n(3, 1, 'Yes')] }]));
      expect(fitsMelody(rt(0), tight, BPM)).toMatch(/gap of at least 1 beat/u);
    });

    it('reverb throw: its ring under the next line (2 s) clashes with an add effect on that line\'s first word only', () => {
      // "Know" sung to 3, the gap ends at "Yes" (9); the ring runs on to 13
      const t = linesOf(song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Know'), n(9, 1, 'Yes')] }]));
      const rt = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverbThrow', strength: 3 });
      const dt = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'delayThrow', strength: 1 });
      const r = chooseMoments([rt, dt], t, BPM);
      expect(r.chosen.map((c) => c.effect)).toEqual(['reverbThrow']);
      expect(r.dropped[0]!.why).toMatch(/too close to the reverbThrow/u);
      const tel = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'telephone', strength: 1 });
      expect(chooseMoments([rt, tel], t, BPM).chosen).toHaveLength(2);
    });

    it('an echo that fits wins its line end, ahead of the delay and reverb throws, in a chorus too', () => {
      for (const segment of ['verse1', 'chorus1']) {
        const t = song([{ name: 'verse0', bars: 1 }, { name: segment, bars: 4, notes: [n(1, 0.5, 'Did'), n(1.5, 0.5, 'You'), n(2, 1, 'Know'), n(7.25, 1, 'Yes'), n(9, 1, 'Now')] }]);
        const tl = linesOf(t);
        const ends = melodyCandidates(t, tl, NO_TITLE).filter((c) => c.line === 0 && ['delayThrow', 'echo', 'reverbThrow', 'tapeStop'].includes(c.effect));
        const echo = ends.find((c) => c.effect === 'echo')!;
        for (const other of ends.filter((c) => c !== echo)) expect(echo.strength).toBeGreaterThan(other.strength);
        const { chosen } = chooseMoments(ends, tl, BPM);
        expect(chosen.map((c) => [c.effect, c.echoWords])).toEqual([['echo', 2]]);
      }
    });

    it('where no echo fits, a delay throw, a reverb throw and a tape stop take turns over the line ends', () => {
      // three lines, each sung to 2 beats before the next singing: too little for an echo's copy
      const t = song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'One'), n(2, 1, 'Two'), n(6, 1, 'Three'), n(7, 1, 'Four'), n(11, 1, 'Five'), n(12, 1, 'Six')] }]);
      const tl = linesOf(t);
      const cands = melodyCandidates(t, tl, NO_TITLE).filter((c) => ['delayThrow', 'echo', 'reverbThrow', 'tapeStop'].includes(c.effect));
      expect(cands.some((c) => c.effect === 'echo')).toBe(false);
      const { chosen } = chooseMoments(cands, tl, BPM);
      expect(chosen.map((c) => [c.line, c.effect])).toEqual([[0, 'delayThrow'], [1, 'reverbThrow'], [2, 'tapeStop']]);
    });
  });

  it('caps each effect at 3 suggestions and 2 ticks: a delay throw, an echo and a reverb throw count separately', () => {
    // 4 sections of three lines 12 beats apart (each "One Two Three", "Three" 4 beats in and sung to 6, 6 beats
    // before the next line: a reverb throw's 2 s ring ends where the next line's "Three" starts)
    const line = (at: number) => [n(at, 2, 'One', 60), n(at + 2, 2, 'Two', 60), n(at + 4, 1, 'Three', 60)];
    const s = song(Array.from({ length: 4 }, (_, i) => ({ name: `verse${i + 1}`, bars: 10, notes: [...line(1), ...line(13), ...line(25)] })));
    const lines = linesOf(s);
    const effects = ['delayThrow', 'echo', 'reverbThrow'] as const;
    const cands = lines.map((l, i) =>
      cand({ segment: l.segment, line: l.index, firstNote: 2, lastNote: 2, effect: effects[i % 3]!, strength: 20 - i, ...(effects[i % 3] === 'echo' ? { echoWords: 1 } : {}) }),
    );
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(dropped.map((d) => d.why).sort()).toEqual([
      'at most 3 delayThrow effects are suggested per song',
      'at most 3 echo effects are suggested per song',
      'at most 3 reverbThrow effects are suggested per song',
    ]);
    for (const e of effects) {
      expect(chosen.filter((c) => c.effect === e)).toHaveLength(3);
      expect(chosen.filter((c) => c.effect === e && c.on).length).toBeLessThanOrEqual(2);
    }
  });
});

describe('review fixes (2026-11-29)', () => {
  /** A line of k + 1 notes alternating pitch (k changes: hard tune strength k / 2) from `at`. */
  const busy = (at: number, k: number) => Array.from({ length: k + 1 }, (_, i) => n(at + i * 0.5, 0.5, `W${i}`, i % 2 ? 62 : 60));

  it('a chorus entry effect is chosen and ticked after a busy verse, whose last line end yields to it', () => {
    // verse1: a hard-tune line (strength 4), then "So Far" sung to 12, 4 beats before the chorus; chorus1 opens on
    // its beat 0 (the reviewer's probe)
    const s = song([
      { name: 'verse1', bars: 4, notes: [...busy(0.5, 8), n(9, 1, 'So'), n(10, 1, 'Far')] },
      { name: 'chorus1', bars: 4, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), ...busy(6, 6)] },
    ]);
    const lines = linesOf(s);
    const { chosen, dropped } = chooseMoments(melodyCandidates(s, lines, NO_TITLE), lines, BPM);
    const entry = chosen.find((c) => c.segment === 'chorus1' && c.line === 0)!;
    expect(entry).toMatchObject({ effect: 'reverseSwell', on: true });
    // "Far" keeps an effect that does not ring under the swell, or none, each refusal named
    const farEnd = dropped.filter((d) => d.c.segment === 'verse1' && d.c.line === 1 && /leads into the chorus/u.test(d.why)).map((d) => d.c.effect);
    expect(farEnd.length).toBeGreaterThan(0);
    // (the dropout, Task R4, is on the band: it never rings under the swell)
    for (const c of chosen.filter((x) => x.segment === 'verse1' && x.line === 1)) expect(['dropout', 'tapeStop']).toContain(c.effect);
  });

  it('widens a reverse swell\'s extent by the onset slack (it ends at the onset as found)', () => {
    // "Home" 1..1.9 sung to 2.9: a delay throw's echoes end at 5.9, inside the 0.22 beats before the swell's 2 beats
    const s = song([
      { name: 'verse1', bars: 2, notes: [n(1, 0.9, 'Home')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    const lines = linesOf(s);
    const thrown = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow', strength: 3 });
    const swell = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell', strength: 1 });
    expect(chooseMoments([thrown, swell], lines, BPM).chosen.map((c) => c.effect)).toEqual(['reverseSwell']);
  });

  it('a reverb throw\'s ring clashes with any add effect starting under it, not only on the next line\'s first word', () => {
    // "Know" sung to 3; the gap ends at "Yes" (9) and the ring at 13; "Now" (10) ends the next line
    const t = linesOf(song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Know'), n(9, 1, 'Yes'), n(10, 1, 'Now')] }]));
    const rt = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverbThrow', strength: 3 });
    const dt = cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1, effect: 'delayThrow', strength: 1 });
    const r = chooseMoments([rt, dt], t, BPM);
    expect(r.chosen.map((c) => c.effect)).toEqual(['reverbThrow']);
    expect(r.dropped[0]!.why).toMatch(/too close to the reverbThrow/u);
  });

  it('an echo clashes with an entry effect only where its copy and tail still sound, not over the silent rest of its gap', () => {
    // verse1 (16 beats): "Know" sung to 3, its copy ends by 5.5 and its tail by 7.9; the gap runs to the section end
    // (16), the chorus's swell rises from 13.78
    const s = song([
      { name: 'verse1', bars: 4, notes: [n(1, 1, 'Know')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    const lines = linesOf(s);
    const echo = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'echo', echoWords: 1 });
    const swell = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell' });
    expect(chooseMoments([echo, swell], lines, BPM).chosen.map((c) => c.effect)).toEqual(['echo', 'reverseSwell']);
    // with the verse 2 bars long, the tail (to 7.9) rings under the swell (from 5.78)
    const short = linesOf(song([
      { name: 'verse1', bars: 2, notes: [n(1, 1, 'Know')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]));
    expect(chooseMoments([echo, swell], short, BPM).chosen.map((c) => c.effect)).toEqual(['reverseSwell']);
  });

  it('refuses a lead-in stutter above 250 bpm and a word stutter above 166 bpm', () => {
    const lead = (bpm: number) => {
      const s = song([{ name: 'verse1', bars: 4, notes: [n(4, 1, 'Go'), n(5, 1, 'Now')] }], bpm);
      return fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'stutter' }), linesOf(s), bpm);
    };
    expect(lead(250)).toBeNull();
    expect(lead(251)).toMatch(/at most 250 bpm/u);
    const ws = (bpm: number) => {
      const s = song([{ name: 'verse1', bars: 4, notes: [n(4, 2, 'No-'), n(6, 2, 'Tice')] }], bpm);
      return fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 1, effect: 'wordStutter' }), linesOf(s), bpm);
    };
    expect(ws(166)).toBeNull();
    expect(ws(167)).toMatch(/at most 166 bpm/u);
  });
});

describe('rejected and kept effects (owner 2026-11-29)', () => {
  /** Sections of 8 bars with three 2-beat lines each (beats 1, 9, 17): "One Two Three", rising (hard tune fits). */
  function many(sections: number): Line[] {
    const line = (at: number) => [n(at, 0.5, 'One', 60), n(at + 0.5, 0.5, 'Two', 62), n(at + 1, 1, 'Three', 64)];
    return linesOf(song(Array.from({ length: sections }, (_, i) => ({ name: `verse${i + 1}`, bars: 8, notes: [...line(1), ...line(9), ...line(17)] }))));
  }
  const whole = (segment: string, line: number, effect: 'telephone' | 'underwater' | 'hardTune', strength = 1) => cand({ segment, line, firstNote: 0, lastNote: 2, effect, strength });
  const sec = (beats: number) => (beats * 60) / BPM;

  it('drops a candidate the person rejected before (same section, effect and words), and only that one', () => {
    const lines = many(2);
    const cands = [whole('verse1', 0, 'telephone', 3), whole('verse1', 2, 'hardTune', 2), whole('verse2', 0, 'telephone', 1)];
    const rejected = [{ segment: 'verse1', effect: 'telephone' as const, words: 'One Two Three' }];
    const { chosen, dropped } = chooseMoments(cands, lines, BPM, { rejected });
    expect(chosen.map((c) => [c.segment, c.line, c.effect])).toEqual([['verse1', 2, 'hardTune'], ['verse2', 0, 'telephone']]);
    expect(dropped).toEqual([{ c: cands[0], why: 'you rejected this before' }]);
    // another effect on the same words, or the same effect in another section, is not a rejected one
    expect(chooseMoments(cands, lines, BPM, { rejected: [{ segment: 'verse1', effect: 'underwater', words: 'One Two Three' }] }).chosen).toHaveLength(3);
  });

  it('drops an echo whose copied words, as many as fit, were rejected, naming those words', () => {
    // "Yes" at beat 7.25: the gap after "Know" holds a copy of its last 2 words, not all 3
    const s = song([{ name: 'verse1', bars: 4, notes: [n(1, 0.5, 'Did'), n(1.5, 0.5, 'You'), n(2, 1, 'Know'), n(7.25, 1, 'Yes')] }]);
    const lines = linesOf(s);
    const echo = cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'echo', echoWords: 3, source: 'lyrics' });
    expect(echoWordsThatFit(echo, lines, BPM)).toBe(2);
    const { chosen, dropped } = chooseMoments([echo], lines, BPM, { rejected: [{ segment: 'verse1', effect: 'echo', words: 'You Know' }] });
    expect(chosen).toEqual([]);
    expect(dropped.map((d) => d.why)).toEqual(['you rejected this before']);
    // the drop is the fitted echo: the "left out" text names the words that matched, not the 3 it might have copied
    expect(momentWords(dropped[0]!.c, lines)).toBe('You Know');
  });

  it('counts kept effects as chosen: the one-per-line rule, the per-effect caps and the adjacency of ticks', () => {
    const lines = many(2);
    const kept = { ...whole('verse1', 0, 'telephone', 0), id: 'vocal-fx:verse1:telephone:aaaaaaaa' };
    // ranked round robin over the sections: underwater, verse2's first telephone, hard tune, verse2's second
    // telephone, verse1's telephone
    const cands = [
      whole('verse1', 0, 'underwater', 9), // the kept effect's line
      whole('verse1', 1, 'hardTune', 8), // next to the kept (ticked) effect: suggested, not ticked
      whole('verse1', 2, 'telephone', 7), // the 4th telephone with the kept one
      whole('verse2', 0, 'telephone', 6),
      whole('verse2', 2, 'telephone', 5), // the 3rd telephone ticked with the kept one: not ticked
    ];
    const { chosen, dropped, kept: out } = chooseMoments(cands, lines, BPM, { fixed: [kept] });
    expect(out).toEqual([{ id: kept.id, effect: 'telephone', position: 0 }]);
    // the kept one is not chosen again (it is not re-rendered)
    expect(chosen.map((c) => [c.segment, c.line, c.effect, c.on])).toEqual([
      ['verse1', 1, 'hardTune', false],
      ['verse2', 0, 'telephone', true],
      ['verse2', 2, 'telephone', false],
    ]);
    expect(chosen.map((c) => c.rank)).toEqual([2, 1, 3]); // the kept one is rank 0
    expect(dropped.map((d) => [d.c.segment, d.c.line, d.why])).toEqual([
      ['verse1', 0, 'an effect you kept is on this line'],
      ['verse1', 2, 'at most 3 telephone effects are suggested per song'],
    ]);
  });

  it('counts kept effects in the 10 suggestions and the 6 ticks, and no new effect overlaps a kept one', () => {
    const lines = many(5); // 15 lines, positions 0-14
    type E = 'telephone' | 'underwater' | 'hardTune' | 'delayThrow';
    const on = (i: number, effect: E, strength: number) => {
      const l = lines[i]!;
      return effect === 'delayThrow' ? cand({ segment: l.segment, line: l.index, firstNote: 2, lastNote: 2, effect, strength }) : whole(l.segment, l.index, effect, strength);
    };
    // 4 kept and ticked (one of each effect), on positions 0, 2, 4, 6
    const fixed = (['telephone', 'underwater', 'hardTune', 'delayThrow'] as const).map((e, k) => ({ ...on(2 * k, e, 0), id: `k${k}` }));
    // one candidate on each of positions 7-14, the effects in turn, the earlier the stronger
    const cycle: E[] = ['telephone', 'underwater', 'hardTune', 'delayThrow'];
    const cands = [7, 8, 9, 10, 11, 12, 13, 14].map((i) => on(i, cycle[(i - 7) % 4]!, 20 - i));
    const { chosen, dropped } = chooseMoments(cands, lines, BPM, { fixed });
    // ranked round robin over verse3 (7, 8), verse4 (9-11), verse5 (12-14): 7, 9, 12, 8, 10, 13 fill the 10 with the 4
    // kept; 11 and 14 are left out. Ticked: the 4 kept, then 9 and 12 (7 is next to the kept 6) make 6.
    expect(chosen.map((c) => [c.position, c.effect, c.on])).toEqual([
      [7, 'telephone', false],
      [8, 'underwater', false],
      [9, 'hardTune', true],
      [10, 'delayThrow', false],
      [12, 'underwater', true],
      [13, 'hardTune', false],
    ]);
    expect(chosen.length + fixed.length).toBe(10);
    expect(chosen.filter((c) => c.on).length + fixed.length).toBe(6);
    expect(dropped.map((d) => [lines.findIndex((l) => l.segment === d.c.segment && l.index === d.c.line), d.why])).toEqual([
      [11, 'at most 10 effects are suggested per song'],
      [14, 'at most 10 effects are suggested per song'],
    ]);

    // a new replace line overlapping a kept delay throw's echoes is too close to it
    const s = song([{ name: 'verse1', bars: 4, notes: [n(1, 0.5, 'One'), n(1.5, 0.5, 'Two'), n(2, 1, 'Three'), n(5, 1, 'Go'), n(6, 1, 'Now')] }]);
    const ls = linesOf(s);
    const tel = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'telephone' });
    expect(chooseMoments([tel], ls, BPM).chosen).toHaveLength(1);
    const throwKept = { ...cand({ segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow' }), id: 'k' };
    const { chosen: c2, dropped: d2 } = chooseMoments([tel], ls, BPM, { fixed: [throwKept] });
    expect(c2).toEqual([]);
    expect(d2[0]!.why).toMatch(/too close to the delayThrow on "Three"/u);
  });

  it('finds a kept effect on the second of two identical lines, its start in take time (delay and onset lead)', () => {
    // "Go Now" twice in one section, at beats 1 and 4 (a 1-beat gap between them splits the lines)
    const ls = linesOf(song([{ name: 'chorus1', bars: 2, notes: [n(1, 1, 'Go'), n(2, 0.5, 'Now'), n(4, 1, 'Go'), n(5, 0.5, 'Now')] }]));
    expect(ls.map((l) => l.text)).toEqual(['Go Now', 'Go Now']);
    // the service's start of the second line's "Go": its score time, plus the take's 6 ms delay, less the 0.03 s lead
    const startSec = sec(4) + TAKE_DELAY_MS / 1000 - 0.03;
    expect(fixedMoment({ id: 'x', segment: 'chorus1', rap: false, effect: 'wordStutter', words: 'Go', startSec, endSec: startSec + 0.5 }, ls, BPM)).toMatchObject({ line: 1, firstNote: 0 });
    expect(fixedMoment({ id: 'y', segment: 'chorus1', rap: false, effect: 'telephone', words: 'Go Now', startSec, endSec: startSec + 1 }, ls, BPM)).toMatchObject({ line: 1 });
    // where the frame decides: 1.245 s read as score time is beat 2.49, nearer the first line's 1; back in score time at
    // the onset (+0.024 s) it is beat 2.538, nearer the second line's 4
    expect(fixedMoment({ id: 'z', segment: 'chorus1', rap: false, effect: 'telephone', words: 'Go Now', startSec: 1.245, endSec: sec(4) }, ls, BPM)).toMatchObject({ line: 1 });
  });

  it('finds a kept artifact\'s moment by its section, effect, words and time', () => {
    const lines = many(1); // three lines "One Two Three" at beats 1, 9, 17
    const at = (effect: Parameters<typeof fixedMoment>[0]['effect'], words: string, startSec: number, endSec: number) =>
      fixedMoment({ id: 'x', segment: 'verse1', rap: false, effect, words, startSec, endSec }, lines, BPM);
    expect(at('telephone', 'One Two Three', sec(9) - 0.03, sec(11))).toMatchObject({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 2, effect: 'telephone', id: 'x' });
    expect(at('delayThrow', 'Three', sec(18) - 0.03, sec(23))).toMatchObject({ line: 2, firstNote: 2, lastNote: 2 });
    // an echo's patch lies in the gap after its line; its words name how many it copies
    expect(at('echo', 'Two Three', sec(3.5), sec(6))).toMatchObject({ line: 0, firstNote: 2, lastNote: 2, echoWords: 2 });
    expect(() => at('telephone', 'Four Five', sec(9), sec(11))).toThrow(/telephone on "Four Five" in verse1.*no sung line/u);
  });
});

describe('the same moment in the other sections of its type (owner 2026-11-29)', () => {
  // "Notice me" then a 2-beat gap, "Notice" again on line 2 (chorus1 and chorus3); chorus2 sings it once; the bridge
  // sings it but is another type; "Hook" is a chorus by its stored type
  const notice = (words: string[]) => [n(0, 1, 'No-'), n(1, 1, 'Tice'), n(2, 1, words[0]!), ...(words[1] ? [n(6, 1, 'No-'), n(7, 1, 'Tice')] : [])];
  const s = song([
    { name: 'verse1', bars: 2, notes: [n(0, 1, 'Hi')] },
    { name: 'chorus1', bars: 4, notes: notice(['Me', 'again']) },
    { name: 'chorus2', bars: 4, notes: notice(['Me']) },
    { name: 'bridge1', bars: 4, notes: notice(['Me']) },
    { name: 'Hook', bars: 4, notes: [n(0, 2, 'Oh')] },
    { name: 'chorus3', bars: 4, notes: notice(['Me', 'again']) },
  ]);
  (s.songStructure as { name: string; type?: string }[])[4]!.type = 'chorus';
  const lines = linesOf(s);

  it('finds the other sections of the type, the stored type counting; none for a type it cannot tell', () => {
    expect(sameTypeSections(s, 'chorus1')).toEqual(['chorus2', 'Hook', 'chorus3']);
    expect(sameTypeSections(s, 'verse1')).toEqual([]);
    const odd = song([{ name: 'part1', bars: 4, notes: [n(0, 1, 'Hi')] }]);
    expect(sameTypeSections(odd, 'part1')).toBeUndefined();
    expect(() => sameTypeMatches(odd, linesOf(odd), cand({ segment: 'part1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow' }), [])).toThrow(/cannot be told/u);
  });

  it('puts the effect on the same words, on the same occurrence, and says why a section is skipped', () => {
    // the second "Notice" of chorus1 (line 1)
    const second = cand({ segment: 'chorus1', line: 1, firstNote: 0, lastNote: 1, effect: 'delayThrow' });
    const m = sameTypeMatches(s, lines, second, [{ segment: 'chorus3', rap: false, effect: 'reverbThrow', words: 'Notice' }]);
    expect(m).toEqual([
      { segment: 'chorus2', why: '“Notice” is sung there only once' },
      { segment: 'Hook', why: '“Notice” is not sung there' },
      { segment: 'chorus3', candidate: expect.objectContaining({ segment: 'chorus3', line: 1, firstNote: 0, lastNote: 1, effect: 'delayThrow' }) },
    ]);
    // the first "Notice" goes on chorus2's one; an effect already there on those words skips the section
    const first = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 1, effect: 'delayThrow' });
    const again = sameTypeMatches(s, lines, first, [{ segment: 'chorus3', rap: false, effect: 'delayThrow', words: 'Notice' }]);
    expect(again[0]).toEqual({ segment: 'chorus2', candidate: expect.objectContaining({ line: 0, firstNote: 0, lastNote: 1 }) });
    expect(again[2]).toEqual({ segment: 'chorus3', why: 'it already has this effect on “Notice”' });
    // a line effect matches the line's text, an echo its copied words
    const tel = sameTypeMatches(s, lines, cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 2, effect: 'telephone' }), []);
    expect(tel.map((x) => ('candidate' in x ? x.candidate.line : x.why))).toEqual([0, '“Notice Me” is not sung there', 0]);
  });

  it('copies each chosen moment into the other sections of its type, ticked like it, outside every cap; skips are named', () => {
    const chosen = [{ ...cand({ segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow' }), on: true, rank: 0, position: 1, alternatives: [] }];
    const { copies, skipped } = copyMoments(s, lines, BPM, chosen, { rejected: [{ segment: 'chorus3', effect: 'delayThrow', words: 'Me' }] });
    expect(copies.map((c) => [c.segment, c.line, c.firstNote, c.on, c.copyOf])).toEqual([['chorus2', 0, 2, true, 0]]);
    expect(skipped.map((x) => [x.segment, x.why])).toEqual([
      ['Hook', '“Me” is not sung there'],
      ['chorus3', 'you rejected this before'],
    ]);
    // a copy that would overlap a kept effect is skipped, naming it
    const kept = { ...cand({ segment: 'chorus2', line: 0, firstNote: 2, lastNote: 2, effect: 'reverbThrow' }), id: 'k' };
    const blocked = copyMoments(s, lines, BPM, chosen, { fixed: [kept] });
    expect(blocked.skipped.find((x) => x.segment === 'chorus2')!.why).toMatch(/too close to the reverbThrow on "Me", which is already in the song/u);
    // a section without a playing lead take (its lines left out) gets no copy
    const noChorus2 = copyMoments(s, lines.filter((l) => l.segment !== 'chorus2'), BPM, chosen);
    expect(noChorus2.skipped.find((x) => x.segment === 'chorus2')!.why).toBe('nothing is sung there on a playing lead take');
  });

  it('checks placed moments: no caps; only the hard rules refuse, the rules of taste warn; unticked suggestions make way', () => {
    const place = (segment: string, line: number, first: number, last: number, effect: Candidate['effect'], extra: Partial<Candidate> = {}) => cand({ segment, line, firstNote: first, lastNote: last, effect, ...extra });
    const existing = [{ ...place('chorus3', 1, 0, 1, 'reverbThrow'), id: 'old', displaceable: false }];
    // delay throws on one line end after another: placed, no per-effect cap or one-per-line rule applies
    const many = ['chorus1', 'chorus2', 'bridge1'].map((seg) => place(seg, 0, 2, 2, 'delayThrow'));
    const { accepted, refused } = checkPlaced(
      [...many, place('chorus3', 1, 0, 1, 'delayThrow'), place('chorus1', 0, 0, 1, 'tapeStop'), place('chorus1', 0, 2, 2, 'echo', { echoWords: 3 }), place('verse1', 0, 0, 0, 'delayThrow')],
      lines.filter((l) => l.segment !== 'verse1'),
      BPM,
      existing,
    );
    expect(accepted.map((a) => a.c)).toEqual(many);
    expect(accepted.every((a) => a.warnings.length === 0 && a.displaces.length === 0)).toBe(true);
    expect(refused.map((r) => [r.c.segment, r.c.effect, r.why])).toEqual([
      ['chorus3', 'delayThrow', 'too close to the reverbThrow on "Notice", which is already in the song'],
      // a replace span must start inside the take (fx.py): hard
      ['chorus1', 'tapeStop', expect.stringMatching(/^a tapeStop needs 0\.12 s before its first word/u)],
      // an echo's copy past the gap's end (fx.py): hard
      ['chorus1', 'echo', expect.stringMatching(/^an echo of 1 word needs/u)],
      ['verse1', 'delayThrow', 'its lead take does not play (sing the section, or unmute its take)'],
    ]);
    // a delay throw with too short a gap after it (taste): placed, with the rule as a warning; a pending, unticked
    // reverb throw in its way is displaced
    const tight = song([{ name: 'chorus1', bars: 4, notes: [n(0, 1, 'Go'), n(1.5, 1, 'Now')] }]);
    const tl = linesOf(tight);
    expect(tl).toHaveLength(1);
    const off = { ...cand({ segment: 'chorus1', line: 0, firstNote: 1, lastNote: 1, effect: 'reverbThrow' }), id: 'off', displaceable: true };
    const r = checkPlaced([cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow' })], tl, BPM, [off]);
    expect(r.refused).toEqual([]);
    expect(r.accepted[0]!.warnings).toEqual([expect.stringMatching(/^a delay throw needs a gap of at least 1 beat/u)]);
    expect(r.accepted[0]!.displaces).toEqual(['off']);
    // a suggestion run keeps the rule as a refusal
    expect(fitsMelody(cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'delayThrow' }), tl, BPM)).toMatch(/^a delay throw needs a gap/u);
  });

  it('an echo asked for more words than its line has is the same moment as one of the whole line', () => {
    // chorus2 line 0 is "Notice Me" (2 words): an echo of up to 3 words copies both
    const echo = cand({ segment: 'chorus2', line: 0, firstNote: 2, lastNote: 2, effect: 'echo', echoWords: 3 });
    const m = sameTypeMatches(s, lines, echo, []);
    expect(m.find((x) => x.segment === 'chorus1')).toEqual({ segment: 'chorus1', candidate: expect.objectContaining({ line: 0, echoWords: 2 }) });
  });

  it('measures the gap after a section\'s last word from where the voice stops, past the section end (fx.py reverb throw)', () => {
    // "Go" held to the bar line of a 1-bar section, nothing sung after: SoulX sings it a beat on, past the section end
    const last = song([{ name: 'chorus1', bars: 1, notes: [n(2, 2, 'Go')] }, { name: 'outro', bars: 2 }]);
    const ll = linesOf(last);
    expect(ll[0]!.sungEnds).toEqual([5]);
    const reverb = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverbThrow' });
    // the gap ends where the voice stops, never before it: fx.py gets gap_end_s >= word_end_s
    expect(gapParams(reverb, ll).gapEnd).toBe(5);
    expect(melodyCheck(reverb, ll, BPM)).toEqual({ refusal: null, warnings: [expect.stringMatching(/^a reverb throw needs a gap of at least 1 beat/u)] });
    // the delay throw and the echo measure the same gap: the delay throw only warns, the echo's copy has no room (hard)
    expect(melodyCheck({ ...reverb, effect: 'delayThrow' }, ll, BPM).refusal).toBeNull();
    expect(melodyCheck({ ...reverb, effect: 'echo', echoWords: 1 }, ll, BPM).refusal).toMatch(/^an echo of 1 word needs/u);
  });

  it('refuses a tape stop on a section\'s last word that would run past the take at a slow tempo (fx.py _bounds)', () => {
    const at = (bpm: number) => {
      const t = song([{ name: 'verse1', bars: 1, notes: [n(0.5, 1, 'Hi'), n(2, 2, 'Go')] }], bpm);
      return melodyCheck(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'tapeStop' }), linesOf(t), bpm).refusal;
    };
    expect(at(120)).toBeNull();
    expect(at(40)).toMatch(/^a tapeStop would run 0\.260 s past the end of the sung take \(its section plus 2 s\)/u);
  });

  it('tells an add effect made by an older version (no previewEndSec, or a preview cut at the section start)', () => {
    expect(isOlderVersionFx({ mode: 'add', startSec: 1, endSec: 2 } as never)).toBe(true);
    expect(isOlderVersionFx({ mode: 'add', startSec: 1, previewEndSec: 3, previewStartSec: 1 })).toBe(false);
    expect(isOlderVersionFx({ mode: 'add', startSec: -0.5, previewEndSec: 3, previewStartSec: 0 })).toBe(true);
    expect(isOlderVersionFx({ mode: 'add', startSec: -0.5, previewEndSec: 3 })).toBe(true);
    expect(isOlderVersionFx({ mode: 'add', startSec: -0.5, previewEndSec: 3, previewStartSec: -0.5 })).toBe(false);
    expect(isOlderVersionFx({ mode: 'replace', startSec: 1 })).toBe(false);
  });
});

describe('alternatives at one position (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md)', () => {
  // 120 bpm, verse1 of 6 bars: "Run A-way" (the last word two notes, "Way" sung to 4), then "Stay" at 13 (one note,
  // sung to 15), each line end with 9 beats of gap
  const s = song([{ name: 'verse1', bars: 6, notes: [n(1, 0.5, 'Run'), n(1.5, 0.5, 'A-'), n(2, 1, 'Way'), n(13, 1, 'Stay')] }]);
  const lines = linesOf(s);
  const ends = (effect: Candidate['effect'], line: number, strength: number, extra: Partial<Candidate> = {}) => {
    const l = lines[line]!;
    const last = l.notes.length - 1;
    const first = effect === 'syllableDelay' ? last : line === 0 ? 1 : 0;
    return cand({ segment: 'verse1', line, firstNote: first, lastNote: last, effect, strength, ...(effect === 'echo' ? { echoWords: 3 } : {}), ...extra });
  };

  it('offers a syllable delay on a line end only where the last word has at least 2 notes (on its last note)', () => {
    const sd = melodyCandidates(s, lines, NO_TITLE).filter((c) => c.effect === 'syllableDelay');
    expect(sd.map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[0, 2, 2]]);
  });

  it('returns positions with up to 3 alternatives in the line-end order, top-ranked first and the only one ticked', () => {
    const { chosen, dropped } = chooseMoments(melodyCandidates(s, lines, NO_TITLE), lines, BPM);
    expect(chosen.map((c) => [c.line, c.effect, c.on, c.alternatives.map((a) => a.effect)])).toEqual([
      [0, 'echo', true, ['delayThrow', 'syllableDelay']],
      [1, 'echo', false, ['delayThrow', 'reverbThrow']],
    ]);
    // every alternative passes the hard rules, and none clashes with another position's effects
    const all = chosen.flatMap((c) => [c, ...c.alternatives]);
    for (const c of chosen) {
      for (const a of c.alternatives) {
        expect(fitsMelody(a, lines, BPM)).toBeNull();
        expect(a.segment === c.segment && a.line === c.line).toBe(true);
        expect(clashWith(a, all.filter((x) => x.line !== c.line), lines, BPM)).toBeUndefined();
      }
    }
    expect(chosen[0]!.alternatives[1]).toMatchObject({ firstNote: 2, lastNote: 2 });
    // the line-end effects past 3 at a place are named
    expect(dropped.filter((d) => d.why === 'at most 3 effects are offered at one place').map((d) => [d.c.line, d.c.effect])).toEqual([
      [0, 'reverbThrow'],
      [0, 'tapeStop'],
      [1, 'tapeStop'],
    ]);
  });

  it('orders a line end\'s alternatives delayThrow, syllableDelay, echo, reverbThrow, tapeStop after the top-ranked one', () => {
    expect(LINE_END_GROUP).toEqual(['delayThrow', 'syllableDelay', 'echo', 'reverbThrow', 'tapeStop']);
    const five = (top: Candidate['effect']) => LINE_END_GROUP.map((e) => ends(e, 0, e === top ? 5 : 1));
    const alts = (cands: Candidate[], opts = {}) => chooseMoments(cands, lines, BPM, opts).chosen.map((c) => [c.effect, ...c.alternatives.map((a) => a.effect)]);
    expect(alts(five('tapeStop'))).toEqual([['tapeStop', 'delayThrow', 'syllableDelay']]);
    expect(alts(five('delayThrow'))).toEqual([['delayThrow', 'syllableDelay', 'echo']]);
    // one the person rejected is not offered: the next in the order takes its place
    expect(alts(five('tapeStop'), { rejected: [{ segment: 'verse1', effect: 'delayThrow', words: 'Away' }] })).toEqual([['tapeStop', 'syllableDelay', 'echo']]);
    // a lyric cue fixes the place; the melody's line-end effects are its alternatives
    expect(alts([...five('tapeStop'), ends('reverbThrow', 0, 0, { source: 'lyrics' })])).toEqual([['reverbThrow', 'delayThrow', 'syllableDelay']]);
  });

  it('never offers an alternative that clashes with another position, nor one effect twice at a place', () => {
    // a reverb throw on line 0 rings to its gap's end (13) and 2 s past it under an add effect: it clashes with the
    // delay throw on "Stay" at 13
    const cands = [ends('tapeStop', 0, 5), ends('reverbThrow', 0, 4), ends('delayThrow', 1, 6), ends('tapeStop', 0, 3, { source: 'lyrics' })];
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(chosen.map((c) => [c.line, c.effect, c.alternatives.map((a) => a.effect)])).toEqual([
      [0, 'tapeStop', []],
      [1, 'delayThrow', []],
    ]);
    expect(dropped.find((d) => d.c.effect === 'reverbThrow')!.why).toMatch(/too close to the delayThrow on "Stay"/u);
    // the melody's tape stop, the same effect as the cue at that place, is not named as left out (fix round 1)
    expect(dropped.filter((d) => d.c.effect === 'tapeStop')).toEqual([]);
  });

  it('a title bloom ending on the line\'s last word shares the line end\'s position: one group (fix round 1)', () => {
    // "Oh Night Call" (sung to 5), then "Stay" at 13
    const t = song([{ name: 'verse1', bars: 6, notes: [n(1, 1, 'Oh'), n(2, 1, 'Night'), n(3, 1, 'Call'), n(13, 1, 'Stay')] }]);
    const tl = linesOf(t);
    const { chosen } = chooseMoments(melodyCandidates(t, tl, 'Night Call'), tl, BPM);
    const line0 = chosen.filter((c) => c.line === 0);
    expect(line0).toHaveLength(1);
    expect(line0[0]).toMatchObject({ effect: 'reverbBloom', firstNote: 1, lastNote: 2 });
    expect(line0[0]!.alternatives.map((a) => a.effect)).toEqual(['delayThrow', 'echo']);
  });

  it('on title words the reverb bloom comes first among the alternatives, whatever the top (fix round 1)', () => {
    // "Run Away" is the title: a lyric cue's tape stop leads the line end, the bloom follows ahead of the line-end order
    const cue = ends('tapeStop', 0, 0, { source: 'lyrics' });
    const { chosen } = chooseMoments([cue, ...melodyCandidates(s, lines, 'Run Away')], lines, BPM);
    expect(chosen.find((c) => c.line === 0)!.alternatives.map((a) => [a.effect, a.firstNote, a.lastNote])).toEqual([
      ['reverbBloom', 0, 2],
      ['delayThrow', 1, 2],
    ]);
  });

  it('ticks at most MAX_ON_PER_EFFECT positions whose top shares an effect, alternatives or not', () => {
    // six sections, each "Go Now" (sung to 4) and "Wait" at 10: a delay throw leads every line end (strongest), a
    // reverb throw and a tape stop are its alternatives
    const t = song(Array.from({ length: 6 }, (_, i) => ({ name: `verse${i + 1}`, bars: 4, notes: [n(1, 1, 'Go'), n(2, 1, 'Now'), n(10, 1, 'Wait')] })));
    const tl = linesOf(t);
    const at = (segment: string, effect: Candidate['effect'], strength: number) => cand({ segment, line: 0, firstNote: 1, lastNote: 1, effect, strength });
    const cands = tl.filter((l) => l.index === 0).flatMap((l) => [at(l.segment, 'delayThrow', 5), at(l.segment, 'reverbThrow', 1), at(l.segment, 'tapeStop', 1)]);
    const { chosen } = chooseMoments(cands, tl, BPM);
    expect(chosen.some((c) => c.alternatives.length > 0)).toBe(true);
    for (const e of ['delayThrow', 'reverbThrow', 'tapeStop'] as const) expect(chosen.filter((c) => c.on && c.effect === e).length).toBeLessThanOrEqual(MAX_ON_PER_EFFECT);
    expect(chosen.filter((c) => c.on && c.effect === 'delayThrow')).toHaveLength(MAX_ON_PER_EFFECT);
  });

  it('caps count positions and the variety caps count the top-ranked effect only', () => {
    // 18 lines of three rising notes; the tops take turns over telephone, underwater, hard tune and delay throw; a line
    // effect's line also offers the two other line effects (ranked far below)
    const line = (at: number) => [n(at, 0.5, 'One', 60), n(at + 0.5, 0.5, 'Two', 62), n(at + 1, 1, 'Three', 64)];
    const m = song(Array.from({ length: 6 }, (_, i) => ({ name: `verse${i + 1}`, bars: 8, notes: [...line(1), ...line(9), ...line(17)] })));
    const ml = linesOf(m);
    const effects = ['telephone', 'underwater', 'hardTune', 'delayThrow'] as const;
    const lineFx = ['telephone', 'underwater', 'hardTune'] as const;
    const cands = ml.flatMap((l, i) => {
      const effect = effects[i % 4]!;
      const strength = 10 - Number(l.segment.slice(5)) - l.index / 10;
      if (effect === 'delayThrow') return [cand({ segment: l.segment, line: l.index, firstNote: 2, lastNote: 2, effect, strength })];
      return [effect, ...lineFx.filter((e) => e !== effect)].map((e, k) => cand({ segment: l.segment, line: l.index, firstNote: 0, lastNote: 2, effect: e, strength: k === 0 ? strength : -k }));
    });
    const { chosen } = chooseMoments(cands, ml, BPM);
    expect(chosen).toHaveLength(MAX_SUGGESTIONS);
    const members = chosen.flatMap((c) => [c, ...c.alternatives]);
    expect(members.length).toBeGreaterThan(MAX_SUGGESTIONS);
    for (const e of effects) expect(chosen.filter((c) => c.effect === e).length).toBeLessThanOrEqual(3);
    // telephone plays at no more than 3 positions, but is offered at more
    expect(members.filter((c) => c.effect === 'telephone').length).toBeGreaterThan(3);
    expect(chosen.filter((c) => c.on)).toHaveLength(MAX_ON);
    for (const c of chosen) expect(1 + c.alternatives.length).toBeLessThanOrEqual(MAX_GROUP);
  });

  describe('reverb bloom on the title words (Review Focus 4)', () => {
    const blooms = (t: Song, title: string) =>
      melodyCandidates(t, linesOf(t), title)
        .filter((c) => c.effect === 'reverbBloom')
        .map((c) => [c.segment, c.line, c.firstNote, c.lastNote]);

    it('is suggested on a line\'s words that are the title, case and punctuation ignored', () => {
      // "Oh Night, Call" (sung to 5), then "Night" (line 1) and "Call" (line 2): split over two lines, not suggested
      const t = song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Oh'), n(2, 1, 'Night,'), n(3, 1, 'Call'), n(8, 1, 'Night'), n(12, 1, 'Call')] }]);
      expect(blooms(t, 'NIGHT call!')).toEqual([['verse1', 0, 1, 2]]);
      const c = melodyCandidates(t, linesOf(t), 'Night Call').find((x) => x.effect === 'reverbBloom')!;
      expect(c).toMatchObject({ source: 'melody', strength: TITLE_STRENGTH });
      expect(c.reason).toMatch(/title/u);
      // chosen as its line's effect, ticked
      const tl = linesOf(t);
      const { chosen } = chooseMoments(melodyCandidates(t, tl, 'Night Call'), tl, BPM);
      expect(chosen.find((x) => x.line === 0)).toMatchObject({ effect: 'reverbBloom', firstNote: 1, lastNote: 2, on: true });
    });

    it('a one-word title matches only the whole word ("Pop", not "Popping")', () => {
      const t = song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Pop-'), n(2, 1, 'Ping'), n(8, 1, 'Pop')] }]);
      expect(blooms(t, 'Pop')).toEqual([['verse1', 1, 0, 0]]);
    });

    it('a title of no letters or digits names the title in an error', () => {
      const t = song([{ name: 'verse1', bars: 4, notes: [n(1, 1, 'Pop')] }]);
      expect(() => melodyCandidates(t, linesOf(t), '!!')).toThrow(/title "!!" has no words/u);
    });
  });

  describe('copies of a group into the other sections of its type (Review Focus 3)', () => {
    const notice = [n(0, 1, 'No-'), n(1, 1, 'Tice'), n(2, 1, 'Me'), n(6, 1, 'No-'), n(7, 1, 'Tice')];
    const t = song([
      { name: 'verse1', bars: 2, notes: [n(0, 1, 'Hi')] },
      { name: 'chorus1', bars: 4, notes: notice },
      { name: 'chorus2', bars: 4, notes: notice },
      { name: 'chorus3', bars: 4, notes: notice },
    ]);
    const tl = linesOf(t);
    const me = (effect: Candidate['effect']) => cand({ segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect });
    const origin = { ...me('delayThrow'), on: true, rank: 0, position: 1, alternatives: [me('reverbThrow'), me('tapeStop')] };

    it('copies every member of the group, the first that fits leading (ticked like its original)', () => {
      const { copies, skipped } = copyMoments(t, tl, BPM, [origin], { rejected: [{ segment: 'chorus3', effect: 'delayThrow', words: 'Me' }] });
      expect(copies.map((c) => [c.segment, c.effect, c.on, c.copyOf, c.alternatives.map((a) => [a.segment, a.effect])])).toEqual([
        ['chorus2', 'delayThrow', true, 0, [['chorus2', 'reverbThrow'], ['chorus2', 'tapeStop']]],
        ['chorus3', 'reverbThrow', true, 0, [['chorus3', 'tapeStop']]],
      ]);
      expect(skipped.map((x) => [x.segment, x.c.effect, x.why])).toEqual([['chorus3', 'delayThrow', 'you rejected this before']]);
    });
  });

  it('GAP_EFFECTS names the effects that carry gap params, and gapParams refuses another', () => {
    expect([...GAP_EFFECTS].sort()).toEqual(['echo', 'reverbBloom', 'reverbThrow', 'syllableDelay']);
    expect(() => gapParams(ends('delayThrow', 0, 1), lines)).toThrow(/no gap params/u);
  });
});
