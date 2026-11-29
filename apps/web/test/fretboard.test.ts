// Learn for guitar and bass (owner 2026-11-29: "add the same education view to the guitar part ... and the bass"):
// each note on a string and fret, the hand moving as little as possible, the fretting finger for each.

import { describe, expect, it } from 'vitest';

import { BASS_TUNING, fretNotes, GUITAR_TUNING, learnKind } from '../src/editor/sequencer/fretboard';

const chord = (...pitches: number[]) => pitches.map((pitch) => ({ pitch, start: 0, length: 1 }));
const line = (...pitches: number[]) => pitches.map((pitch, i) => ({ pitch, start: i * 0.5, length: 0.5 }));

describe('frets', () => {
  it('a C major chord in open position: x32010, fingers 3 2 0 1 0', () => {
    const f = fretNotes(chord(48, 52, 55, 60, 64), GUITAR_TUNING);
    expect(f.map((p) => [p!.string, p!.fret, p!.finger])).toEqual([
      [1, 3, 3],
      [2, 2, 2],
      [3, 0, 0],
      [4, 1, 1],
      [5, 0, 0],
    ]);
  });

  it('bass: open notes on open strings', () => {
    expect(fretNotes(line(28, 33, 38, 43), BASS_TUNING).map((p) => [p!.string, p!.fret])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
  });

  it('a melody stays in one hand position (four frets), one finger per fret', () => {
    const f = fretNotes(line(67, 69, 71, 72, 74, 72, 71, 69), GUITAR_TUNING);
    const fretted = f.filter((p) => p!.fret > 0).map((p) => p!);
    const low = Math.min(...fretted.map((p) => p.fret));
    for (const p of fretted) {
      expect(p.fret - low).toBeLessThanOrEqual(3);
      expect(p.finger).toBe(p.fret - low + 1);
    }
    f.forEach((p, i) => expect(GUITAR_TUNING[p!.string]! + p!.fret).toBe(line(67, 69, 71, 72, 74, 72, 71, 69)[i]!.pitch));
  });

  it('a note out of reach (below the lowest string) gets no position', () => {
    expect(fretNotes(line(30), GUITAR_TUNING)).toEqual([undefined]);
  });
});

describe('which parts are learnt on a fretboard', () => {
  it('guitars and basses by their sound type; others on the piano', () => {
    expect(learnKind('electricGuitarsStratDriveStereo')).toBe('guitar');
    expect(learnKind('acousticGuitarsNylonMono')).toBe('guitar');
    expect(learnKind('bassesElectric')).toBe('bass');
    expect(learnKind('keysAcousticPiano')).toBe('piano');
    expect(learnKind(undefined)).toBe('piano');
  });

  it('an open chord stays open when a melody higher up follows (the hand moves up after it)', () => {
    const notes = [...chord(48, 52, 55, 60, 64).map((n) => ({ ...n, length: 2 })), ...line(67, 69, 71, 72, 74).map((n) => ({ ...n, start: n.start + 2 }))];
    expect(fretNotes(notes, GUITAR_TUNING).slice(0, 5).map((p) => p!.fret)).toEqual([3, 2, 0, 1, 0]);
  });

  // Owner 2026-11-29: the guitar's Learn crashed ("Cannot read properties of undefined (reading 'at')"): a chord whose
  // notes cannot all fit within four frets had no way to be played at all.
  it('a chord too wide for one hand: as many of its notes as fit, the rest left out', () => {
    const f = fretNotes(chord(40, 52, 59, 67, 76, 83), GUITAR_TUNING);
    expect(f.filter(Boolean).length).toBeGreaterThanOrEqual(4);
    const frets = f.filter((p) => p && p.fret > 0).map((p) => p!.fret);
    expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(3);
    // F2 only on the low E string's 1st fret, G5 only on the high E string's 15th: one of them is left out
    expect(fretNotes(chord(41, 79), GUITAR_TUNING).filter(Boolean)).toHaveLength(1);
  });

  it('a strummed part of six-note chords is placed quickly', () => {
    const shapes = [[40, 47, 52, 56, 59, 64], [45, 52, 57, 61, 64, 69], [43, 47, 50, 55, 59, 67], [41, 48, 53, 57, 60, 65]];
    const notes = Array.from({ length: 64 }, (_, i) => shapes[i % 4]!.map((pitch) => ({ pitch, start: i * 0.5, length: 0.5 }))).flat();
    const t = performance.now();
    fretNotes(notes, GUITAR_TUNING);
    expect(performance.now() - t).toBeLessThan(1500);
  });

  it('chord fingers: two strings on one fret take two fingers (Am: 2 3 1); a barre is the first finger (F: 1 3 4 2 1 1)', () => {
    expect(fretNotes(chord(45, 52, 57, 60, 64), GUITAR_TUNING).map((p) => p!.finger)).toEqual([0, 2, 3, 1, 0]);
    expect(fretNotes(chord(41, 48, 53, 57, 60, 65), GUITAR_TUNING).map((p) => p!.finger)).toEqual([1, 3, 4, 2, 1, 1]);
  });
});
