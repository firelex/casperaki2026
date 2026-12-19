// What the playful synth style wrote is recognisable by its notes (owner 2026-12-05: "everything that's written with
// playful gets adjusted, no matter the instrument"; the style is drawn per section, and later steps rebuild the bars,
// so the mark travels on each note).
import { describe, expect, it } from 'vitest';
import { createRng } from '@casperaki/music-theory';

import { generateSynthsPattern, isPlayfulNote } from '../src/patterns/synths.js';
import type { GeneratorContext } from '../src/context.js';
import type { Segment } from '@casperaki/song-schema';

const ctxFor = (genre: string, seed: string): GeneratorContext => ({ params: { genre, key: 'C', bpm: 120, seed }, rng: createRng(seed), timeSignature: '4/4' } as GeneratorContext);
const seg = { name: 'chorus1', bars: Array.from({ length: 4 }, () => ({ chords: ['C', 'C', 'G', 'G'] })) } as unknown as Segment;
const events = (genre: string, seed: string, lowLevel?: string) =>
  generateSynthsPattern(ctxFor(genre, seed), seg, ['synths'], lowLevel)!.bars.flatMap((b) => Object.values(b.notes).flat());

describe('playful provenance', () => {
  it('every note the playful style writes is marked as playful (rock draws only playful)', () => {
    for (const seed of ['a', 'b', 'c']) {
      const evs = events('rock', seed);
      expect(evs.length).toBeGreaterThan(0);
      expect(evs.every(isPlayfulNote)).toBe(true);
    }
  });

  it('no other synth style writes a note that reads as playful', () => {
    // leadSynthsAnalog always takes the piano library; brightPop also draws the arpeggiator and the EDM libraries.
    expect(events('latin', 'x', 'leadSynthsAnalog').some(isPlayfulNote)).toBe(false);
    let others = 0;
    for (let i = 0; i < 40; i++) {
      const evs = events('brightPop', `s${i}`);
      if (evs.every(isPlayfulNote)) continue;
      others++;
      expect(evs.some(isPlayfulNote)).toBe(false);
    }
    expect(others).toBeGreaterThan(10);
  });
});
