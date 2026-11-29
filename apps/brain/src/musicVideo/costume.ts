// The rap's backing dancers' outfits (owner 2026-11-29: "the women are also way too conservatively dressed - why not
// have mini skirts in bright colors and crazy hairdo?"): for the video only (their avatars stay as dressed), whoever
// dances sultry in the filmed bars wears a mini skirt and a crop top in bright colours, tall boots and wild bright hair.
// Only the drophunter pack has the skirts.

import type { AvatarVideoInput } from '@casperaki/video';

type Recipe = NonNullable<AvatarVideoInput['avatars'][number]['recipe']>;

/** The looks, from the pack's own choices: the clothes' colours are its texture variants (the crop top's top_N, the
 *  skirt's skirt_N, the boots' boots_N), the hair's a colour of its "Basic Colors" (lilac, light cyan, fire). */
const LOOKS = [
  { head: 'longspike', hair: '#FF49E1', top: 'top_5', skirt: 'skirt_2', boots: 'boots_0' },
  { head: 'curledbangs', hair: '#1FFFFE', top: 'top_6', skirt: 'skirt_6', boots: 'boots_2' },
  { head: 'buns', hair: '#FF4600', top: 'top_3', skirt: 'skirt_2', boots: 'boots_1' },
] as const;

export function sultryOutfit(recipe: Recipe, index: number): Recipe {
  if (recipe.pack !== 'drophunter') throw new Error(`the sultry outfit (mini skirt, crop top) needs the drophunter pack, but this avatar is from "${recipe.pack}"`);
  const look = LOOKS[index % LOOKS.length]!;
  return {
    ...recipe,
    // No jacket over the crop top.
    parts: { ...Object.fromEntries(Object.entries(recipe.parts).filter(([k]) => k !== 'outer')), head: look.head, chest: 'croptop', legs: 'skirt', feet: 'designertallboots' },
    textures: { ...recipe.textures, chest: look.top, legs: look.skirt, feet: look.boots },
    colors: { ...recipe.colors, head: look.hair },
  };
}
