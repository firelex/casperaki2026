import { describe, expect, it } from 'vitest';

import { firstTicked } from '../src/editor/sequencer/MelodyDialog';

describe('Write lyrics starts with the right-clicked kind ticked (owner 2026-12-12)', () => {
  const types = ['verse', 'preChorus', 'chorus', 'bridge'];
  it('ticks only the kind of the section right-clicked', () => {
    expect(firstTicked(types, 'chorus2')).toEqual(['chorus']);
    expect(firstTicked(types, 'verse1')).toEqual(['verse']);
  });
  it('ticks every kind when no section was clicked, or the clicked one is not sung', () => {
    expect(firstTicked(types, undefined)).toEqual(types);
    expect(firstTicked(types, 'intro')).toEqual(types);
  });
});
