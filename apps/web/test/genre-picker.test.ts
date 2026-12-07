// Owner 2026-12-07: Techno among the main genres, Casperaki Pop the one special style; Bubblegum and Candidate are
// Bright pop's variants (picked by chance) and Casperaki Dance – Extended is parked, so none of them is offered.
import { describe, expect, it } from 'vitest';

import { GENRE_LABELS } from '../src/types/genres';
import { MAIN_GENRES, NEW_SONG_GENRES, SPECIAL_GENRES } from '../src/types/song';

describe('the styles a new song is offered', () => {
  it('main genres are the base genres and Techno, in the order of their names', () => {
    expect(MAIN_GENRES.map((g) => GENRE_LABELS[g])).toEqual(['Ballad', 'Bright pop', 'Dance', 'Latin', 'Organic', 'Rock', 'Schlager', 'Techno', 'Urban']);
  });

  it('the only special style is Casperaki Pop', () => {
    expect(SPECIAL_GENRES).toEqual(['casperakiPop']);
  });

  it('offers no variant or parked style', () => {
    for (const g of ['casperakiPopBubblegum', 'casperakiPopCandidate', 'casperakiDanceExtended']) expect(NEW_SONG_GENRES).not.toContain(g);
    expect(NEW_SONG_GENRES).toEqual([...MAIN_GENRES, ...SPECIAL_GENRES]);
  });

  it('labels the variants as Bright pop styles', () => {
    expect(GENRE_LABELS.casperakiPopBubblegum).toBe('Bright pop – Bubblegum');
    expect(GENRE_LABELS.casperakiPopCandidate).toBe('Bright pop – Candidate');
  });
});
