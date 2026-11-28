import { describe, expect, it } from 'vitest';

import { melodyTypeLabel, melodyTypesOf } from '../src/editor/sequencer/MelodyDialog';

// Owner 2026-11-28: Write melody asks which sections (it had overwritten the whole melody).
describe('Write melody\'s section picker', () => {
  it('lists each kind of sung section once, in song order', () => {
    expect(melodyTypesOf(['verse1', 'preChorus1', 'chorus1', 'verse2', 'chorus2', 'bridge1', 'chorus3'])).toEqual(['verse', 'preChorus', 'chorus', 'bridge']);
  });
  it('names them in plain words', () => {
    expect(['verse', 'preChorus', 'chorus', 'bridge'].map(melodyTypeLabel)).toEqual(['Verses', 'Pre-choruses', 'Choruses', 'Bridges']);
  });
});
