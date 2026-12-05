import { describe, expect, it } from 'vitest';

import { melodyAfterGenre, melodyChoices, melodyStyleParams, standardMelody } from '../src/editor/melodyStyle';

describe("a new song's melody style", () => {
  it('is sent with the song; Catchy hook is the standard and Techno has none', () => {
    expect(melodyStyleParams('brightPop', 'shortAndSweet')).toEqual({ params: { melodyStyle: 'shortAndSweet' } });
    expect(melodyStyleParams('brightPop', 'catchyHook')).toEqual({});
    expect(melodyStyleParams('casperakiTechno', 'shortAndSweet')).toEqual({});
  });

  it('is Schlager for Schlager songs, which any other genre can pick', () => {
    expect(standardMelody('schlager')).toBe('schlager');
    expect(standardMelody('organicVibes')).toBe('catchyHook');
    expect(melodyChoices('schlager')).toEqual(['schlager', 'shortAndSweet', 'oneLineLoop', 'growingTune', 'smoothFlow']);
    expect(melodyChoices('brightPop')).toEqual(['catchyHook', 'shortAndSweet', 'oneLineLoop', 'growingTune', 'smoothFlow', 'schlager']);
    expect(melodyStyleParams('schlager', 'schlager')).toEqual({});
    expect(melodyStyleParams('brightPop', 'schlager')).toEqual({ params: { melodyStyle: 'schlager' } });
  });

  it("follows the genre when it was the old genre's standard, and keeps a style the user picked", () => {
    expect(melodyAfterGenre('schlager', 'brightPop', 'schlager')).toBe('catchyHook');
    expect(melodyAfterGenre('brightPop', 'schlager', 'catchyHook')).toBe('schlager');
    expect(melodyAfterGenre('brightPop', 'organicVibes', 'shortAndSweet')).toBe('shortAndSweet');
    expect(melodyAfterGenre('brightPop', 'organicVibes', 'schlager')).toBe('schlager');
  });
});
