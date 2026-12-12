import { describe, expect, it } from 'vitest';

import { linkedForSinging } from '../src/sing/linking.js';

const note = (start: number, duration: number, word: string, phonemes: string[]) => ({ start, duration, midi: 62, word, phonemes });

// Owner 2026-12-12: the "d" of "we'd have more fun" was swallowed; singers sing it "wee-d'ave".
describe('sung linking', () => {
  it("drops a weak word's h after a final d or t sung straight on", () => {
    const sent = linkedForSinging([note(26, 0.5, "We'd", ['w', 'iy1', 'd']), note(26.5, 0.5, 'Have', ['hh', 'ae1', 'v']), note(27, 0.5, 'More', ['m', 'ao1', 'r'])]);
    expect(sent.map((n) => n.phonemes)).toEqual([['w', 'iy1', 'd'], ['ae1', 'v'], ['m', 'ao1', 'r']]);
    expect(linkedForSinging([note(0, 1, 'Let', ['l', 'eh1', 't']), note(1, 1, 'Him', ['hh', 'ih1', 'm'])])[1]!.phonemes).toEqual(['ih1', 'm']);
  });
  it('keeps the h after a rest, after another sound, on a strong word, and inside a word', () => {
    expect(linkedForSinging([note(0, 0.5, "We'd", ['w', 'iy1', 'd']), note(1, 0.5, 'Have', ['hh', 'ae1', 'v'])])[1]!.phonemes).toEqual(['hh', 'ae1', 'v']);
    expect(linkedForSinging([note(0, 0.5, 'I', ['ay1']), note(0.5, 0.5, 'Have', ['hh', 'ae1', 'v'])])[1]!.phonemes).toEqual(['hh', 'ae1', 'v']);
    expect(linkedForSinging([note(0, 0.5, 'Hold', ['hh', 'ow1', 'l', 'd']), note(0.5, 0.5, 'Home', ['hh', 'ow1', 'm'])])[1]!.phonemes).toEqual(['hh', 'ow1', 'm']);
    expect(linkedForSinging([note(0, 0.5, 'Bed-', ['b', 'eh1', 'd']), note(0.5, 0.5, 'had', ['hh', 'ae1', 'd'])])[1]!.phonemes).toEqual(['hh', 'ae1', 'd']);
  });
  it('leaves the notes given untouched', () => {
    const notes = [note(0, 0.5, "We'd", ['w', 'iy1', 'd']), note(0.5, 0.5, 'Have', ['hh', 'ae1', 'v'])];
    linkedForSinging(notes);
    expect(notes[1]!.phonemes).toEqual(['hh', 'ae1', 'v']);
  });
});
