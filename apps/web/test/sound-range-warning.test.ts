// Changing a track to a sound that cannot play all its notes (owner 2026-12-13: "For changing to an instrument
// that's not supported, we should display a warning when you change"). The engine moves notes outside the sound's
// range (plus two semitones stretched at each end) by whole octaves into it (Tonal.h foldIntoPlayableRange).
import { describe, expect, it } from 'vitest';

import { rangeWarning } from '../src/editor/sounds/rangeWarning';

describe('the warning when a part does not fit a sound', () => {
  const basses = { low: 36, high: 54 }; // c2..f#3
  it('a violin part on double basses sounds lower', () => {
    expect(rangeWarning({ low: 57, high: 84 }, basses)).toBe('Plays only C2–F#3: the part’s high notes will sound up to 3 octaves lower.');
  });
  it('a bass part on violins moves up', () => {
    expect(rangeWarning({ low: 33, high: 50 }, { low: 57, high: 84 })).toBe('Plays only A3–C6: the part’s low notes will sound up to 2 octaves higher.');
  });
  it('a part too wide either way', () => {
    expect(rangeWarning({ low: 20, high: 90 }, basses)).toBe('Plays only C2–F#3: the part’s low notes will sound up to 2 octaves higher, and its high notes up to 3 octaves lower.');
  });
  it('a part inside the range, or two semitones past an end (stretched): no warning', () => {
    expect(rangeWarning({ low: 34, high: 56 }, basses)).toBeUndefined();
  });
  it('a sound without a range, or a track without notes: no warning', () => {
    expect(rangeWarning({ low: 57, high: 84 }, undefined)).toBeUndefined();
    expect(rangeWarning(null, basses)).toBeUndefined();
  });
});
