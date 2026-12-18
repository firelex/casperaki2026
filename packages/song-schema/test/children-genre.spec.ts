// The children's genre and its three kinds (docs/superpowers/specs/2026-12-18-children-genre-design.md).
import { describe, expect, it } from 'vitest';

import { GENRE_TEMPO_RANGES, GenreSchema, tempoRangeForGenre } from '../src/schemas/common.js';
import { baseGenre, CHILDREN_KINDS, GENRE_BLURBS, GENRE_LABELS, GENRE_RECIPES } from '../src/genres.js';

describe("children's genre", () => {
  it('is the last base genre, with its label, blurb and tempo range', () => {
    expect(GenreSchema.options.at(-1)).toBe('children');
    expect(GENRE_LABELS.children).toBe("Children's");
    expect(GENRE_BLURBS.children).toBe('Simple songs for little ones');
    expect(GENRE_TEMPO_RANGES.children).toEqual({ min: 60, max: 126, defaultBpm: 100, legacyStyle: 'popLoose' });
  });

  it('has three kinds with their own tempo ranges, based on children', () => {
    expect([...CHILDREN_KINDS]).toEqual(['childrenAction', 'childrenListening', 'childrenWindDown']);
    const ranges = { childrenAction: [100, 126], childrenListening: [84, 108], childrenWindDown: [60, 76] } as const;
    for (const kind of CHILDREN_KINDS) {
      expect(baseGenre(kind)).toBe('children');
      expect(GENRE_RECIPES[kind].soundStyle).toBe('kids');
      const r = tempoRangeForGenre(kind)!;
      expect([r.min, r.max]).toEqual(ranges[kind]);
    }
  });
});
