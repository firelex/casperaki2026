// How the casting writer refers to a singer (owner 2026-12-07: "Marbox is a she"): from the avatar's body.
import { describe, expect, it } from 'vitest';

import { avatarPronouns } from '../src/avatars/pronouns.js';
import type { UserAvatar } from '../src/avatars/userAvatars.js';

const anime = (pack: string) => ({ style: 'anime', recipe: { pack, parts: {}, textures: {}, colors: {} } }) as unknown as UserAvatar;
const realistic = (gender: number) => ({ style: 'realistic', design: { body: { gender } } }) as unknown as UserAvatar;

describe('avatarPronouns', () => {
  it('reads an anime singer from the set of parts: the female set is she/her, the male set he/him', () => {
    expect(avatarPronouns(anime('drophunter'))).toBe('she/her');
    expect(avatarPronouns(anime('neurohacker'))).toBe('he/him');
  });
  it('refuses a set of parts it does not know', () => {
    expect(() => avatarPronouns(anime('mystery'))).toThrow(/mystery/u);
  });
  it('reads a realistic singer from the body: woman, man, or androgynous (they/them)', () => {
    expect(avatarPronouns(realistic(0.1))).toBe('she/her');
    expect(avatarPronouns(realistic(0.9))).toBe('he/him');
    expect(avatarPronouns(realistic(0.5))).toBe('they/them');
  });
});
