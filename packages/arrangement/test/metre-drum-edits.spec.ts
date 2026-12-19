// Drum pattern… and New fill on a 6/8 song of a 4/4-only genre (the jig fixture, brightPop), task 4 of
// docs/superpowers/plans/2026-12-19-three-four-six-eight.
//
// Whole-song generation in 3/4 and 6/8 still throws outside the drums until the tonal patterns (task 5) and the vocals
// (task 9) follow the metre, so this file stands both in: no vocals, and only the drum lanes of the generated parts.
// Everything else the edits run (structure, chords, selection, the drum overrides, fills, transitions, the mix and the
// song's validation in 6/8) is the real generator. Take the two stand-ins out when tasks 5 and 9 land.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/vocals/index.js', async (orig) => {
  const real = await orig<typeof import('../src/vocals/index.js')>();
  return { ...real, writeVocals: (_ctx: unknown, structure: unknown) => ({ vocals: { segments: [] }, structure, melodies: {} }) };
});
vi.mock('../src/patterns/index.js', async (orig) => {
  const real = await orig<typeof import('../src/patterns/index.js')>();
  type Selection = Parameters<typeof real.generatePatterns>[2];
  return {
    ...real,
    generatePatterns: (ctx: Parameters<typeof real.generatePatterns>[0], structure: Parameters<typeof real.generatePatterns>[1], selection: Selection, ...rest: unknown[]) => {
      const drums = new Set(selection.instruments.filter((s) => s.family === 'drums').map((s) => s.lane));
      const only: Selection = {
        ...selection,
        instruments: selection.instruments.filter((s) => drums.has(s.lane)),
        segments: selection.segments.map((s) => ({ ...s, activeLanes: s.activeLanes.filter((l) => drums.has(l)) })),
      };
      return real.generatePatterns(ctx, structure, only, ...(rest as []));
    },
  };
});

import { parseSong, type Song } from '@casperaki/song-schema';

import { newSectionFill, setDrumPattern } from '../src/index.js';

const jigFile = fileURLToPath(new URL('../../song-schema/test/fixtures/metre/jig-6-8.json', import.meta.url));
/** The jig fixture with a generator block (brightPop is a 4/4-only genre; the song is 6/8 by hand). */
const jig: Song = (() => {
  const song = JSON.parse(readFileSync(jigFile, 'utf8')) as Record<string, unknown>;
  return parseSong({ ...song, generator: { name: 'casperaki-brain', seed: 'jig', params: { genre: 'brightPop', key: song['key'], bpm: song['bpm'], timeSignature: '6/8', params: {} } } });
})();

const notesOf = (s: Song, n: string) => (s.arrangement[n]!.overrides['Drums']!.bars ?? []).map((b) => b.notes as Record<string, { note: number }[]>);

describe('drum edits on the 6/8 jig', () => {
  it('Drum pattern: four on the floor in verse1 puts a kick on both dotted quarters of every bar', () => {
    const out = setDrumPattern(jig, { sections: ['verse1'], pattern: 'fourOnTheFloorBassDrum' });
    expect(out.timeSignature).toBe('6/8');
    for (const bar of notesOf(out, 'verse1')) {
      expect(Object.keys(bar).filter((k) => bar[k]!.some((e) => e.note === 36))).toEqual(['0.0', '1.5']);
    }
    expect(JSON.stringify(out.arrangement['chorus1']!.overrides['Drums'])).toBe(JSON.stringify(jig.arrangement['chorus1']!.overrides['Drums']));
  });

  it('Drum pattern: plain gives verse1 a 6/8 groove from the bank (kick on 0, snare on 1.5, nothing past beat 3)', () => {
    const out = setDrumPattern(jig, { sections: ['verse1'], pattern: 'plain' });
    for (const bar of notesOf(out, 'verse1')) {
      expect(bar['0.0']!.map((e) => e.note)).toContain(36);
      expect(bar['1.5']!.some((e) => [37, 38, 40].includes(e.note))).toBe(true);
      for (const k of Object.keys(bar)) expect(Number.parseFloat(k)).toBeLessThan(3);
    }
  });

  it('New fill: a big fill ends chorus1, every lane 24 slots', () => {
    const out = newSectionFill(jig, { sections: ['chorus1'], size: 'big' });
    const end = (out.arrangement['chorus1']!.fills['Drums'] as { patterns: Record<string, Record<string, string>> }).patterns['patternEndOfSegment']!;
    expect(Object.keys(end).length).toBeGreaterThan(0);
    for (const grid of Object.values(end)) expect(grid).toHaveLength(24);
    const again = newSectionFill(out, { sections: ['chorus1'], size: 'big' });
    expect(JSON.stringify((again.arrangement['chorus1']!.fills['Drums'] as { patterns: object }).patterns)).not.toBe(JSON.stringify((out.arrangement['chorus1']!.fills['Drums'] as { patterns: object }).patterns));
  });
});
