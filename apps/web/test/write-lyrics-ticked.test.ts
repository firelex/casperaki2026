import { describe, expect, it } from 'vitest';

import { firstTicked, lyricsPartLabel, lyricsPartOf, lyricsPartsOf } from '../src/editor/sequencer/MelodyDialog';

// Owner 2026-12-12: Write lyrics and Write melody start with the right-clicked section's own entry ticked; Write lyrics
// lists each verse apart, as Sing lists sections.
describe('Write lyrics parts and the first ticks', () => {
  const sung = ['verse1', 'verse2', 'preChorus1', 'chorus1', 'verse3', 'chorus2', 'bridge1', 'chorus3'];
  it('lists each verse apart and every other kind once', () => {
    expect(lyricsPartsOf(sung)).toEqual(['verse1', 'verse2', 'preChorus', 'chorus', 'verse3', 'bridge']);
    expect(['verse2', 'preChorus', 'chorus'].map(lyricsPartLabel)).toEqual(['Verse 2', 'Pre-choruses', 'Choruses']);
  });
  it('ticks only the right-clicked section\'s part: a verse alone, a chorus for every chorus', () => {
    const parts = lyricsPartsOf(sung);
    expect(firstTicked(parts, lyricsPartOf('verse2'))).toEqual(['verse2']);
    expect(firstTicked(parts, lyricsPartOf('chorus2'))).toEqual(['chorus']);
  });
  it('ticks every entry when no section was clicked, or the clicked one is not listed', () => {
    const parts = lyricsPartsOf(sung);
    expect(firstTicked(parts, undefined)).toEqual(parts);
    expect(firstTicked(parts, lyricsPartOf('intro1'))).toEqual(parts);
  });
});
