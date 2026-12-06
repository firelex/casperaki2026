// 1 in 360: every page has 1 in 360's header and breadcrumbs (the singer designer no longer has Studio's navigation),
// the singer's backstory in the designer (with its AI buttons), and a new casting starting from the singer's backstory.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { avatarsQueryKey, BACKSTORY_MAX, type AvatarInfo } from '../src/api/avatars';
import { talentCastingsQueryKey, type TalentCasting, type TalentSinger } from '../src/api/talent';
import { aiProblem, BackstoryField } from '../src/avatars/BackstoryField';
import { AvatarsPage } from '../src/pages/AvatarsPage';
import { DressingRoomPage } from '../src/pages/DressingRoomPage';
import { RealisticDressingRoomPage } from '../src/pages/RealisticDressingRoomPage';
import { castingCrumb, LiveCastingPage } from '../src/talent/LiveCastingPage';
import { NewCastingPage, singerBackstory } from '../src/talent/NewCastingPage';
import { TalentPage } from '../src/talent/TalentPage';

vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: { isAdmin: true, email: 'a@b.c', name: 'A' } }) }));
vi.mock('../src/state/session', () => ({ useSession: () => ({ activeSong: undefined }) }));
vi.mock('../src/state/tasks', () => ({ useTasks: () => ({ data: [] }) }));
// The live player draws with the video engine's live scene (not needed for the page's top).
vi.mock('../src/talent/LiveCastingPlayer', () => ({ LiveCastingPlayer: () => null }));

const avatar = (id: string, name: string, backstory?: string): AvatarInfo => ({
  id,
  style: 'anime',
  name,
  singerId: null,
  portraitUrl: `/p/${id}.png`,
  createdAt: 't',
  updatedAt: 't',
  ...(backstory ? { backstory } : {}),
});
const casting: TalentCasting = { songId: 's1', title: 'Hold Me Now', singerName: 'Mia', rapperId: null, state: 'ready', playable: true, updatedAt: 't' };

/** The page at `path` (matched by `route`), with some queries' answers already known. */
function page(route: string, path: string, el: ReactElement, known: [readonly unknown[], unknown][] = []): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [key, data] of known) client.setQueryData(key, data);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(MemoryRouter, { initialEntries: [path] }, createElement(Routes, null, createElement(Route, { path: route, element: el })))),
  );
}

/** The breadcrumbs as [label, link or null]. */
function crumbs(html: string): [string, string | null][] {
  const nav = /<nav aria-label="Breadcrumbs"[^>]*>(.*?)<\/nav>/su.exec(html);
  if (!nav) throw new Error('the page has no breadcrumbs');
  return [...nav[1]!.matchAll(/<li class="min-w-0 truncate">(?:<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>|<span[^>]*>([^<]*)<\/span>)<\/li>/gu)].map((m) => [m[2] ?? m[3]!, m[1] ?? null]);
}

/** Studio's navigation (layout/AppHeader.tsx) is not on the page. */
const noStudioNav = (html: string) => {
  expect(html).not.toContain('aria-label="Main"');
  expect(html).not.toContain('New song');
  expect(html).toContain('aria-label="1 in 360"');
};

describe('breadcrumbs and the 1 in 360 header on every page', () => {
  it('your castings', () => {
    const html = page('/talent', '/talent', createElement(TalentPage));
    expect(crumbs(html)).toEqual([
      ['1 in 360', '/talent'],
      ['Your castings', null],
    ]);
    noStudioNav(html);
  });

  it('a new casting', () => {
    expect(crumbs(page('/talent/new', '/talent/new', createElement(NewCastingPage)))).toEqual([
      ['1 in 360', '/talent'],
      ['New casting', null],
    ]);
  });

  it('your singers, with no Studio navigation', () => {
    const html = page('/talent/singers', '/talent/singers', createElement(AvatarsPage));
    expect(crumbs(html)).toEqual([
      ['1 in 360', '/talent'],
      ['Your singers', null],
    ]);
    noStudioNav(html);
  });

  it('a new singer and a singer by name, with no Studio navigation', () => {
    const fresh = page('/talent/singers/new', '/talent/singers/new', createElement(DressingRoomPage));
    expect(crumbs(fresh)).toEqual([
      ['1 in 360', '/talent'],
      ['Your singers', '/talent/singers'],
      ['New singer', null],
    ]);
    noStudioNav(fresh);
    const mia = page('/talent/singers/:avatarId', '/talent/singers/a-000000000001', createElement(DressingRoomPage), [[avatarsQueryKey, { avatars: [avatar('a-000000000001', 'Mia')] }]]);
    expect(crumbs(mia).at(-1)).toEqual(['Mia', null]);
    noStudioNav(mia);
  });

  it('the realistic dressing room', () => {
    const html = page('/talent/singers/realistic/:avatarId', '/talent/singers/realistic/a-000000000002', createElement(RealisticDressingRoomPage), [
      [avatarsQueryKey, { avatars: [avatar('a-000000000002', 'Jun')] }],
    ]);
    expect(crumbs(html)).toEqual([
      ['1 in 360', '/talent'],
      ['Your singers', '/talent/singers'],
      ['Jun', null],
    ]);
    noStudioNav(html);
  });

  it('a casting being watched, by its song’s title', () => {
    const html = page('/talent/casting/:songId', '/talent/casting/s1', createElement(LiveCastingPage), [[talentCastingsQueryKey, [casting]]]);
    expect(crumbs(html)).toEqual([
      ['1 in 360', '/talent'],
      ['Your castings', '/talent'],
      ['Hold Me Now', null],
    ]);
    expect(castingCrumb(undefined, 's1')).toBe('Casting');
  });
});

describe('the singer’s backstory in the designer', () => {
  const noop = () => undefined;
  const draftRequest = () => ({ style: 'anime' as const, name: 'Mia', singerId: null, recipe: { pack: 'drophunter', parts: {}, textures: {}, colors: {} } });
  const field = (value: string, name: string) => renderToStaticMarkup(createElement(BackstoryField, { value, onChange: noop, name, draftRequest }));

  it('counts up to 1200 characters and offers both AI buttons', () => {
    const html = field('Grew up by the sea.', 'Mia');
    expect(html).toContain(`maxLength="${BACKSTORY_MAX}"`);
    expect(html).toContain(`19 / ${BACKSTORY_MAX}`);
    expect(html).toContain('Draft with AI');
    expect(html).toContain('Polish with AI');
    expect(html).not.toMatch(/disabled=""[^>]*data-ai/u);
    expect(BACKSTORY_MAX).toBe(1200);
  });

  it('needs a name for either button, and text for Polish', () => {
    expect(field('', '')).toMatch(/data-ai="draft" title="Give the singer a name first."[^>]*disabled=""/u);
    expect(aiProblem('draft', 'Mia', '')).toBeUndefined();
    expect(aiProblem('polish', 'Mia', ' ')).toBe('Write something to polish first.');
    expect(aiProblem('polish', 'Mia', 'x'.repeat(1201))).toMatch(/longer than 1200/u);
    expect(aiProblem('polish', 'Mia', 'Mia sings.')).toBeUndefined();
  });

  it('is in the dressing room, holding the saved singer’s backstory', () => {
    const html = page('/talent/singers/:avatarId', '/talent/singers/a-000000000001', createElement(DressingRoomPage), [
      [avatarsQueryKey, { avatars: [avatar('a-000000000001', 'Mia', 'Mia grew up singing.')] }],
      [['avatar-packs'], [{ name: 'drophunter', title: 'Female', thumbnailUrl: '/t.png', manifest: { requiredTraits: [], defaultCullingLayer: -1, traits: [{ trait: 'body', collection: [{ id: '0', name: 'Body', directory: 'b.vrm' }] }], textureCollections: [], colorCollections: [] } }]],
      [['singers'], { singers: [] }],
    ]);
    expect(html).toContain('Mia grew up singing.</textarea>');
    expect(html).toContain('Draft with AI');
  });
});

describe('a new casting starts from the singer’s backstory', () => {
  const singers: TalentSinger[] = [
    { id: 'a1', name: 'Mia', portraitUrl: '/p.png', singerId: 'v1', voiceName: 'Voice', backstory: 'Mia grew up by the sea.' },
    { id: 'a2', name: 'Kai', portraitUrl: '/p.png', singerId: 'v2', voiceName: 'Voice', backstory: null },
  ];
  it('fills the box with it (empty when there is none), and refuses a singer that is not listed', () => {
    expect(singerBackstory(singers, 'a1')).toBe('Mia grew up by the sea.');
    expect(singerBackstory(singers, 'a2')).toBe('');
    expect(() => singerBackstory(singers, 'nobody')).toThrow(/not among your singers/u);
  });
});
