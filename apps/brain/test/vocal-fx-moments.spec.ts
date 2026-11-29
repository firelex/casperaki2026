// Add vocal FX: choosing the moments on the sung lead melody (src/vocalFx/moments.ts).
import type { SungNote } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import {
  chooseMoments,
  fitsMelody,
  linesOf,
  melodyCandidates,
  momentWords,
  type Candidate,
  type Line,
} from '../src/vocalFx/moments.js';

/** A sung note: start and length in beats from the section start. */
const n = (start: number, duration: number, word: string, midi = 64): SungNote => ({ start, duration, midi, word, phonemes: ['ah'] });

const BPM = 120;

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
  const kinds = (s: Song) => melodyCandidates(s, linesOf(s)).map((c) => [c.effect, c.segment, c.line, c.firstNote, c.lastNote, c.strength]);

  it('hardTune fires on a note held 1.5 beats (strength = beats) and not on 1.25', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 0.5, 'Hold-'), n(0.5, 1.5, 'Ing'), n(2, 0.5, 'On'), n(2.5, 1.25, 'Me'), n(3.75, 0.25, 'Now')] }]);
    expect(kinds(s).filter((k) => k[0] === 'hardTune')).toEqual([['hardTune', 'verse1', 0, 0, 1, 1.5]]);
  });

  it('hardTune fires on a jump of 7 semitones (strength = semitones / 4) and not on 6', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 0.5, 'Up', 60), n(0.5, 0.5, 'High', 67), n(1, 0.5, 'And', 61), n(1.5, 0.5, 'Down', 67), n(2, 0.5, 'Low', 67)] }]);
    expect(kinds(s).filter((k) => k[0] === 'hardTune')).toEqual([['hardTune', 'verse1', 0, 1, 1, 1.75]]);
  });

  it('delayThrow fires on the last word of a line followed by a 1-beat gap, not on a 0.75-beat gap', () => {
    const s = song([
      { name: 'verse1', bars: 2, notes: [n(0, 1, 'Call'), n(2, 1, 'Me'), n(3.75, 0.5, 'Back'), n(4.25, 0.5, 'Home'), n(5, 2.25, 'Now')] },
    ]);
    // "Call" (gap 1 after it) fires; "Me" (gap 0.75) does not; "Now" ends at 7.25 of 8 beats (gap 0.75): no throw
    const throws = kinds(s).filter((k) => k[0] === 'delayThrow');
    expect(throws).toEqual([['delayThrow', 'verse1', 0, 0, 0, 0.5]]);
  });

  it('reverseSwell fires on the first word of a chorus after another section, not on a song that opens with a chorus or on a verse', () => {
    const notes = [n(0, 0.5, 'Here'), n(0.5, 0.5, 'We'), n(1, 0.5, 'Go')];
    const after = song([{ name: 'verse1', bars: 2, notes: [n(0, 0.5, 'So')] }, { name: 'chorus1', bars: 2, notes }]);
    expect(kinds(after).filter((k) => k[0] === 'reverseSwell')).toEqual([['reverseSwell', 'chorus1', 0, 0, 0, 2]]);
    const first = song([{ name: 'chorus1', bars: 2, notes }, { name: 'verse1', bars: 2, notes }]);
    expect(kinds(first).filter((k) => k[0] === 'reverseSwell')).toEqual([]);
  });

  it('tapeStop fires on the last word of a section with 4 beats to the section end, not with 3.5', () => {
    const fires = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Slow-'), n(1, 1, 'Ing'), n(2, 1, 'Down'), n(3, 1, 'Now')] }]);
    expect(kinds(fires).filter((k) => k[0] === 'tapeStop')).toEqual([['tapeStop', 'verse1', 0, 3, 3, 1]]);
    const not = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Slow-'), n(1, 1, 'Ing'), n(2, 1, 'Down'), n(3, 1.5, 'Now')] }]);
    expect(kinds(not).filter((k) => k[0] === 'tapeStop')).toEqual([]);
  });

  it('tapeStop needs the word to hold half a beat plus the 0.05 s the onset search may start it late', () => {
    // 120 bpm: half a beat is 0.25 s, so the word needs 0.3 s = 0.6 beats
    const ok = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Stop'), n(1, 0.6, 'It')] }]);
    expect(kinds(ok).filter((k) => k[0] === 'tapeStop')).toHaveLength(1);
    const short = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Stop'), n(1, 0.55, 'It')] }]);
    expect(kinds(short).filter((k) => k[0] === 'tapeStop')).toEqual([]);
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'tapeStop' }), linesOf(short), BPM)).toMatch(/half a beat plus 0.05 s/u);
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'tapeStop' }), linesOf(ok), BPM)).toBeNull();
  });

  it('tapeStop does not fire on a last word shorter than half a beat', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Stop'), n(1, 0.25, 'It')] }]);
    expect(kinds(s).filter((k) => k[0] === 'tapeStop')).toEqual([]);
  });
});

describe('fitsMelody', () => {
  // verse1: line 0 "Go now" (0..2), line 1 "Wait for me" (3.5..6): 1.5 beats between
  const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(3.5, 0.5, 'Wait'), n(4, 0.5, 'For'), n(4.5, 1.5, 'Me')] }]);
  const lines = linesOf(s);

  it('fitsMelody rejects a stutter with no gap before', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'stutter' }), lines, BPM)).toMatch(/gap of at least 1 beat before/u);
  });

  it('rejects a stutter whose beat before lies outside the section', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'stutter' }), lines, BPM)).toMatch(/section start/u);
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

  it('tapeStop needs the last word of the section with 4 beats after it', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'tapeStop' }), lines, BPM)).toMatch(/last word of the section/u);
    // "Me" ends at 6 of 8 beats: 2 beats
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 2, lastNote: 2, effect: 'tapeStop' }), lines, BPM)).toMatch(/4 beats/u);
  });

  it('a line effect must cover its whole line, a word effect exactly one word', () => {
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 2, effect: 'telephone' }), lines, BPM)).toBeNull();
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'telephone' }), lines, BPM)).toMatch(/whole line/u);
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'hardTune' }), lines, BPM)).toMatch(/one whole word/u);
  });

  it('rejects a replace effect whose word starts too near the section start for the onset search and crossfade', () => {
    // 120 bpm: "Go" at beat 0 leaves 0 s; 0.12 s is needed (0.11 s onset slack + 0.01 s crossfade)
    for (const effect of ['hardTune', 'telephone', 'underwater'] as const) {
      const lastNote = effect === 'hardTune' ? 0 : 1;
      expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote, effect }), lines, BPM)).toMatch(/before its first word inside the section/u);
    }
    // an add effect may start on beat 0
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell' }), lines, BPM)).toBeNull();
    // 0.25 beats = 0.125 s is enough
    const t = song([{ name: 'verse1', bars: 2, notes: [n(0.25, 1, 'Go')] }]);
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'hardTune' }), linesOf(t), BPM)).toBeNull();
  });

  it('throws on a candidate naming a line that does not exist', () => {
    expect(() => fitsMelody(cand({ segment: 'verse1', line: 7, firstNote: 0, lastNote: 0, effect: 'hardTune' }), lines, BPM)).toThrow(/verse1 line 7/u);
  });
});

describe('momentWords', () => {
  it('is the word for a word effect and the whole line for a line effect', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Call-'), n(1, 1, 'Ing'), n(2, 1, 'You')] }]);
    const lines = linesOf(s);
    expect(momentWords(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 1, effect: 'hardTune' }), lines)).toBe('Calling');
    expect(momentWords(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 2, effect: 'underwater' }), lines)).toBe('Calling You');
  });
});

describe('chooseMoments', () => {
  /** Sections of three 2-beat lines each (beats 1, 5, 9), 2 beats apart. */
  function many(sections: number): { s: Song; lines: Line[] } {
    const secs = Array.from({ length: sections }, (_, i) => ({
      name: `verse${i + 1}`,
      bars: 4,
      notes: [n(1, 1, 'One'), n(2, 1, 'Two'), n(5, 1, 'Three'), n(6, 1, 'Four'), n(9, 1, 'Five'), n(10, 1, 'Six')],
    }));
    const s = song(secs);
    return { s, lines: linesOf(s) };
  }

  it('keeps a reverse swell on a chorus word at beat 0 (the case it is for: its swell rises before the section)', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'So')] }, { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), n(3, 1, 'On'), n(4, 1, 'And'), n(5, 1, 'On'), n(6, 1.75, 'Now')] }]);
    const lines = linesOf(s);
    const { chosen } = chooseMoments(melodyCandidates(s, lines), lines, BPM);
    expect(chosen.filter((c) => c.effect === 'reverseSwell').map((c) => [c.segment, c.firstNote, c.on])).toEqual([['chorus1', 0, true]]);
  });

  it('drops overlaps, counting the beat a stutter takes before its word', () => {
    // line 0 "Go now" ends at 2, line 1 "Wait" starts at 3: the stutter's beat (2..3) touches the end of "Now"
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(3, 1, 'Wait')] }]);
    const lines = linesOf(s);
    const throwNow = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'hardTune', strength: 3 });
    const stutter = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'stutter', strength: 1 });
    const { chosen, dropped } = chooseMoments([throwNow, stutter], lines, BPM);
    expect(chosen.map((c) => c.effect)).toEqual(['hardTune']);
    expect(dropped).toEqual([{ c: stutter, why: expect.stringMatching(/too close to the hardTune/u) }]);
  });

  it('drops overlaps across sections in song time, counting a delay throw\'s echoes', () => {
    // verse1 (8 beats): "Home" ends at beat 4, its echoes run 3 beats more, to 7; chorus1 starts at 8 and its swell
    // rises from 6
    const s = song([
      { name: 'verse1', bars: 2, notes: [n(1, 1, 'Go'), n(2, 2, 'Home')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    const lines = linesOf(s);
    const thrown = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'delayThrow', strength: 3 });
    const swell = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell', strength: 1 });
    const r = chooseMoments([thrown, swell], lines, BPM);
    expect(r.chosen.map((c) => c.effect)).toEqual(['delayThrow']);
    expect(r.dropped).toEqual([{ c: swell, why: expect.stringMatching(/too close to the delayThrow on "Home"/u) }]);
    // with the verse 1 bar longer the swell (from beat 10) clears the echoes (to 7)
    const longer = song([
      { name: 'verse1', bars: 3, notes: [n(1, 1, 'Go'), n(2, 2, 'Home')] },
      { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We')] },
    ]);
    expect(chooseMoments([thrown, swell], linesOf(longer), BPM).chosen).toHaveLength(2);
  });

  it('ticks every one of fewer than 6 moments on lines not next to each other', () => {
    const { lines } = many(2);
    const cands = [
      cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'hardTune' }),
      cand({ segment: 'verse1', line: 2, firstNote: 0, lastNote: 0, effect: 'hardTune' }),
      cand({ segment: 'verse2', line: 1, firstNote: 0, lastNote: 0, effect: 'hardTune' }),
    ];
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(dropped).toEqual([]);
    expect(chosen.map((c) => c.on)).toEqual([true, true, true]);
  });

  it('with every moment in one section, ticks every other line', () => {
    const notes = Array.from({ length: 6 }, (_, i) => n(1 + i * 3, 1, 'La'));
    const s = song([{ name: 'verse1', bars: 8, notes }]);
    const lines = linesOf(s);
    expect(lines).toHaveLength(6);
    const cands = lines.map((l) => cand({ segment: 'verse1', line: l.index, firstNote: 0, lastNote: 0, effect: 'hardTune', strength: 6 - l.index }));
    const { chosen } = chooseMoments(cands, lines, BPM);
    expect(chosen).toHaveLength(6);
    expect(chosen.filter((c) => c.on).map((c) => c.line)).toEqual([0, 2, 4]);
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
    const weak = cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'hardTune', strength: 1.5 });
    const strong = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'delayThrow', strength: 2 });
    const { chosen, dropped } = chooseMoments([weak, strong], lines, BPM);
    expect(chosen.map((c) => c.effect)).toEqual(['delayThrow']);
    expect(dropped).toEqual([{ c: weak, why: expect.stringMatching(/another effect on this line/u) }]);
  });

  it('keeps 10, ticks 6, never ticks two on adjacent lines of a section, spreads across sections', () => {
    const { lines } = many(4);
    // three hard tunes per section (one per line), the strongest in verse1
    const cands = lines.map((l) => cand({ segment: l.segment, line: l.index, firstNote: 0, lastNote: 0, effect: 'hardTune', strength: 10 - Number(l.segment.slice(5)) - l.index / 10 }));
    const { chosen, dropped } = chooseMoments(cands, lines, BPM);
    expect(chosen).toHaveLength(10);
    expect(dropped).toHaveLength(2);
    expect(dropped.every((d) => /at most 10/u.test(d.why))).toBe(true);
    const on = chosen.filter((c) => c.on);
    expect(on).toHaveLength(6);
    for (const a of on) for (const b of on) if (a !== b && a.segment === b.segment) expect(Math.abs(a.line - b.line)).not.toBe(1);
    // round robin: every section has at least one tick
    expect(new Set(on.map((c) => c.segment)).size).toBe(4);
    // song order
    const order = chosen.map((c) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('ranks lyric cues first, whatever the strength', () => {
    const { lines } = many(2);
    const melody = lines.map((l) => cand({ segment: l.segment, line: l.index, firstNote: 0, lastNote: 0, effect: 'hardTune', strength: 5 }));
    const lyric = cand({ segment: 'verse2', line: 2, firstNote: 0, lastNote: 1, effect: 'telephone', source: 'lyrics', strength: 0 });
    const { chosen } = chooseMoments([...melody, lyric], lines, BPM);
    expect(chosen.find((c) => c.segment === 'verse2' && c.line === 2)).toMatchObject({ effect: 'telephone', on: true });
  });

  it('keeps two replace effects of a section far enough apart for both crossfades and the onset search', () => {
    // at 240 bpm a beat is 0.25 s: the stutter's beat before "Wait" starts 0.1 s after "Now" ends
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(3.4, 1, 'Wait')] }], 240);
    const lines = linesOf(s);
    const a = cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'hardTune', strength: 2 });
    // "Wait" at 3.4 is not on the beat: use telephone on the line instead, which starts 1.4 beats = 0.35 s after
    const b = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'telephone', strength: 1 });
    expect(chooseMoments([a, b], lines, 240).chosen).toHaveLength(2);
    // at 480 bpm a beat is 0.125 s: two lines 1 beat apart are under the 0.13 s a replace pair needs
    const close = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Go'), n(1, 1, 'Now'), n(3, 1, 'Wait')] }], 480);
    const l2 = linesOf(close);
    const r = chooseMoments([a, cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, effect: 'telephone', strength: 1 })], l2, 480);
    expect(r.chosen).toHaveLength(1);
    expect(r.dropped[0]!.why).toMatch(/too close to the hardTune/u);
  });
});
