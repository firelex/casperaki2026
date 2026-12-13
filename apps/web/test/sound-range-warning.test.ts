// Changing a track to a sound that plays its part in another octave than now (owner 2026-12-13: "For changing to an
// instrument that's not supported, we should display a warning when you change"; then "I get a warning on every
// instrument in pop strings": the part is wider than any string sound, so it is already moved today). The engine moves
// notes outside a sound's range (plus two semitones stretched at each end) by whole octaves into it (Tonal.h
// foldIntoPlayableRange).
import { describe, expect, it } from 'vitest';

import { rangeLabel, rangeWarning } from '../src/editor/sounds/rangeWarning';

const violins = { low: 57, high: 84 }; // a3..c6
const basses = { low: 36, high: 54 }; // c2..f#3

describe('the warning when a new sound plays the part elsewhere', () => {
  it('a violin part going to double basses sounds lower than now', () => {
    expect(rangeWarning([60, 67, 72, 79], violins, basses)).toBe('Plays C2–F#3: compared with now, notes will sound up to 2 octaves lower.');
  });
  it('a bass part going to violins sounds higher', () => {
    expect(rangeWarning([40, 47], basses, violins)).toBe('Plays A3–C6: compared with now, notes will sound up to 2 octaves higher.');
  });
  it('a part the current sound already moves: another sound with the same range is no change, so no warning', () => {
    expect(rangeWarning([40, 60, 90], violins, { low: 57, high: 84 })).toBeUndefined();
    expect(rangeWarning([40, 60, 90], violins, { low: 55, high: 86 })).toBeUndefined();
  });
  it('a sound playing every note while the current one moves some: those come back where written', () => {
    expect(rangeWarning([40, 60], violins, undefined)).toBe('Plays every note: compared with now, notes will sound up to 2 octaves lower.');
  });
  it('no notes, or every note where it was: no warning', () => {
    expect(rangeWarning([], violins, basses)).toBeUndefined();
    expect(rangeWarning([60, 70], undefined, violins)).toBeUndefined();
  });
  it('both ways at once', () => {
    expect(rangeWarning([30, 70], undefined, { low: 45, high: 60 })).toBe('Plays A2–C4: compared with now, notes will sound up to 2 octaves higher and up to 1 octave lower.');
  });
});

describe('the range shown for each sound', () => {
  it('its lowest and highest note, or every note', () => {
    expect(rangeLabel(basses)).toBe('C2–F#3');
    expect(rangeLabel(undefined)).toBe('All notes');
  });
});
