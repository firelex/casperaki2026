import { describe, expect, it } from 'vitest';

import { notesToAbc, type ScoreNote } from '../src/editor/sequencer/notation';

/** The piano school's notes: which hand plays decides the staff, not the pitch. */
type Hand = 'right' | 'left';
type HandNote = ScoreNote & { hand: Hand };
const byHand = (n: HandNote) => (n.hand === 'left' ? 'bass' : 'treble');
const note = (hand: Hand, pitch: number, start: number, length: number, extra: Partial<ScoreNote> = {}): HandNote => ({
  hand,
  pitch,
  start,
  length,
  ...extra,
});
const lines = (abc: string, voice: 1 | 2) => abc.split('\n').filter((l) => l.startsWith(`[V:${voice}]`)).map((l) => l.slice(6));
/** The w: line that follows each line of a voice (undefined when that line has none). */
const wordsOf = (abc: string, voice: 1 | 2) => {
  const all = abc.split('\n');
  return all.flatMap((l, i) => (l.startsWith(`[V:${voice}]`) ? [all[i + 1]?.startsWith('w:') ? all[i + 1]!.slice(3) : undefined] : []));
};

describe('notesToAbc for the piano school', () => {
  it('keeps the ABC of a 4/4 passage as it was (snapshot taken before the school options)', () => {
    const grand = notesToAbc(
      [
        { pitch: 48, start: 0, length: 2, finger: 5 },
        { pitch: 64, start: 0, length: 1, finger: 3 },
        { pitch: 66, start: 1, length: 3 },
        { pitch: 72, start: 4, length: 6 },
        { pitch: 43, start: 6, length: 2 },
      ],
      { timeSignature: '4/4', beats: 8, key: 'G', bpm: 90, title: 'T', marks: new Map([[1, 'B']]) },
    );
    expect(grand).toBe(
      'X:1\nT:T\nM:4/4\nL:1/16\nQ:1/4=90\n%%score {1 2}\nV:1 clef=treble\nV:2 clef=bass\nK:G\n[V:1] !3!E4 F12 | "^B"c16 |]\n[V:2] !5!C,8 z8 | z8 G,,8 |]',
    );
    const sung = notesToAbc(
      [
        { pitch: 64, start: 0, length: 1, lyric: 'Drea-' },
        { pitch: 62, start: 1, length: 3, lyric: 'ming' },
        { pitch: 60, start: 8, length: 6 },
      ],
      { timeSignature: '4/4', beats: 16, key: 'C' },
    );
    expect(sung).toBe('X:1\nM:4/4\nL:1/16\nV:1 clef=treble\nK:C\n[V:1] E4 D12 | z16 | C16- | C8 z8 |]\nw: drea-ming * _');
  });

  it('puts a left-hand middle C on the bass staff when the hand decides the staff', () => {
    const abc = notesToAbc([note('right', 60, 0, 4), note('left', 60, 4, 4)], { timeSignature: '4/4', beats: 8, key: 'C', staffOf: byHand, grandStaff: true });
    expect(lines(abc, 1)).toEqual(['C16 | z16 |]']);
    expect(lines(abc, 2)).toEqual(['z16 | C16 |]']);
    // Without staffOf the pitch decides: both Cs go on the treble staff.
    const byPitch = notesToAbc([note('right', 60, 0, 4), note('left', 60, 4, 4)], { timeSignature: '4/4', beats: 8, key: 'C', grandStaff: true });
    expect(lines(byPitch, 1)).toEqual(['C16 | C16 |]']);
  });

  it('draws both staves for a right-hand-only exercise, a whole-bar rest in every empty bar', () => {
    const four = notesToAbc([note('right', 60, 0, 4), note('right', 62, 4, 4)], { timeSignature: '4/4', beats: 8, key: 'C', staffOf: byHand, grandStaff: true });
    expect(four).toContain('%%score {1 2}');
    expect(lines(four, 2)).toEqual(['z16 | z16 |]']);
    const three = notesToAbc([note('right', 60, 0, 3), note('right', 62, 3, 3)], { beats: 6, key: 'C', timeSignature: '3/4', staffOf: byHand, grandStaff: true });
    expect(lines(three, 1)).toEqual(['C12 | D12 |]']);
    expect(lines(three, 2)).toEqual(['z12 | z12 |]']);
  });

  it('writes 3/4: M:3/4, and 6 beats are 2 bars', () => {
    const abc = notesToAbc([note('right', 60, 0, 1), note('right', 62, 1, 2), note('right', 64, 3, 3)], { beats: 6, key: 'C', timeSignature: '3/4' });
    expect(abc).toContain('M:3/4');
    expect(abc).not.toContain('M:4/4');
    expect(lines(abc, 1)).toEqual(['C4 D8 | E12 |]']);
  });

  it('throws when the beats are not whole bars of 3/4', () => {
    expect(() => notesToAbc([note('right', 60, 0, 1)], { beats: 7, key: 'C', timeSignature: '3/4' })).toThrow('7 beats is not whole bars of 3/4');
  });

  it('ties a note across a 3/4 barline', () => {
    const abc = notesToAbc([note('right', 60, 2, 2)], { beats: 6, key: 'C', timeSignature: '3/4' });
    expect(lines(abc, 1)).toEqual(['z8 C4- | C4 z8 |]']);
  });

  it('writes a dynamic once, at the note where it starts', () => {
    const abc = notesToAbc([note('right', 64, 0, 2, { dynamic: 'p' }), note('right', 65, 2, 2), note('right', 67, 4, 4, { dynamic: 'f' })], { timeSignature: '4/4', beats: 8, key: 'C' });
    expect(lines(abc, 1)).toEqual(['!p!E8 F8 | !f!G16 |]']);
  });

  it('writes a dynamic once on a note tied over the barline', () => {
    const abc = notesToAbc([note('right', 64, 2, 4, { dynamic: 'f', finger: 3 })], { timeSignature: '4/4', beats: 8, key: 'C' });
    expect(lines(abc, 1)).toEqual(['z8 !f!!3!E8- | E8 z8 |]']);
  });

  it('puts both hands\' fingers above their notes, the left hand\'s on the bass staff', () => {
    const abc = notesToAbc([note('right', 62, 0, 4, { finger: 2 }), note('left', 59, 4, 4, { finger: 2, dynamic: 'p' })], { timeSignature: '4/4', beats: 8, key: 'C', staffOf: byHand, grandStaff: true });
    expect(lines(abc, 1)).toEqual(['!2!D16 | z16 |]']);
    expect(lines(abc, 2)).toEqual(['z16 | !p!!2!B,16 |]']);
  });

  it('puts each finger of a left-hand chord on its note', () => {
    const abc = notesToAbc([note('right', 60, 0, 4, { finger: 1 }), note('left', 53, 4, 4, { finger: 5 }), note('left', 60, 4, 4, { finger: 1 })], { timeSignature: '4/4', beats: 8, key: 'C', staffOf: byHand, grandStaff: true });
    expect(lines(abc, 2)).toEqual(['z16 | [!5!F,!1!C]16 |]']);
  });

  it('throws when notes starting together have different dynamics', () => {
    expect(() => notesToAbc([note('right', 60, 0, 4, { dynamic: 'p' }), note('right', 64, 0, 4, { dynamic: 'f' })], { timeSignature: '4/4', beats: 4, key: 'C' })).toThrow('different dynamics (p, f)');
  });

  it('throws for a metre other than 4/4, 3/4 or 6/8', () => {
    expect(() => notesToAbc([note('right', 60, 0, 1)], { beats: 10, key: 'C', timeSignature: '5/4' as unknown as '3/4' })).toThrow('unknown time signature "5/4"');
  });

  it('throws when staffOf names neither staff', () => {
    expect(() => notesToAbc([note('right', 60, 0, 4)], { timeSignature: '4/4', beats: 4, key: 'C', staffOf: () => 'alto' as unknown as 'treble', grandStaff: true })).toThrow('staffOf gave "alto"');
  });

  it('keeps the words\' capitals when asked, lower-case by default', () => {
    const notes = [note('right', 60, 0, 1, { lyric: 'Mid-' }), note('right', 62, 1, 1, { lyric: 'dle' }), note('right', 64, 2, 2, { lyric: 'I' })];
    expect(wordsOf(notesToAbc(notes, { timeSignature: '4/4', beats: 4, key: 'C', keepCase: true }), 1)).toEqual(['Mid-dle I']);
    expect(wordsOf(notesToAbc(notes, { timeSignature: '4/4', beats: 4, key: 'C' }), 1)).toEqual(['mid-dle I']);
    const grand = notesToAbc([...notes, note('left', 59, 4, 4, { lyric: 'Swing' })], { timeSignature: '4/4', beats: 8, key: 'C', staffOf: byHand, grandStaff: true, keepCase: true });
    expect(wordsOf(grand, 2)).toEqual(['Swing']);
  });

  it('puts each hand\'s words under its own staff, skipping the resting staff', () => {
    const abc = notesToAbc(
      [
        note('right', 60, 0, 1, { lyric: 'Mid-' }),
        note('right', 62, 1, 2, { lyric: 'dle' }),
        note('left', 59, 3, 3, { lyric: 'low,' }),
        note('left', 60, 6, 3, { lyric: 'swing-' }),
        note('right', 64, 9, 3, { lyric: 'ing' }),
      ],
      { beats: 12, key: 'C', timeSignature: '3/4', staffOf: byHand, grandStaff: true },
    );
    expect(lines(abc, 1)).toEqual(['C4 D8 | z12 | z12 | E12 |]']);
    expect(lines(abc, 2)).toEqual(['z12 | B,12 | C12 | z12 |]']);
    expect(wordsOf(abc, 1)).toEqual(['mid-dle ing']);
    expect(wordsOf(abc, 2)).toEqual(['low, swing-']);
  });
});

describe('notesToAbc bars a line', () => {
  it('breaks the lines after `barsPerLine` bars when asked (the full-screen score), four otherwise', () => {
    const notes = Array.from({ length: 8 }, (_, i) => note('right', 60, i * 4, 4));
    const two = notesToAbc(notes, { timeSignature: '4/4', beats: 32, key: 'C', staffOf: byHand, grandStaff: true, barsPerLine: 2 });
    expect(lines(two, 1)).toHaveLength(4);
    expect(lines(notesToAbc(notes, { timeSignature: '4/4', beats: 32, key: 'C', staffOf: byHand, grandStaff: true }), 1)).toHaveLength(2);
    expect(() => notesToAbc(notes, { timeSignature: '4/4', beats: 32, key: 'C', barsPerLine: 0 })).toThrow(/barsPerLine/u);
  });
});
