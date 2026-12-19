// Drum pattern… and New fill on a 6/8 song of a 4/4-only genre (the jig fixture, brightPop), task 4 of
// docs/superpowers/plans/2026-12-19-three-four-six-eight.
//
// Whole-song generation in 3/4 and 6/8 still throws in the vocals until they follow the metre (task 9), so this file
// stands them in (no vocals). Everything else the edits run (structure, chords, selection, every part's patterns, the
// drum overrides, fills, transitions, the mix and the song's validation in 6/8) is the real generator. Take the
// stand-in out when task 9 lands.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/vocals/index.js', async (orig) => {
  const real = await orig<typeof import('../src/vocals/index.js')>();
  return { ...real, writeVocals: (_ctx: unknown, structure: unknown) => ({ vocals: { segments: [] }, structure, melodies: {} }) };
});
import { parseSong, type Song } from '@casperaki/song-schema';

import { editTrack, newSectionFill, orchestrate, setDrumPattern } from '../src/index.js';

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

describe('track edits on the 6/8 jig', () => {
  it('Add here: a keys part put into a section where it is silent plays the 6/8 banks there', () => {
    // A keys track in verse1 only (Add track), then Add here into chorus1.
    const added = editTrack(jig, { kind: 'addTrack', family: 'keys', segments: ['verse1'] }).song;
    const lane = added.instrumentDefinitions.map((d) => d.name).find((n) => added.arrangement['verse1']!.instruments[n] === true && added.arrangement['chorus1']!.instruments[n] !== true && /keys|piano/iu.test(n));
    expect(lane, 'a keys lane silent in chorus1').toBeDefined();
    const out = editTrack(added, { kind: 'addClip', track: lane!, segments: ['chorus1'] }).song;
    expect(out.timeSignature).toBe('6/8');
    expect(out.arrangement['chorus1']!.instruments[lane!]).toBe(true);
    const bars = out.arrangement['chorus1']!.overrides[lane!]!.bars ?? [];
    expect(bars.length).toBeGreaterThan(0);
    // The splice comes from the song regenerated with the edit (the fixture's own chords were written by hand).
    const block = out.generator!.params as { genre: string; key: string; bpm: number; timeSignature: '6/8'; params: Record<string, unknown> };
    const chords = orchestrate({ genre: block.genre, key: block.key, bpm: block.bpm, seed: out.generator!.seed as string, timeSignature: block.timeSignature, params: block.params }).songStructure.find((s) => s.name === 'chorus1')!.bars;
    let notes = 0;
    bars.forEach((bar, b) => {
      for (const [k, evs] of Object.entries(bar.notes as Record<string, { chord?: string }[]>)) {
        const beat = Number.parseFloat(k);
        expect(beat).toBeLessThan(3);
        for (const e of evs) {
          notes++;
          expect(e.chord, `bar ${b} beat ${k}`).toBe(chords[b]!.chords[beat < 1.5 ? 0 : 1]);
        }
      }
    });
    expect(notes).toBeGreaterThan(0);
  });
});
