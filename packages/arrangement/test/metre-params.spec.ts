import { describe, expect, it } from 'vitest';
import { drawMetre, freshParamsOfGenre, generatorContext, metresOfGenre } from '../src/context.js';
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

  // Re-enable in Task 9, when 3/4 generation no longer throws.
  it.todo('orchestrating ballad with timeSignature 3/4 and allowAnyMetre yields a song with timeSignature 3/4, kept in its generator params');
});
