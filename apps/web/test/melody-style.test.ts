import { describe, expect, it } from 'vitest';

import { melodyStyleParams } from '../src/editor/melodyStyle';

describe("a new song's melody style", () => {
  it('is sent with the song; Catchy hook is the standard and Techno has none', () => {
    expect(melodyStyleParams('brightPop', 'shortAndSweet')).toEqual({ params: { melodyStyle: 'shortAndSweet' } });
    expect(melodyStyleParams('brightPop', 'catchyHook')).toEqual({});
    expect(melodyStyleParams('casperakiTechno', 'shortAndSweet')).toEqual({});
  });
});
