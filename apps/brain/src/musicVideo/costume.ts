// The rap's backing dancers' outfits (owner 2026-11-29: "the women are also way too conservatively dressed - why not
// have mini skirts in bright colors and crazy hairdo?"): for the video only (their avatars stay as dressed), whoever
// dances sultry in the filmed bars wears a mini skirt and a crop top in bright colours, tall boots and wild bright hair.
// Only the drophunter pack has the skirts.

import type { AvatarVideoInput } from '@casperaki/video';

type Recipe = NonNullable<AvatarVideoInput['avatars'][number]['recipe']>;

const LOOKS = [
  { head: 'longspike', hair: '#FF2FD0', chest: '#FF1F6E', legs: '#FFE14D' },
  { head: 'curledbangs', hair: '#3DF5FF', chest: '#B03DFF', legs: '#FF7A1F' },
  { head: 'buns', hair: '#7CFF3D', chest: '#FFE14D', legs: '#FF2FA8' },
] as const;

export function sultryOutfit(recipe: Recipe, index: number): Recipe {
  if (recipe.pack !== 'drophunter') throw new Error(`the sultry outfit (mini skirt, crop top) needs the drophunter pack, but this avatar is from "${recipe.pack}"`);
  const look = LOOKS[index % LOOKS.length]!;
  return {
    ...recipe,
    // No jacket over the crop top.
    parts: { ...Object.fromEntries(Object.entries(recipe.parts).filter(([k]) => k !== 'outer')), head: look.head, chest: 'croptop', legs: 'skirt', feet: 'designertallboots' },
    colors: { ...recipe.colors, head: look.hair, chest: look.chest, legs: look.legs },
  };
}
