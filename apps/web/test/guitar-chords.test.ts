// Guitar's Learn (owner 2026-11-29: "the score for guitar should be chords, not notes"; the tablature's numbers
// overlapped): the strums as slashes under chord names, and a diagram per chord change.

import { describe, expect, it } from 'vitest';

import { chordAtBeat, chordShapes, strumsToAbc } from '../src/editor/sequencer/guitarChords';
import { fretNotes, GUITAR_TUNING } from '../src/editor/sequencer/fretboard';

const strum = (start: number, length: number, ...pitches: number[]) => pitches.map((pitch) => ({ pitch, start, length }));
const C = [48, 52, 55, 60, 64];
const AM = [45, 52, 57, 60, 64];
const NOTES = [...strum(0, 1, ...C), ...strum(1, 1, ...C), ...strum(2, 2, ...C), ...strum(4, 1, ...AM), ...strum(5.5, 2.5, ...AM)];
const CHORDS = [['C'], ['Am']];

describe('guitar chords', () => {
  it('the chord at a beat, from the section chords (one per beat or one per change in each bar)', () => {
    expect(chordAtBeat(CHORDS, 0.5)).toBe('C');
    expect(chordAtBeat(CHORDS, 4)).toBe('Am');
    expect(chordAtBeat([['C', 'C', 'G', 'G']], 2.5)).toBe('G');
    expect(chordAtBeat([['C', 'G']], 2)).toBe('G');
  });

  it('writes each strum as a slash, the chord name where the chord changes', () => {
    const abc = strumsToAbc(NOTES, CHORDS, { beats: 8, bpm: 100 });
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
    const shapes = chordShapes(NOTES, fretNotes(NOTES, GUITAR_TUNING), CHORDS);
    expect(shapes.map((s) => [s.name, s.start, s.end])).toEqual([
      ['C', 0, 4],
      ['Am', 4, 8],
    ]);
    expect(shapes[0]!.frets).toEqual([undefined, 3, 2, 0, 1, 0]);
    expect(shapes[0]!.fingers).toEqual([undefined, 3, 2, 0, 1, 0]);
  });
});
