// Guitar's Learn (owner 2026-11-29: "the score for guitar should be chords, not notes"; the tablature's numbers
// overlapped): the strums as slashes under chord names, and a diagram per chord change.

import { describe, expect, it } from 'vitest';

import { chordAtBeat, chordShapes, strumsOf, strumsToAbc } from '../src/editor/sequencer/guitarChords';
import { fretNotes, GUITAR_TUNING } from '../src/editor/sequencer/fretboard';

const strum = (start: number, length: number, ...pitches: number[]) => pitches.map((pitch) => ({ pitch, start, length }));
const C = [48, 52, 55, 60, 64];
const AM = [45, 52, 57, 60, 64];
const NOTES = [...strum(0, 1, ...C), ...strum(1, 1, ...C), ...strum(2, 2, ...C), ...strum(4, 1, ...AM), ...strum(5.5, 2.5, ...AM)];
const CHORDS = [['C'], ['Am']];

describe('guitar chords', () => {
  it('the chord at a beat, from the section chords (one per beat or one per change in each bar)', () => {
    expect(chordAtBeat('4/4', CHORDS, 0.5)).toBe('C');
    expect(chordAtBeat('4/4', CHORDS, 4)).toBe('Am');
    expect(chordAtBeat('4/4', [['C', 'C', 'G', 'G']], 2.5)).toBe('G');
    expect(chordAtBeat('4/4', [['C', 'G']], 2)).toBe('G');
  });

  it('writes each strum as a slash, the chord name where the chord changes', () => {
    const abc = strumsToAbc(NOTES, CHORDS, { beats: 8, bpm: 100, timeSignature: '4/4' });
    const body = abc.split('\n').at(-1)!;
    expect(body).toContain('"C"!style=rhythm!B4 !style=rhythm!B4 !style=rhythm!B8 |');
    expect(body.match(/"C"/gu)).toHaveLength(1);
    expect(body).toContain('"Am"!style=rhythm!B4 z2 !style=rhythm!B');
    // each bar holds 16 sixteenths
    for (const bar of body.replace(/\|\]$/u, '').split('|').filter((b) => b.trim())) {
      expect([...bar.matchAll(/(?:B|z)(\d+)/gu)].reduce((s, m) => s + Number(m[1]), 0), bar).toBe(16);
    }
  });

  it('one diagram per chord change: its name, a fret per string (none for a string not played)', () => {
    const shapes = chordShapes(NOTES, fretNotes(NOTES, GUITAR_TUNING), CHORDS, '4/4');
    expect(shapes.map((s) => [s.name, s.start, s.end])).toEqual([
      ['C', 0, 4],
      ['Am', 4, 8],
    ]);
    expect(shapes[0]!.frets).toEqual([undefined, 3, 2, 0, 1, 0]);
    expect(shapes[0]!.fingers).toEqual([undefined, 3, 2, 0, 1, 0]);
  });

  // Owner 2026-11-29: "I'm not sure the rhythm slashes are accurate": a recorded strum's strings come a few
  // milliseconds apart, and each was its own strum.
  it("a strum's strings struck a moment apart are one strum", () => {
    const staggered = [48, 52, 55, 60, 64].map((pitch, i) => ({ pitch, start: 1 + i * 0.012, length: 0.9 }));
    expect(strumsOf(staggered).map((s) => [s.start, s.idx.length])).toEqual([[1, 5]]);
    const body = strumsToAbc(staggered, [['C']], { beats: 4, bpm: 100, timeSignature: '4/4' }).split('\n').at(-1)!;
    expect(body).toBe('z4 "C"!style=rhythm!B4 z8 |]');
  });

  it('in 3/4 and 6/8 the chord at a beat is the one of its pulse; strums written in bars of 3 beats', () => {
    // A waltz bar: one chord a quarter; a jig bar: one chord a dotted quarter (beats 0 and 1.5).
    expect(chordAtBeat('3/4', [['C', 'F', 'G'], ['Am', 'Am', 'E']], 2.5)).toBe('G');
    expect(chordAtBeat('3/4', [['C', 'F', 'G'], ['Am', 'Am', 'E']], 3)).toBe('Am');
    expect(chordAtBeat('6/8', [['C', 'G']], 1.4)).toBe('C');
    expect(chordAtBeat('6/8', [['C', 'G']], 1.5)).toBe('G');
    // A 3/4 bar needs its 3 chords.
    expect(() => chordAtBeat('3/4', [['C', 'G']], 1)).toThrow('a 3/4 bar needs 3 chords');
    const waltz = strumsToAbc([...strum(0, 1, ...C), ...strum(3, 3, ...AM)], [['C', 'C', 'C'], ['Am', 'Am', 'Am']], { beats: 6, bpm: 90, timeSignature: '3/4' });
    expect(waltz).toContain('M:3/4');
    expect(waltz.split('\n').at(-1)).toBe('"C"!style=rhythm!B4 z8 | "Am"!style=rhythm!B12 |]');
  });
});
