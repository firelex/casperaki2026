import { describe, expect, it } from 'vitest';
import { GENRE_VARIANTS, type Song } from '@casperaki/song-schema';

import { drawMetre, drawTimeSignature, freshGenerateParams, freshParamsOfGenre, freshParamsWithMetres, generatorContext, metresOfGenre, storedMetreOf } from '../src/context.js';
import { generatorParams } from '../src/edits/track-edits.js';
import { orchestrate } from '../src/orchestrate/index.js';

const base = { key: 'C', bpm: 100, seed: 'metre-1' } as const;

describe('metre in generation params', () => {
  it('a genre without metres makes 4/4 only: no timeSignature key, the same params and song as before', () => {
    expect(metresOfGenre('brightPop')).toEqual(['4/4']);
    const fresh = freshParamsOfGenre({ ...base, genre: 'brightPop' });
    expect('timeSignature' in fresh).toBe(false);
    expect('allowAnyMetre' in fresh).toBe(false);
    const song = orchestrate(fresh);
    expect('timeSignature' in song).toBe(false);
    expect('timeSignature' in (song.generator!.params as object)).toBe(false);
    expect(generatorContext(fresh).timeSignature).toBe('4/4');
  });

  it('a recipe with 4/4 and 3/4 chances draws both over 50 seeds, from its own stream', () => {
    const drawn = new Set<string>();
    for (let i = 0; i < 50; i++) drawn.add(drawMetre('test', { '4/4': 1, '3/4': 1 }, `seed-${i}`));
    expect([...drawn].sort()).toEqual(['3/4', '4/4']);
    expect(drawMetre('test', { '4/4': 1, '3/4': 1 }, 'x')).toBe(drawMetre('test', { '4/4': 1, '3/4': 1 }, 'x'));
  });

  it('refuses a recipe without a 4/4 chance', () => {
    expect(() => drawMetre('test', { '3/4': 1 }, 's')).toThrow('test: its metres must give 4/4 a chance');
  });

  it('refuses another metre for a 4/4-only genre unless allowAnyMetre', () => {
    expect(() => freshParamsOfGenre({ ...base, genre: 'brightPop', timeSignature: '6/8' })).toThrow('brightPop makes 4/4 songs only');
    const allowed = freshParamsOfGenre({ ...base, genre: 'brightPop', timeSignature: '6/8', allowAnyMetre: true });
    expect(allowed.timeSignature).toBe('6/8');
    expect(generatorContext(allowed).timeSignature).toBe('6/8');
  });

  it('orchestrating ballad with timeSignature 3/4 and allowAnyMetre yields a song with timeSignature 3/4, kept in its generator params', () => {
    const song = orchestrate(freshParamsOfGenre({ ...base, genre: 'ballad', timeSignature: '3/4', allowAnyMetre: true }));
    expect(song.timeSignature).toBe('3/4');
    expect((song.generator!.params as { timeSignature?: string }).timeSignature).toBe('3/4');
  });
});

describe('metre: drawing, injected recipes and stored params', () => {
  const listed = { '4/4': 1, '3/4': 1 } as const;

  it('drawMetre rejects chances that are negative or not finite', () => {
    expect(() => drawMetre('test', { '4/4': 1, '3/4': -1 }, 's')).toThrow('the chance of 3/4 must be a finite number');
    expect(() => drawMetre('test', { '4/4': 1, '3/4': Number.NaN }, 's')).toThrow('finite number');
    expect(() => drawMetre('test', { '4/4': Number.POSITIVE_INFINITY }, 's')).toThrow('finite number');
  });

  it('freshParamsWithMetres draws from the list: 3/4 seeds carry the key, 4/4 seeds none, same seed same result', () => {
    const results = Array.from({ length: 50 }, (_, i) => freshParamsWithMetres({ ...base, genre: 'ballad', seed: `s${i}` }, listed));
    expect(results.some((r) => r.timeSignature === '3/4')).toBe(true);
    expect(results.some((r) => !('timeSignature' in r))).toBe(true);
    expect(freshParamsWithMetres({ ...base, genre: 'ballad', seed: 's3' }, listed)).toEqual(results[3]);
  });

  it('freshParamsWithMetres: a caller-chosen metre is checked against the list, allowAnyMetre lifts it, nothing is drawn over it', () => {
    expect(freshParamsWithMetres({ ...base, genre: 'ballad', timeSignature: '3/4' }, listed).timeSignature).toBe('3/4');
    expect(() => freshParamsWithMetres({ ...base, genre: 'ballad', timeSignature: '6/8' }, listed)).toThrow('ballad makes 4/4, 3/4 songs only');
    expect(freshParamsWithMetres({ ...base, genre: 'ballad', timeSignature: '6/8', allowAnyMetre: true }, listed).timeSignature).toBe('6/8');
  });

  it('freshGenerateParams passes a caller metre through and never stores allowAnyMetre', () => {
    const fresh = freshGenerateParams({ ...base, genre: 'brightPop', timeSignature: '3/4', allowAnyMetre: true });
    expect(fresh.timeSignature).toBe('3/4');
    expect('allowAnyMetre' in fresh).toBe(false);
  });

  it('drawTimeSignature throws for a genre without a list', () => {
    expect(() => drawTimeSignature('brightPop', 's')).toThrow('brightPop has no metres to draw from');
  });

  it('storedMetreOf reads 3/4 and 6/8, nothing for none, throws on anything else', () => {
    expect(storedMetreOf({ timeSignature: '6/8' })).toBe('6/8');
    expect(storedMetreOf({})).toBeUndefined();
    expect(() => storedMetreOf({ timeSignature: '4/4' })).toThrow();
    expect(() => storedMetreOf({ timeSignature: '5/4' })).toThrow();
  });

  it('generatorParams keeps the stored metre (every edit regenerates through it)', () => {
    const song = { generator: { seed: 7, params: { genre: 'ballad', key: 'C', bpm: 90, timeSignature: '3/4', params: { x: 1 } } } } as unknown as Song;
    expect(generatorParams(song)).toEqual({ genre: 'ballad', key: 'C', bpm: 90, seed: 7, timeSignature: '3/4', params: { x: 1 } });
    const plain = { generator: { seed: 7, params: { genre: 'ballad', key: 'C', bpm: 90 } } } as unknown as Song;
    expect('timeSignature' in generatorParams(plain)).toBe(false);
    const bad = { generator: { seed: 7, params: { genre: 'ballad', key: 'C', bpm: 90, timeSignature: '2/4' } } } as unknown as Song;
    expect(() => generatorParams(bad)).toThrow();
  });
});

describe('metre: a caller choosing common time', () => {
  const listed = { '4/4': 1, '3/4': 1 } as const;

  it('a chosen 4/4 draws nothing over it and stores no timeSignature, even where the list would draw 3/4', () => {
    const seeds = Array.from({ length: 50 }, (_, i) => `s${i}`);
    const drawn34 = seeds.filter((seed) => freshParamsWithMetres({ ...base, genre: 'ballad', seed }, listed).timeSignature === '3/4');
    expect(drawn34.length).toBeGreaterThan(0);
    for (const seed of drawn34) {
      const chosen = freshParamsWithMetres({ ...base, genre: 'ballad', seed, timeSignature: '4/4' }, listed);
      expect('timeSignature' in chosen).toBe(false);
    }
  });

  it('a chosen 4/4 for a 4/4-only genre gives exactly the params of no choice', () => {
    expect(freshGenerateParams({ ...base, genre: 'brightPop', timeSignature: '4/4' })).toEqual(freshGenerateParams({ ...base, genre: 'brightPop' }));
  });
});

describe('metre: style variants', () => {
  it("every style variant can be in exactly its parent's metres (a request checked against the parent never fails at the drawn variant)", () => {
    const parents = Object.keys(GENRE_VARIANTS);
    expect(parents.length).toBeGreaterThan(0);
    for (const parent of parents) {
      for (const v of GENRE_VARIANTS[parent]!) expect(metresOfGenre(v.genre), `${parent} -> ${v.genre}`).toEqual(metresOfGenre(parent));
    }
  });
});
