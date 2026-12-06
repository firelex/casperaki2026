import { describe, expect, it } from 'vitest';

import { asSungView } from '../src/api/asSung';

// The Studio's As sung view (owner 2026-12-06): the notes the singer gets, the written notes they differ from drawn
// behind them.
describe('asSungView', () => {
  const written = [
    { start: 2.5, length: 1, pitch: 60, kind: 'note' as const, label: 'And' },
    { start: 3.5, length: 0.5, pitch: 62, kind: 'note' as const, label: 'The' },
    { start: 4, length: 0.5, pitch: 64, kind: 'note' as const, label: 'Spea-' },
    { start: 5, length: 1.5, pitch: 60, kind: 'note' as const, label: 'Hum' },
  ];
  const sung = (moved: boolean) => ({
    phrased: true,
    notes: [
      { start: 2.5, duration: moved ? 0.5 : 1, midi: 60, word: 'And', phonemes: [] },
      { start: moved ? 3 : 3.5, duration: 0.5, midi: 62, word: 'The', phonemes: [] },
      { start: moved ? 3.5 : 4, duration: moved ? 1 : 0.5, midi: 64, word: 'Spea-', phonemes: [] },
      { start: 5, duration: 1.5, midi: 60, word: 'Hum', phonemes: [] },
    ],
  });

  it('draws the sung notes, with the written notes that moved behind them', () => {
    const v = asSungView(written, sung(true));
    expect(v.notes.map((n) => `${n.label}@${n.start}:${n.length}`)).toEqual(['And@2.5:0.5', 'The@3:0.5', 'Spea-@3.5:1', 'Hum@5:1.5']);
    expect(v.ghosts.map((n) => n.label)).toEqual(['And', 'The', 'Spea-']);
    expect(v.moved).toBe(3);
  });

  it('nothing moved: no ghosts', () => {
    expect(asSungView(written, sung(false))).toMatchObject({ ghosts: [], moved: 0 });
  });
});
