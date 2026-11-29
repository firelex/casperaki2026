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
  tickMoments,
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

  it('hardTune covers a line with at least 2 pitch changes (strength = changes / 2), not one with 1 or a held note', () => {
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
    expect(kinds(after).filter((k) => k[0] === 'reverseSwell')).toEqual([['reverseSwell', 'chorus1', 0, 0, 0, 2]]);
    const first = song([{ name: 'chorus1', bars: 2, notes }, { name: 'verse1', bars: 2, notes }]);
    expect(kinds(first).filter((k) => k[0] === 'reverseSwell')).toEqual([]);
  });

  it('tapeStop fires on the last word of a section with 4 beats after the voice stops, not with 3.5', () => {
    // "Now" ends at 3 and is sung a beat longer, to 4: 4 beats to the section end
    const fires = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Slow-'), n(1, 1, 'Ing'), n(2, 1, 'Now')] }]);
    expect(kinds(fires).filter((k) => k[0] === 'tapeStop')).toEqual([['tapeStop', 'verse1', 0, 2, 2, 1]]);
    const not = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'Slow-'), n(1, 1, 'Ing'), n(2, 1.5, 'Now')] }]);
    expect(kinds(not).filter((k) => k[0] === 'tapeStop')).toEqual([]);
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
    // "Me" ends at 7 of 8 beats
    expect(fitsMelody(cand({ segment: 'verse1', line: 1, firstNote: 2, lastNote: 2, effect: 'tapeStop' }), lines, BPM)).toMatch(/4 beats/u);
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
    // an add effect may start on beat 0
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell' }), lines, BPM)).toBeNull();
    // 0.25 beats = 0.125 s is enough
    const t = song([{ name: 'verse1', bars: 2, notes: [n(0.25, 1, 'Go')] }]);
    expect(fitsMelody(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'telephone' }), linesOf(t), BPM)).toBeNull();
  });

  it('throws on a candidate naming a line that does not exist', () => {
    expect(() => fitsMelody(cand({ segment: 'verse1', line: 7, firstNote: 0, lastNote: 0, effect: 'hardTune' }), lines, BPM)).toThrow(/verse1 line 7/u);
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

  it('keeps a reverse swell on a chorus word at beat 0 (the case it is for: its swell rises before the section)', () => {
    const s = song([{ name: 'verse1', bars: 2 }, { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), n(3, 1, 'On'), n(4, 1, 'And'), n(5, 1, 'On'), n(6, 1.75, 'Now')] }]);
    const lines = linesOf(s);
    const { chosen } = chooseMoments(melodyCandidates(s, lines), lines, BPM);
    expect(chosen.filter((c) => c.effect === 'reverseSwell').map((c) => [c.segment, c.firstNote, c.on])).toEqual([['chorus1', 0, true]]);
  });

  it('keeps a reverse swell on a chorus word at beat 0 (the case it is for: its swell rises before the section)', () => {
    const s = song([{ name: 'verse1', bars: 2, notes: [n(0, 1, 'So')] }, { name: 'chorus1', bars: 2, notes: [n(0, 1, 'Here'), n(1, 1, 'We'), n(2, 1, 'Go'), n(3, 1, 'On'), n(4, 1, 'And'), n(5, 1, 'On'), n(6, 1.75, 'Now')] }]);
    const lines = linesOf(s);
    const { chosen } = chooseMoments(melodyCandidates(s, lines), lines, BPM);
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
