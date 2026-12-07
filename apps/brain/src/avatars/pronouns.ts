// How the casting writer refers to a singer (owner 2026-12-07: "Marbox is a she"; the writer had guessed): read from
// the avatar's body. Anime singers: the set of parts is a female or a male body (PACK_TITLES). Realistic singers: the
// design's gender slider, as their look is described (backstory.ts realisticLook).

import type { UserAvatar } from './userAvatars.js';

export type Pronouns = 'she/her' | 'he/him' | 'they/them';

const PACK_PRONOUNS: Readonly<Record<string, Pronouns>> = { drophunter: 'she/her', neurohacker: 'he/him' };

export function avatarPronouns(avatar: UserAvatar): Pronouns {
  if (avatar.style === 'anime') {
    const p = PACK_PRONOUNS[avatar.recipe.pack];
    if (!p) throw new Error(`pronouns: the avatar's set of parts "${avatar.recipe.pack}" is not one of ${Object.keys(PACK_PRONOUNS).join(', ')}`);
    return p;
  }
  const g = avatar.design.body.gender;
  return g < 0.35 ? 'she/her' : g > 0.65 ? 'he/him' : 'they/them';
}
