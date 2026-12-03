// Sounds that fade in slowly never get styles of short notes (owner 2026-12-03: the intro of "Hender (Nobody Knows)"
// was silent: pumping pad stabs of a third of a second on Omnisphere "Agape Sheen", which takes 1.25 s to half level).
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, loadValidatedCatalog, orchestrate } from '../src/index.js';
import { isSlowAttack } from '../src/patterns/chord-tones.js';

describe('slow-attack sounds', () => {
  it('the catalogue marks the measured slow pads', () => {
    const agape = loadValidatedCatalog().entries.find((e) => e.preset === 'Agape Sheen');
    expect(isSlowAttack(agape?.info)).toBe(true);
    expect(isSlowAttack('chord stab, minor')).toBe(false);
  });

  it('a slow pad holds its chords instead of pumping (the song that was silent)', () => {
    const song = orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 128, seed: 'hender-3' }));
    expect(song.instrumentDefinitions.find((d) => d.name === 'Pad')?.shortName).toBe('omnisphere - Agape Sheen');
    const bars = (song.arrangement['intro1']!.overrides.Pad as { bars: { notes: Record<string, { duration?: number }[]> }[] }).bars;
    const durations = bars.flatMap((b) => Object.values(b.notes).flat().map((e) => e.duration ?? 0));
    expect(Math.min(...durations)).toBeGreaterThanOrEqual(1);
  });
});
