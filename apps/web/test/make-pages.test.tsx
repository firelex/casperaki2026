// Casperaki 64's MAKE: make·music and make·write, laid out like casperaki code and chess (a panel on the left, the work
// in the middle, the helper on the right), their bars and menu, the LEARN shelves, and make·write's shelf of pieces in
// the browser. The chat thread is replaced by a recorder; signed in or out is set per test.

import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; isAdmin: boolean }, chats: [] as Record<string, unknown>[] }));
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: state.user, signIn: () => undefined, signOut: async () => undefined }) }));
vi.mock('@teamsuzie/ui', () => ({
  ChatThread: (props: Record<string, unknown>) => {
    state.chats.push(props);
    return null;
  },
}));

import { MakeRoutes } from '../src/pages/make/MakePage';
import { MAKE_PROGRAMS, WRITE_TABS } from '../src/pages/make/programs';
import { readShelf, shelfKey } from '../src/pages/make/writings';

const PUBLIC = new URL('../public', import.meta.url).pathname;

/** A Storage in memory, as the browser's localStorage. */
class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

beforeEach(() => {
  state.user = null;
  state.chats = [];
  vi.stubGlobal('localStorage', new MemoryStorage());
});

const at = (path: string) =>
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: [path] }, createElement(Routes, null, createElement(Route, { path: '/make/*', element: createElement(MakeRoutes) })))),
  );
const tabs = (page: string, word: string) =>
  [...(page.match(new RegExp(`<nav aria-label="make ${word}" class="c64-links">(.*?)</nav>`, 'u'))?.[1] ?? '').matchAll(/<a([^>]*)>([^<]+)<\/a>/gu)].map((m) => ({
    href: /href="([^"]+)"/u.exec(m[1])?.[1],
    name: m[2],
    lit: m[1].includes('aria-current="page"'),
  }));
const panels = (page: string) => [...page.matchAll(/<aside class="make-panel (make-left|make-right)"><h2 class="make-panel-title">(?:<i[^>]*><\/i> )?([^<]+)<\/h2>/gu)].map((m) => [m[1], m[2]]);

describe('make·music', () => {
  it('has the bar: LEARN, then Studio and the three schools; Studio lit', () => {
    const page = at('/make/music');
    expect(page).toContain('make<span class="suite-dot">·</span>music');
    expect(tabs(page, 'music')).toEqual([
      { href: '/make/music/learn', name: 'Learn', lit: false },
      { href: '/make/music', name: 'Studio', lit: true },
      { href: '/schools/piano', name: 'Piano', lit: false },
      { href: '/schools/drums', name: 'Drums', lit: false },
      { href: '/schools/production', name: 'Production', lit: false },
    ]);
  });

  it('is a desk like code’s: your songs on the left, Studio on the screen, the helper on the right', () => {
    const page = at('/make/music');
    expect(panels(page)).toEqual([['make-left', 'Your songs'], ['make-right', 'Ask for help']]);
    expect(page).toContain('<div class="make-screen">');
    expect(page).toContain('href="/studio?create=1"');
    expect(page).toContain('Sign in to see your songs.');
    expect(page).toContain('Sign in to ask');
    expect(existsSync(PUBLIC + '/landing/studio-wide.webp')).toBe(true);
  });

  it('signed in, the helper is the make-chat on the Studio part', () => {
    state.user = { id: 'u1', email: 'a@b.c', name: 'A', isAdmin: false };
    at('/make/music');
    expect(state.chats).toHaveLength(1);
    expect(state.chats[0]).toMatchObject({ endpoint: '/api/assistant/make-chat', chatId: null, extraBody: { part: 'studio', work: null } });
  });

  it('LEARN has MAKE\u2019s eight music books, read here, and Music from Code, read in casperaki code', () => {
    const page = at('/make/music/learn');
    expect(tabs(page, 'music').filter((t) => t.lit).map((t) => t.name)).toEqual(['Learn']);
    expect(MAKE_PROGRAMS.music.books.map((b) => b.title)).toEqual(['Reading Music', 'Chords and Keys', 'Rhythm and Beats', 'Songwriting', 'Music Production', 'Instruments', 'Music Through Time', 'Your Voice', 'Music from Code']);
    for (const id of ['reading-music', 'chords-and-keys', 'rhythm-and-beats', 'songwriting', 'music-production', 'instruments', 'music-through-time', 'your-voice']) expect(page).toContain(`href="/make/music/learn/${id}"`);
    expect(page).toContain('href="https://casperaki64.test/code/?from=make#learn/music-from-code"');
  });
});

describe('make·write', () => {
  it('has LEARN and Stories, Books, Poems and Scripts, each a desk with its own pieces and the helper', () => {
    expect(tabs(at('/make/write/poems'), 'write')).toEqual([
      { href: '/make/write/learn', name: 'Learn', lit: false },
      { href: '/make/write/stories', name: 'Stories', lit: false },
      { href: '/make/write/books', name: 'Books', lit: false },
      { href: '/make/write/poems', name: 'Poems', lit: true },
      { href: '/make/write/scripts', name: 'Scripts', lit: false },
    ]);
    for (const t of WRITE_TABS) {
      const page = at(t.to);
      expect(panels(page)).toEqual([['make-left', `Your ${t.name.toLowerCase()}`], ['make-right', 'Ask for help']]);
      expect(page).toContain(`+ New ${t.one}`);
      expect(page).not.toContain('Coming soon');
    }
    const shelf = at('/make/write/learn');
    for (const id of ['how-stories-work', 'characters-and-dialogue', 'poems', 'writing-scripts', 'writing-a-book', 'words-and-sentences']) expect(shelf).toContain(`href="/make/write/learn/${id}"`);
  });

  it('lists only this login’s pieces of this kind, from the browser', () => {
    state.user = { id: 'u7', email: 'a@b.c', name: 'A', isAdmin: false };
    localStorage.setItem(shelfKey('u7'), JSON.stringify([
      { id: 'p1', kind: 'poems', title: 'Moon Song', text: 'the moon is round', updatedAt: '2026-12-28T10:00:00Z' },
      { id: 's1', kind: 'stories', title: 'The Lighthouse Cat', text: 'Milo', updatedAt: '2026-12-28T09:00:00Z' },
    ]));
    localStorage.setItem(shelfKey('guest'), JSON.stringify([{ id: 'g1', kind: 'poems', title: 'Guest poem', text: '', updatedAt: '2026-12-28T08:00:00Z' }]));
    const page = at('/make/write/poems');
    expect(page).toContain('Moon Song');
    expect(page).toContain('4 words');
    expect(page).not.toContain('The Lighthouse Cat');
    expect(page).not.toContain('Guest poem');
    expect(state.chats[0]).toMatchObject({ extraBody: { part: 'poems', work: null } });
  });

  it('a shelf that cannot be read is an error naming it', () => {
    localStorage.setItem(shelfKey('guest'), '{"not":"a list"}');
    expect(() => readShelf('guest')).toThrow(/casperaki\.make\.write\.v1:guest.*not a list/u);
  });
});

describe('MAKE', () => {
  it('opens make·music; the menu has the other programs on the gateway and MAKE’s two in MAKE’s place', () => {
    const page = at('/make/write/stories');
    expect([...page.matchAll(/<a class="suite-item suite-item-(?:home|code|chess|discover)" role="menuitem" href="([^"]+)"/gu)].map((m) => m[1])).toEqual([
      'https://casperaki64.test/64/',
      'https://casperaki64.test/code/',
      'https://casperaki64.test/chess/',
      'https://casperaki64.test/64/discover.html',
    ]);
    expect(page).toContain('<a class="suite-item suite-item-music" role="menuitem" href="/make/music" data-discover="true"><b>make·music</b>');
    expect(page).toContain('<div class="suite-item suite-item-music here" role="menuitem"><b>make·write</b>');
    expect(existsSync(PUBLIC + '/64/fonts/JeffPixel.woff2')).toBe(true);
  });

  it('names an address it has no page for', () => {
    expect(at('/make/paint')).toContain('MAKE has no page at /make/paint.');
  });
});
