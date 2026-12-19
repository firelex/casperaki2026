// Schlager brass answers the vocal (owner 2026-12-09, reference "Villa in der Schlossallee", chorus from 0:48): no brass
// while the vocal sings; a stab on the first beat after a line ends, in the singer's breath, ending before the next line.
import { describe, expect, it } from 'vitest';

import { brassAnswerBars, brassAnswers, brassInChoruses, BRASS_ANSWERS_PARAM } from '../src/arrangement-polish/brass-answers.js';
import { freshParamsOfGenre } from '../src/context.js';
import { orchestrate } from '../src/index.js';
import type { BarPattern } from '../src/patterns/types.js';
import type { SelectionResult } from '../src/selection/types.js';
import type { VocalBar } from '../src/vocals/types.js';

/** A bar of the lead: [beat, duration] notes (words, no held continuations). */
const sung = (notes: [number, number][]): VocalBar => ({
  notes: Object.fromEntries(notes.map(([at, d]) => [at === 0 ? '0.0' : String(at), [{ type: 'vocalNote', note: 60, duration: d, fullWord: 'la' }]])),
} as VocalBar);
const tone = (chord: string, distanceFromMiddleC: number, duration: number) => ({ type: 'noteRelative', chord, distanceFromMiddleC, duration });
const bar = (entries: [number, object[]][]): BarPattern => ({ notes: Object.fromEntries(entries.map(([at, evs]) => [at === 0 ? '0.0' : String(at), evs])) } as BarPattern);
/** Every hit of the bars as [bar, beat, "chord distance/duration + …"]. */
const hits = (bars: readonly BarPattern[]) =>
  bars.flatMap((b, i) =>
    Object.entries(b.notes)
      .map(([k, evs]) => [i, Number(k), (evs as { chord: string; distanceFromMiddleC: number; duration: number }[]).map((e) => `${e.chord} ${e.distanceFromMiddleC}/${e.duration}`).join(' + ')] as const)
      .sort((x, y) => x[1] - y[1]),
  );
const C_TO_G = [['C', 'C', 'G', 'G'], ['F', 'F', 'F', 'F'], ['G', 'G', 'G', 'G'], ['C', 'C', 'C', 'C']] as const;
/** The brass pattern: a two-note stab on every beat 1 and 3. */
const pattern = (n: number) => Array.from({ length: n }, () => bar([[0, [tone('C', 4, 0.5), tone('C', 12, 0.5)]], [2, [tone('C', 4, 0.5), tone('C', 12, 0.5)]]]));

describe('where the brass answers', () => {
  it('nothing while the vocal sings; a gap of a beat or more gets an answer on the first beat after the line', () => {
    // line 1 sings to beat 2.5 of bar 0, line 2 starts on beat 0 of bar 1: an answer on beat 3 with one beat of room
    const lead = [sung([[0, 1], [1, 1], [2, 0.5]]), sung([[0, 1], [1, 1], [2, 1], [3, 1]])];
    expect(brassAnswers(lead, 2, '4/4')).toEqual([{ at: 3, room: 1, big: false }]);
  });

  it('an answer has the room up to the next line', () => {
    expect(brassAnswers([sung([[0, 2], [3.5, 0.5]])], 1, '4/4')).toEqual([{ at: 2, room: 1.5, big: false }]);
    // the line ended at 2.25: the answer on beat 3 has half a beat
    expect(brassAnswers([sung([[0, 2.25], [3.5, 0.5]])], 1, '4/4')).toEqual([{ at: 3, room: 0.5, big: false }]);
  });

  it('a breath shorter than a beat gets nothing', () => {
    expect(brassAnswers([sung([[0, 1.5], [2, 2]])], 1, '4/4')).toEqual([]);
  });

  it('every other answer is a bigger one, where there is a beat and a half of room', () => {
    // four lines, each ending on beat 2 with the next starting on the next bar's downbeat (two beats of room)
    const lead = [0, 1, 2, 3].map(() => sung([[0, 2]]));
    expect(brassAnswers(lead, 4, '4/4').map((a) => a.big)).toEqual([false, true, false, true]);
    // the second answer has only a beat of room: a stab, and the alternation goes on
    const tight = [sung([[0, 2]]), sung([[0, 3]]), sung([[0, 2]]), sung([[0, 2]])];
    expect(brassAnswers(tight, 4, '4/4').map((a) => [a.room, a.big])).toEqual([[2, false], [1, false], [2, false], [2, true]]);
  });

  it('a break of a bar or more always gets the bigger answer', () => {
    const lead = [sung([[0, 1]]), sung([]), sung([[0, 4]])];
    expect(brassAnswers(lead, 3, '4/4')).toEqual([{ at: 1, room: 7, big: true }]);
  });

  it('the line that ends the section is answered before the section ends', () => {
    expect(brassAnswers([sung([[0, 2]])], 1, '4/4')).toEqual([{ at: 2, room: 2, big: false }]);
  });

  it('a held note counts as sung', () => {
    const held: VocalBar = { notes: { '0.0': [{ type: 'vocalNote', note: 60, duration: 1, fullWord: 'la' }], '1': [{ type: 'vocalNote', note: 60, duration: 2, fullWord: '-' }] } } as VocalBar;
    expect(brassAnswers([held], 1, '4/4')).toEqual([{ at: 3, room: 1, big: false }]);
  });
});

describe('what the brass answers with', () => {
  /** "If I was boss"'s brass: two stabs half a beat apart on beat 1, one on beat 3. */
  const boss = (n: number) =>
    Array.from({ length: n }, () => bar([[0, [tone('C', 4, 0.5), tone('C', 12, 0.5)]], [0.5, [tone('C', 4, 0.25)]], [2, [tone('C', 4, 0.5), tone('C', 12, 0.5)]]]));

  it("a stab is the pattern's voicing in its bar, on the chord at its beat, a beat long at most", () => {
    const lead = [sung([[0, 1], [1, 1], [2, 0.5]]), sung([[0, 4]])];
    expect(hits(brassAnswerBars(pattern(2), lead, C_TO_G, '4/4'))).toEqual([[0, 3, 'G 4/1 + G 12/1']]);
  });

  it("the bigger answer is the pattern's first hits with their spacing and voicings, from the answer's beat, ending before the next line", () => {
    // lines end on beat 2 of bars 0 and 1; the second answer (bar 1, beat 2, two beats of room) is the bigger one:
    // the pattern's hits at 0 and 0.5 fit (its hit at 2 would reach the next line), the last a beat at most
    const lead = [sung([[0, 2]]), sung([[0, 2]]), sung([[0, 4]])];
    expect(hits(brassAnswerBars(boss(3), lead, C_TO_G, '4/4'))).toEqual([
      [0, 2, 'G 4/1 + G 12/1'],
      [1, 2, 'F 4/0.5 + F 12/0.5'],
      [1, 2.5, 'F 4/1'],
    ]);
  });

  it('a bigger answer in a long break takes as many of the hits as fit (three at most), across the bar line', () => {
    // sung to beat 3 of bar 0, then nothing until bar 2: room from beat 3 to beat 8
    const lead = [sung([[0, 3]]), sung([]), sung([[0, 4]])];
    expect(hits(brassAnswerBars(boss(3), lead, C_TO_G, '4/4'))).toEqual([
      [0, 3, 'G 4/0.5 + G 12/0.5'],
      [0, 3.5, 'G 4/1'],
      [1, 1, 'F 4/1 + F 12/1'],
    ]);
  });

  it('a section nobody sings in keeps its pattern', () => {
    const own = pattern(2);
    expect(brassAnswerBars(own, [sung([]), sung([])], C_TO_G, '4/4')).toBe(own);
  });

  it('a section whose pattern is empty stays empty', () => {
    const empty = [bar([]), bar([])];
    expect(hits(brassAnswerBars(empty, [sung([[0, 1]]), sung([])], C_TO_G, '4/4'))).toEqual([]);
  });

  it('a pattern note that is not chord-relative is an error (it could not take the chord of its new beat)', () => {
    const absolute = [bar([[0, [{ type: 'note', note: 60, duration: 1 }]]])];
    expect(() => brassAnswerBars(absolute, [sung([[0, 1]])], [['C', 'C', 'C', 'C']], '4/4')).toThrow(/noteRelative/u);
  });
});

describe('Schlager brass in the choruses', () => {
  const selection = (segments: [string, string[]][]): SelectionResult =>
    ({ instruments: [{ lane: 'PopBrass', family: 'popBrass' }, { lane: 'Drums', family: 'drums' }], segments: segments.map(([segmentName, activeLanes]) => ({ segmentName, activeLanes, loopActive: false })) }) as unknown as SelectionResult;

  it('a song with brass plays it in every chorus', () => {
    const out = brassInChoruses(selection([['verse1', ['Drums', 'PopBrass']], ['chorus1', ['Drums']], ['chorus2', ['Drums']]]));
    expect(out.segments.map((s) => [s.segmentName, s.activeLanes])).toEqual([['verse1', ['Drums', 'PopBrass']], ['chorus1', ['Drums', 'PopBrass']], ['chorus2', ['Drums', 'PopBrass']]]);
  });

  it('a song without brass is left as it is', () => {
    const none = { instruments: [{ lane: 'Drums', family: 'drums' }], segments: [{ segmentName: 'chorus1', activeLanes: ['Drums'], loopActive: false }] } as unknown as SelectionResult;
    expect(brassInChoruses(none)).toBe(none);
  });

  // Songs made with the mark (fresh Schlager songs before the brass writer, brass-writer/): params with the brass
  // answers mark and without the writer's.
  it('in a Schlager song with the mark and brass, the brass plays only where the vocal breathes', () => {
    let checked = 0;
    for (let i = 0; i < 40 && checked < 3; i++) {
      const fresh = freshParamsOfGenre({ genre: 'schlager', key: 'C', bpm: 120, seed: `brass-${i}` });
      const inner = { ...(fresh.params ?? {}), [BRASS_ANSWERS_PARAM]: true } as Record<string, unknown>;
      delete inner['brassWriter'];
      const song = orchestrate({ ...fresh, params: inner });
      const brass = song.instrumentDefinitions.find((d) => d.instrumentGroup === 'popBrass');
      if (!brass) continue;
      checked++;
      for (const seg of song.songStructure.filter((s) => /^chorus/u.test(s.name))) {
        expect(song.arrangement[seg.name]!.instruments[brass.name]).toBe(true);
        const lead = song.arrangement[seg.name]!.overrides['Vocal']?.bars ?? [];
        const brassBars = song.arrangement[seg.name]!.overrides[brass.name]?.bars ?? [];
        brassBars.forEach((b, i) => {
          for (const [k, evs] of Object.entries(b.notes ?? {})) {
            const start = i * 4 + Number(k);
            const end = start + Math.max(...(evs as { duration: number }[]).map((e) => e.duration));
            // no vocal note sounds while a stab does
            lead.forEach((v, j) => {
              for (const [vk, vevs] of Object.entries(v.notes ?? {})) for (const e of vevs as { duration: number }[]) {
                const vs = j * 4 + Number(vk);
                expect(vs < end - 1e-9 && vs + e.duration > start + 1e-9, `${seg.name} brass ${start}-${end} vs vocal ${vs}`).toBe(false);
              }
            });
          }
        });
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
