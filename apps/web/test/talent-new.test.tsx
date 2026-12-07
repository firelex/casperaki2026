// 1 in 360: a new casting's three steps (your singer, the song, the back story and the rapper), the old /avatars
// addresses moved to /talent/singers, and Studio's links to the moved designer.
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import type { TalentSinger, TalentSong } from '../src/api/talent';
import { BACKSTORY_MAX, canPerform, castingRequest, draftProblem, rapperChoices, SingerChoice, SongChoice, StoryAndRapper } from '../src/talent/NewCastingPage';
import { movedAvatarPath } from '../src/talent/OldAvatarsRedirect';

vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: { isAdmin: false, email: 'a@b.c', name: 'A' } }) }));
vi.mock('../src/state/session', () => ({ useSession: () => ({ activeSong: undefined }) }));
vi.mock('../src/layout/TasksMenu', () => ({ TasksMenu: () => null }));

const singer = (id: string, voiceName: string | null): TalentSinger => ({ id, name: id.toUpperCase(), portraitUrl: `/p/${id}.png`, singerId: voiceName === null ? null : `v-${id}`, voiceName, backstory: null });
const song = (songId: string, rapInPerformance = false): TalentSong => ({ songId, title: `Song ${songId}`, hasRap: rapInPerformance, rapInPerformance });
const inRouter = (el: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, el));
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1]);
const noop = () => undefined;

describe('step 1: your singer', () => {
  const singers = [singer('ice', 'Ice voice'), singer('mute', null)];

  it('shows every singer with portrait and voice; one without a voice is shown but cannot be chosen', () => {
    const page = inRouter(createElement(SingerChoice, { singers, chosen: null, onChoose: noop }));
    expect(page).toContain('src="/p/ice.png"');
    expect(page).toContain('Voice: Ice voice');
    expect(page).toContain('MUTE');
    expect(page).toContain('No voice yet');
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*data-singer="mute"/u);
    expect(page).not.toMatch(/<button[^>]*disabled=""[^>]*data-singer="ice"/u);
    expect(canPerform(singers[1]!)).toBe(false);
  });

  it('links to the designer for a new singer', () => {
    expect(links(inRouter(createElement(SingerChoice, { singers: [], chosen: null, onChoose: noop })))).toEqual(['/talent/singers/new']);
  });
});

describe('step 2: the song', () => {
  it('lists the songs this singer can perform', () => {
    const page = inRouter(createElement(SongChoice, { songs: [song('s1'), song('s2', true)], chosen: 's2', onChoose: noop }));
    expect(page).toContain('Song s1');
    expect(page).toContain('with a rap part');
    expect(page).toMatch(/aria-pressed="true"[^>]*data-song="s2"/u);
  });

  it('with none, says the song must be sung by this singer’s voice in Studio first, and links there', () => {
    const page = inRouter(createElement(SongChoice, { songs: [], chosen: null, onChoose: noop }));
    expect(page).toContain('sung by this singer');
    expect(links(page)).toEqual(['/studio']);
  });
});

describe('step 3: the back story and the rapper', () => {
  const singers = [singer('ice', 'Ice voice'), singer('fire', 'Fire voice'), singer('mute', null)];

  it('asks for a rapper only when the performance has a rap part, from the other singers with a voice', () => {
    expect(rapperChoices(singers, 'ice').map((s) => s.id)).toEqual(['fire']);
    const plain = inRouter(createElement(StoryAndRapper, { backstory: '', onBackstory: noop, song: song('s1'), rappers: rapperChoices(singers, 'ice'), rapperId: null, onRapper: noop }));
    expect(plain).not.toContain('who raps');
    const rapped = inRouter(createElement(StoryAndRapper, { backstory: '', onBackstory: noop, song: song('s2', true), rappers: rapperChoices(singers, 'ice'), rapperId: null, onRapper: noop }));
    expect(rapped).toContain('who raps');
    expect(rapped).toContain('data-rapper="fire"');
    expect(rapped).not.toContain('data-rapper="ice"');
  });

  it('counts the back story up to its limit', () => {
    const page = inRouter(createElement(StoryAndRapper, { backstory: 'Grew up by the sea.', onBackstory: noop, song: song('s1'), rappers: [], rapperId: null, onRapper: noop }));
    expect(page).toContain(`maxLength="${BACKSTORY_MAX}"`);
    expect(page).toContain(`19 / ${BACKSTORY_MAX}`);
    expect(BACKSTORY_MAX).toBe(1200);
  });
});

describe('submitting', () => {
  const ready = { avatarId: 'ice', song: song('s1'), backstory: '', rapperId: null };

  it('needs a singer, a song, a back story within the limit and, for a rapped performance, a rapper', () => {
    expect(draftProblem({ ...ready, avatarId: null, song: null })).toBe('Choose your singer.');
    expect(draftProblem({ ...ready, song: null })).toBe('Choose the song.');
    expect(draftProblem({ ...ready, backstory: 'x'.repeat(1201) })).toContain('longer than 1200');
    expect(draftProblem({ ...ready, backstory: 'x'.repeat(1200) })).toBeNull();
    expect(draftProblem({ ...ready, song: song('s2', true) })).toBe('Choose who raps.');
    expect(draftProblem({ ...ready, song: song('s2', true), rapperId: 'fire' })).toBeNull();
  });

  it('sends the back story only when written and the rapper only when needed', () => {
    expect(castingRequest(ready)).toEqual({ songId: 's1', avatarId: 'ice' });
    expect(castingRequest({ ...ready, backstory: '  A star.  ', rapperId: 'fire' })).toEqual({ songId: 's1', avatarId: 'ice', backstory: 'A star.' });
    expect(castingRequest({ ...ready, song: song('s2', true), rapperId: 'fire' })).toEqual({ songId: 's2', avatarId: 'ice', rapperId: 'fire' });
    expect(() => castingRequest({ ...ready, song: null })).toThrow('Choose the song.');
  });

  it('goes straight to the casting’s player after submitting, with the rapper of a rapped song', async () => {
    const { castingPlayerPath } = await import('../src/talent/TalentPage');
    expect(castingPlayerPath({ songId: 's 1' })).toBe('/talent/casting/s%201');
    expect(castingPlayerPath({ songId: 's2', rapperId: 'fire' })).toBe('/talent/casting/s2?rapper=fire');
  });
});

describe('the singer designer moved to 1 in 360', () => {
  it('the old /avatars addresses go to the same place under /talent/singers, keeping the id', () => {
    expect(movedAvatarPath('/avatars', '')).toBe('/talent/singers');
    expect(movedAvatarPath('/avatars/new', '')).toBe('/talent/singers/new');
    expect(movedAvatarPath('/avatars/av-1', '?x=1')).toBe('/talent/singers/av-1?x=1');
    expect(movedAvatarPath('/avatars/realistic/new', '')).toBe('/talent/singers/realistic/new');
    expect(movedAvatarPath('/avatars/realistic/av-2', '')).toBe('/talent/singers/realistic/av-2');
    expect(() => movedAvatarPath('/avatarsx', '')).toThrow();
  });

  it('the designer is reached from 1 in 360’s row (Your singers), no longer from Studio’s', async () => {
    const { AppHeader } = await import('../src/layout/AppHeader');
    const { TalentHeader } = await import('../src/talent/TalentHeader');
    const studio = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AppHeader)));
    expect(links(studio)).not.toContain('/talent/singers');
    expect(links(studio)).not.toContain('/avatars');
    expect(links(renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TalentHeader))))).toContain('/talent/singers');
  });

  it('a card’s Edit opens the dressing room at its new place', async () => {
    const { avatarEditPath } = await import('../src/pages/AvatarsPage');
    expect(avatarEditPath({ id: 'a 1', style: 'anime' })).toBe('/talent/singers/a%201');
    expect(avatarEditPath({ id: 'a1', style: 'realistic' })).toBe('/talent/singers/realistic/a1');
  });
});
