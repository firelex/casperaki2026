// The children's genre stays in its own songs (docs/superpowers/specs/2026-12-18-children-genre-design.md): no song of
// another genre picks an instrument whose catalogue style is the children's sounds ('kids'), and none reads the
// children's melody profile. A dozen fresh songs of every other genre (style variants and recipes included).
import { describe, expect, it, vi } from 'vitest';
import { baseGenre, genreTempoRange, SongGenreSchema } from '@casperaki/song-schema';

const read: string[] = [];
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const readFileSync = ((path: Parameters<typeof fs.readFileSync>[0], ...rest: unknown[]) => {
    read.push(String(path));
    return (fs.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
  }) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});

const { freshGenerateParams, orchestrate } = await import('../src/index.js');
const { loadValidatedCatalog } = await import('../src/catalog/validated-catalog.js');

const SEEDS = 12;
const OTHERS = SongGenreSchema.options.filter((g) => baseGenre(g) !== 'children');

describe("the children's genre does not leak", () => {
  for (const genre of OTHERS) {
    it(`${genre}: ${SEEDS} fresh songs pick no 'kids' instrument and never read the children profile`, () => {
      const catalog = loadValidatedCatalog();
      for (let i = 0; i < SEEDS; i++) {
        read.length = 0;
        const song = orchestrate(freshGenerateParams({ genre, key: 'C', bpm: genreTempoRange(genre).defaultBpm, seed: `leak-${genre}-${i}` }));
        const kids = song.instrumentDefinitions.filter((d) => catalog.byId.get(d.id)?.mainStyle === 'kids').map((d) => d.id);
        expect(kids, `${genre} seed ${i}`).toEqual([]);
        expect(read.filter((p) => p.endsWith('profiles/children.json')), `${genre} seed ${i}`).toEqual([]);
      }
    }, 600_000);
  }

  // last: the profile is cached once read, so a read before the other genres would hide theirs
  it('a children song does read the children profile (the spy sees it)', () => {
    read.length = 0;
    orchestrate(freshGenerateParams({ genre: 'children', timeSignature: '4/4', key: 'C', bpm: 100, seed: 'leak-probe' }));
    expect(read.some((p) => p.endsWith('profiles/children.json'))).toBe(true);
    // and the catalogue has children's sounds to leak
    expect([...loadValidatedCatalog().byId.values()].some((e) => e.mainStyle === 'kids')).toBe(true);
  });
});
