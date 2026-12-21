// 1 in 360 (docs/superpowers/specs/2026-12-05-talent-submit-design.md): the user's castings, in the making with their
// progress, ready to watch, or failed with the reason; the list is polled while one is in the making.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { BrainClient } from '../src/api/client';
import { talentApiOf, type TalentCasting } from '../src/api/talent';
import { anyInTheMaking, CastingsList } from '../src/talent/TalentPage';

const casting = (songId: string, extra: Partial<TalentCasting>): TalentCasting => ({
  songId,
  title: `Song ${songId}`,
  singerName: 'Ice',
  rapperId: null,
  state: 'ready',
  playable: true,
  updatedAt: '2026-12-05T10:00:00Z',
  ...extra,
});
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1]);
const list = (castings: TalentCasting[]) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(CastingsList, { castings })));

describe('your castings', () => {
  it('a ready casting has Watch, opening its live show', () => {
    const page = list([casting('a1', { title: 'Hold Me Now' })]);
    expect(page).toContain('Hold Me Now');
    expect(page).toContain('Sung by Ice');
    expect(page).toContain('>Watch<');
    expect(links(page)).toEqual(['/talent/casting/a1']);
  });

  it('a rapped casting’s Watch names its rapper, as the player is asked for them', () => {
    expect(links(list([casting('a1', { rapperId: 'r-000000000001' })]))).toEqual(['/talent/casting/a1?rapper=r-000000000001']);
  });

  it('one in the making shows its step and a progress bar, and no Watch', () => {
    const page = list([casting('b2', { state: 'voicing', step: 'line 3 of 12', percent: 40, playable: false })]);
    expect(page).toContain('Voicing the casting: line 3 of 12');
    expect(page).toContain('aria-valuenow="40"');
    expect(page).toContain('width:40%');
    expect(page).not.toContain('Watch');
    expect(links(page)).toEqual([]);
    expect(list([casting('c3', { state: 'writing', playable: false })])).toContain('Writing the script');
  });

  it('one in the making whose performance is ready has Watch beside its progress', () => {
    const page = list([casting('e5', { state: 'voicing', step: 'line 3 of 12', percent: 40, playable: true })]);
    expect(page).toContain('>Watch<');
    expect(links(page)).toEqual(['/talent/casting/e5']);
    expect(page).toContain('Voicing the casting: line 3 of 12');
    expect(links(list([casting('f6', { state: 'ready', playable: false })]))).toEqual([]);
  });

  it('a failed one says why', () => {
    const page = list([casting('d4', { state: 'failed', playable: false, message: 'The script could not be written: the model timed out' })]);
    expect(page).toContain('Failed: The script could not be written: the model timed out');
    expect(page).not.toContain('Watch');
  });

  it('says so when there is no casting yet', () => {
    expect(list([])).toContain('No casting yet');
  });

  it('is polled only while a casting is being written or voiced', () => {
    expect(anyInTheMaking([casting('a', {}), casting('b', { state: 'failed' })])).toBe(false);
    expect(anyInTheMaking([casting('a', {}), casting('b', { state: 'writing' })])).toBe(true);
    expect(anyInTheMaking([casting('a', { state: 'voicing' })])).toBe(true);
  });
});

describe('the talent API', () => {
  it('lists the castings, the singers and a singer’s songs, and submits a casting', async () => {
    const asked: { url: string; method: string; body: unknown }[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      asked.push({ url, method: init.method!, body: init.body === undefined ? undefined : JSON.parse(init.body as string) });
      const body = url === '/api/talent/castings' && init.method === 'POST' ? { casting: casting('s1', { state: 'writing' }) } : url.startsWith('/api/talent/songs') ? { songs: [] } : url === '/api/talent/singers' ? { singers: [] } : { castings: [casting('s1', {})] };
      return new Response(JSON.stringify(body), { status: init.method === 'POST' ? 202 : 200 });
    };
    const talentApi = talentApiOf(new BrainClient({ fetch: fetch as typeof globalThis.fetch }));
    expect(await talentApi.castings()).toHaveLength(1);
    expect(await talentApi.singers()).toEqual([]);
    expect(await talentApi.songs('av 1')).toEqual([]);
    expect((await talentApi.submit({ songId: 's1', avatarId: 'av1' })).state).toBe('writing');
    expect(asked.map((a) => `${a.method} ${a.url}`)).toEqual(['GET /api/talent/castings', 'GET /api/talent/singers', 'GET /api/talent/songs?avatarId=av%201', 'POST /api/talent/castings']);
    expect(asked[3]!.body).toEqual({ songId: 's1', avatarId: 'av1' });
  });

  it('a refused casting fails with the brain’s message', async () => {
    const fetch = async () => new Response(JSON.stringify({ error: 'not_sung', message: 'This song is not sung by Ice’s voice.' }), { status: 400 });
    const talentApi = talentApiOf(new BrainClient({ fetch: fetch as typeof globalThis.fetch }));
    await expect(talentApi.submit({ songId: 's1', avatarId: 'av1' })).rejects.toThrow('This song is not sung by Ice’s voice.');
  });
});

describe('the start page', () => {
  it('does not link 1 in 360 for now (owner, 2026-12-21); its pages still work at /talent', async () => {
    const { StartPage } = await import('../src/pages/start/StartPage');
    const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(StartPage)));
    expect(links(page)).not.toContain('/talent');
  });
});

describe('the live casting request', () => {
  it('asks for landscape, with the chosen rapper when there is one', async () => {
    const { liveCastingPath } = await import('../src/api/liveCasting');
    expect(liveCastingPath('a1', null)).toBe('/api/songs/a1/casting/live?orientation=landscape');
    expect(liveCastingPath('a1', 'av 1')).toBe('/api/songs/a1/casting/live?orientation=landscape&rapperId=av%201');
  });
});
