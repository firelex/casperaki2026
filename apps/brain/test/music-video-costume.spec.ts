// The rap's backing dancers' outfits (owner 2026-11-29: "way too conservatively dressed - why not have mini skirts in
// bright colors and crazy hairdo?"): whoever dances sultry in the filmed bars is dressed for it, for the video only.

import { describe, expect, it } from 'vitest';

import { sultryOutfit } from '../src/musicVideo/costume.js';

const rio = { pack: 'drophunter', parts: { body: '0', eyes: 'regulareyes', head: 'longspike', chest: 'tanktop', legs: 'sportshorts', feet: 'hightop' }, textures: {}, colors: { head: '#5193FF' } };

describe('the sultry outfit', () => {
  it('a mini skirt and a crop top in bright colours (the pack\'s own texture variants), tall boots and wild bright hair (its own colours), the rest of her kept', () => {
    const o = sultryOutfit(rio, 0);
    expect(o.parts).toMatchObject({ body: '0', eyes: 'regulareyes', chest: 'croptop', legs: 'skirt', feet: 'designertallboots' });
    expect(['longspike', 'curledbangs', 'buns']).toContain(o.parts.head);
    expect(o.textures).toMatchObject({ chest: expect.stringMatching(/^top_[0-6]$/u), legs: expect.stringMatching(/^skirt_[0-6]$/u), feet: expect.stringMatching(/^boots_[0-6]$/u) });
    // Only the hair takes a colour, one of the pack's "Basic Colors".
    expect(['#FF49E1', '#1FFFFE', '#FF4600']).toContain(o.colors.head);
    expect(o.colors.chest).toBeUndefined();
  });
  it('dresses two dancers differently', () => {
    expect(sultryOutfit(rio, 0)).not.toEqual(sultryOutfit(rio, 1));
  });
  it('needs the pack with the skirts, naming it', () => {
    expect(() => sultryOutfit({ ...rio, pack: 'neurohacker' }, 0)).toThrow(/drophunter/);
  });
});
