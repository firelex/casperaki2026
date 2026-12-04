import { describe, expect, it } from 'vitest';

import { accountMenuLinks } from '../src/layout/AccountMenu';

describe('the account menu', () => {
  it('below 1024 px it holds every page link the header hides there, the open song first', () => {
    const links = accountMenuLinks({ isAdmin: false, song: { to: '/editor/s1/timeline', title: 'My Song' } });
    expect(links.filter((l) => l.narrowOnly).map((l) => [l.label, l.to])).toEqual([
      ['♪ My Song', '/editor/s1/timeline'],
      ['Songs', '/studio'],
      ['Sounds', '/sounds'],
      ['Singers', '/singers'],
      ['Avatars', '/avatars'],
      ['Melodies', '/melodies'],
      ['Schools', '/schools'],
    ]);
  });
  it('no song open: no song link; admins also get Suggestions and the sample catalog at every width', () => {
    const links = accountMenuLinks({ isAdmin: true, song: undefined });
    expect(links.some((l) => l.label.startsWith('♪'))).toBe(false);
    expect(links.filter((l) => !l.narrowOnly).map((l) => l.label)).toEqual(['Suggestions', 'Sample catalog']);
    expect(accountMenuLinks({ isAdmin: false, song: undefined }).filter((l) => !l.narrowOnly)).toEqual([]);
  });
});
