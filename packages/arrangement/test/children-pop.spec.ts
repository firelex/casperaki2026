// The children's genre generates (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Sounds and tracks"):
// each kind's roster (action: drums, bass, kids keys, acoustic guitar, orchestral; listening: drums, bass, kids keys,
// orchestral, strings in half; wind-down: kids keys, orchestral, strings, bass in half, no drums), no synths or brass,
// the kids sounds on the keys and orchestral tracks.
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS } from '@casperaki/song-schema';

import { freshGenerateParams, generatorParams, laneFamilyOf, orchestrate } from '../src/index.js';
import { loadValidatedCatalog } from '../src/catalog/validated-catalog.js';

const KEYS = ['C', 'G', 'F', 'D'];
const byKind = new Map<string, ReturnType<typeof orchestrate>[]>();
for (let i = 0; byKind.size < 3 || [...byKind.values()].some((s) => s.length < 40); i++) {
  const song = orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % 4]!, bpm: 100, seed: `ch-${i}` }));
  const list = byKind.get(song.genre) ?? [];
  if (list.length < 40) list.push(song);
  byKind.set(song.genre, list);
  if (i > 400) throw new Error('children songs: a kind was not drawn 40 times in 400 seeds');
}
const all = [...byKind.values()].flat();
type Song = (typeof all)[number];
const catalog = loadValidatedCatalog();
const familiesOf = (song: Song) => song.instrumentDefinitions.map((d) => laneFamilyOf(d.name)).filter((f) => f !== undefined);
const drumEvents = (song: Song) =>
  song.songStructure.reduce((n, s) => {
    const bars = (song.arrangement[s.name]!.overrides.Drums as { bars?: { notes: Record<string, unknown[]> }[] } | undefined)?.bars ?? [];
    return n + bars.reduce((m, b) => m + Object.values(b.notes).reduce((k, es) => k + es.length, 0), 0) + Object.keys(song.arrangement[s.name]!.fills ?? {}).length;
  }, 0);

describe("children's songs (new songs)", () => {
  it('40 songs of every kind generate, each keeping its kind', () => {
    expect([...byKind.keys()].sort()).toEqual([...CHILDREN_KINDS].sort());
    for (const [kind, songs] of byKind) {
      expect(songs.length).toBe(40);
      for (const s of songs) expect(s.genre).toBe(kind);
    }
  });

  it('no synths, plucked synths, pads or brass', () => {
    for (const song of all) {
      const fams = familiesOf(song);
      expect(fams.filter((f) => f === 'synths' || f === 'pluckedSynths' || f === 'popBrass' || f === 'pad'), song.title).toEqual([]);
    }
  });

  it('the keys and orchestral tracks play kids sounds (or the acoustic piano)', () => {
    let checked = 0;
    for (const song of all) {
      for (const d of song.instrumentDefinitions) {
        const fam = laneFamilyOf(d.name);
        if (fam !== 'keys' && fam !== 'orchestral') continue;
        const entry = catalog.byId.get(String(d.id));
        expect(entry, `${d.name} ${String(d.id)}`).toBeDefined();
        checked++;
        expect(entry!.mainStyle === 'kids' || entry!.lowLevel === 'keysAcousticPiano', `${d.name}: ${entry!.lowLevel} ${entry!.mainStyle}`).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(120);
  });

  it('the orchestral track answers in every verse of every kind', () => {
    let verses = 0;
    for (const song of all) {
      for (const s of song.songStructure.filter((x) => x.name.startsWith('verse'))) {
        verses++;
        expect(song.arrangement[s.name]!.instruments.Orchestral, `${song.genre} ${s.name}`).toBe(true);
      }
    }
    expect(verses).toBeGreaterThan(50); // the nursery forms are mostly refrain-only or short
  });

  it('the keys: kids keys, a soft acoustic piano in about a quarter of songs', () => {
    const keys = all.map((song) => catalog.byId.get(String(song.instrumentDefinitions.find((d) => d.name === 'Keys')!.id))!);
    const piano = keys.filter((e) => e.lowLevel === 'keysAcousticPiano').length;
    expect(keys.filter((e) => e.lowLevel !== 'keysAcousticPiano').every((e) => e.mainStyle === 'kids')).toBe(true);
    expect(piano / all.length).toBeGreaterThan(0.15);
    expect(piano / all.length).toBeLessThan(0.35);
  });

  it('wind-down songs have no drums; action and listening songs do', () => {
    for (const song of byKind.get('childrenWindDown')!) expect(drumEvents(song), song.title).toBe(0);
    for (const kind of ['childrenAction', 'childrenListening']) expect(byKind.get(kind)!.every((s) => drumEvents(s) > 0)).toBe(true);
  });

  it("each kind's roster: action a guitar, no guitar elsewhere; strings in wind-down", () => {
    for (const song of byKind.get('childrenAction')!) expect(familiesOf(song)).toContain('guitar');
    for (const kind of ['childrenListening', 'childrenWindDown']) for (const song of byKind.get(kind)!) expect(familiesOf(song)).not.toContain('guitar');
    for (const song of byKind.get('childrenWindDown')!) expect(familiesOf(song)).toContain('popStrings');
  });

  it('regenerating a song keeps its kind and roster', () => {
    for (const song of [...byKind.values()].flatMap((songs) => songs.slice(0, 2))) {
      const again = orchestrate(generatorParams(song));
      expect(again.genre).toBe(song.genre);
      expect(again.instrumentDefinitions.map((d) => d.id)).toEqual(song.instrumentDefinitions.map((d) => d.id));
    }
  });
});
