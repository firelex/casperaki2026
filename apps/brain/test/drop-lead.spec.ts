// One lead in the drop (owner 2026-12-05: "the vocal chops are mutually exclusive with a synth drop - only one drop";
// chose "per song at random"), then "Maybe we can also have synths together with vocal chops - doesn't sound bad after
// all" and "Three-way draw sounds right": a song draws once whether its drops carry the chops, their lead synths, or both.
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';

import { dropLeadOf, withDropChops } from '../src/sing/dropChops.js';

// Made as a new song is (freshGenerateParams): with EDM's own recipe, which has the drop.
const edm = (seed: string): Song => orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed }));
const drops = (s: Song) => s.songStructure.filter((x) => x.name.startsWith('bridge')).map((x) => x.name);
const leads = (s: Song) => new Set(s.instrumentDefinitions.filter((d) => d.instrumentGroup === 'leadSynths').map((d) => d.name));
const leadsOn = (s: Song, segment: string) => Object.entries(s.arrangement[segment]?.instruments ?? {}).filter(([n, on]) => on && leads(s).has(n)).map(([n]) => n);
/** EDM songs whose drops have a lead synth playing, made once for every test. */
let withLeads: Song[] | undefined;
const songsWithLeads = () => (withLeads ??= Array.from({ length: 24 }, (_, i) => edm(`drop-lead-${i}`)).filter((s) => drops(s).some((d) => leadsOn(s, d).length > 0)));
const CHOPS = { sha256: 'a'.repeat(64), durationSeconds: 30, lufs: -20, startSec: 60 };

describe('the drop lead: chops, synths or both, one draw per song', () => {
  it('drawn per song from its seed: some songs get chops, some keep their synths, and a song always draws the same', () => {
    const songs = songsWithLeads();
    expect(songs.length).toBeGreaterThan(5);
    const drawn = songs.map(dropLeadOf);
    expect(drawn).toContain('chops');
    expect(drawn).toContain('synths');
    expect(drawn).toContain('both');
    expect(songs.map((s) => dropLeadOf(structuredClone(s)))).toEqual(drawn);
  });

  it('drops with no lead synth playing get the chops', () => {
    const s = structuredClone(songsWithLeads()[0]!);
    for (const d of drops(s)) for (const n of leads(s)) if (s.arrangement[d]?.instruments[n] !== undefined) s.arrangement[d]!.instruments[n] = false;
    expect(dropLeadOf(s)).toBe('chops');
  });

  it('a genre without a drop has no drop lead to draw', () => {
    expect(() => dropLeadOf(orchestrate(freshGenerateParams({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'x' })))).toThrow(/no drop/u);
  });

  it('a song that draws both keeps its drops\' lead synths with the chops on', () => {
    const s = songsWithLeads().find((x) => dropLeadOf(x) === 'both')!;
    const chopped = withDropChops(s, CHOPS);
    for (const d of drops(chopped)) expect(leadsOn(chopped, d)).toEqual(leadsOn(s, d));
  });

  it('with the chops on, every drop\'s lead synths are off; other parts and other sections keep theirs', () => {
    const s = songsWithLeads().find((x) => dropLeadOf(x) === 'chops')!;
    const chopped = withDropChops(s, CHOPS);
    for (const d of drops(chopped)) {
      expect(leadsOn(chopped, d)).toEqual([]);
      const others = (x: Song) => Object.entries(x.arrangement[d]!.instruments).filter(([n]) => !leads(x).has(n));
      expect(others(chopped)).toEqual(others(s));
    }
    for (const seg of s.songStructure.map((x) => x.name).filter((n) => !drops(s).includes(n))) {
      expect(chopped.arrangement[seg]?.instruments).toEqual(s.arrangement[seg]?.instruments);
    }
  });
});

describe('chops from a take sung with a lead-in (a pickup)', () => {
  it('read the take from its section start', async () => {
    const { fromSectionStart } = await import('../src/sing/dropChops.js');
    const x = new Float32Array(44100 * 4).map((_, i) => i);
    expect(fromSectionStart(x, {}, 120)).toBe(x);
    // 4 beats at 120 bpm = 2 s
    expect(fromSectionStart(x, { leadInBeats: 4 }, 120)[0]).toBe(88200);
  });
});
