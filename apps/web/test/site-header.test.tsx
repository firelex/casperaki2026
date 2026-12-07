// The site's header, the same on every page: logo, the sections (the current one lit), and the account menu when
// signed in or Sign in when not; a section's own places in a row under it.
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ user: null as null | { isAdmin: boolean; email: string; name: string } }));
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: auth.user, signIn: () => undefined, signOut: async () => undefined }) }));
vi.mock('../src/state/session', () => ({ useSession: () => ({ activeSong: undefined }) }));
vi.mock('../src/layout/TasksMenu', () => ({ TasksMenu: () => createElement('span', { 'data-tasks': '' }) }));

import { AppHeader } from '../src/layout/AppHeader';
import { reloadsBetween } from '../src/layout/crossing';
import { SchoolHeader } from '../src/layout/SchoolHeader';
import { sectionOf, SiteHeader } from '../src/layout/SiteHeader';
import { LegalPage } from '../src/pages/start/LegalPage';
import { TeamPage } from '../src/pages/start/TeamPage';
import { TvPage } from '../src/pages/tv/TvPage';
import { TalentHeader } from '../src/talent/TalentHeader';

const at = (path: string, el: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, el));
const sections = (html: string) =>
  [...(/<nav aria-label="Casperaki" class="site-links">(.*?)<\/nav>/u.exec(html)?.[1] ?? '').matchAll(/<a ([^>]*)>([^<]+)</gu)].map((m) => [
    /href="([^"]+)"/u.exec(m[1])?.[1],
    m[2],
    m[1].includes('aria-current="page"') ? 'lit' : '',
  ]);
const LOGO = '<img src="/brand/casperaki-logo.svg" alt="Casperaki" width="162" height="19" class="block h-[19px] w-auto"/>';

beforeEach(() => {
  auth.user = null;
});

describe('the site header', () => {
  it('is the same on every kind of page: the logo, the five sections, the current one lit', () => {
    const pages: [string, ReactElement, string][] = [
      ['/team', createElement(TeamPage), 'Team'],
      ['/imprint', createElement(LegalPage, { title: 'Imprint' }), ''],
      ['/showcase', createElement(TvPage), 'Showcase'],
      ['/schools/piano', createElement(SchoolHeader), 'Learn'],
    ];
    for (const [path, page, lit] of pages) {
      const html = at(path, page);
      expect(html.match(/<header class="site-header"/gu)?.length, path).toBe(1);
      expect(html, path).toContain(LOGO);
      expect(sections(html).map((s) => s[1]), path).toEqual(['Studio', '1 in 360 Talent', 'Showcase', 'Learn', 'Team']);
      expect(sections(html).filter((s) => s[2] === 'lit').map((s) => s[1]), path).toEqual(lit ? [lit] : []);
    }
  });

  it('signed out: Sign in (not on the sign-in page itself); signed in: the tasks and the account menu, on every section; the sections menu (below 1024 px) everywhere', () => {
    expect(at('/team', createElement(SiteHeader))).toContain('>Sign in</button>');
    expect(at('/sign-in', createElement(SiteHeader))).not.toContain('Sign in');
    auth.user = { isAdmin: false, email: 'a@b.c', name: 'Ann' };
    for (const [path, el] of [['/team', createElement(SiteHeader)], ['/studio', createElement(AppHeader)], ['/talent', createElement(TalentHeader)], ['/schools/drums', createElement(SchoolHeader)]] as const) {
      const html = at(path, el);
      expect(html, path).toContain('data-account-menu');
      expect(html, path).toContain('data-tasks');
      expect(html, path).toContain('data-sections-menu');
      expect(html, path).not.toContain('Sign in');
    }
  });

  it('a section’s places sit in the row under it: Studio’s (with Hum a song and New song), 1 in 360’s and the schools', () => {
    auth.user = { isAdmin: false, email: 'a@b.c', name: 'Ann' };
    const row = (html: string, label: string) => [...(new RegExp(`<nav aria-label="${label}" class="site-section-links">(.*?)</nav>`, 'u').exec(html)?.[1] ?? '').matchAll(/href="([^"]+)"/gu)].map((m) => m[1]);
    const studio = at('/sounds', createElement(AppHeader));
    expect(row(studio, 'Studio')).toEqual(['/studio', '/sounds', '/singers', '/melodies']);
    expect(studio).toContain('>New song</button>');
    expect(studio).toMatch(/<a aria-current="page" class="site-link is-on" href="\/sounds"/u);
    expect(at('/editor/s1/timeline', createElement(AppHeader, { compact: true }))).not.toContain('site-section');
    expect(row(at('/talent', createElement(TalentHeader)), '1 in 360')).toEqual(['/talent', '/talent/singers']);
    expect(row(at('/schools/piano', createElement(SchoolHeader)), 'Schools')).toEqual(['/schools/piano', '/schools/drums', '/schools/production']);
  });

  it('knows the section of an address, and reloads the page only between Showcase and the rest', () => {
    expect(['/', '/studio', '/editor/x/timeline', '/sounds', '/talent/singers/new', '/showcase/cassie', '/schools/piano/1', '/team', '/imprint'].map(sectionOf)).toEqual([
      undefined, 'Studio', 'Studio', 'Studio', '1 in 360 Talent', 'Showcase', 'Learn', 'Team', undefined,
    ]);
    expect(reloadsBetween('/', '/showcase')).toBe(true);
    expect(reloadsBetween('/showcase/cassie', '/#learn-section')).toBe(true);
    expect(reloadsBetween('/showcase', '/showcase?artist=cassie')).toBe(false);
    expect(reloadsBetween('/studio', '/team')).toBe(false);
  });
});
