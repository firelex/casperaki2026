// Real-time casting 1, Task 4: 1 in 360 lists the songs that have a casting, each to watch live.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { TalentList } from '../src/talent/TalentPage';

describe('1 in 360', () => {
  it('links every song with a casting to its live show', () => {
    const page = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(TalentList, { castings: [{ songId: 'a1', title: 'Hold Me Now' }, { songId: 'b2', title: 'Electric Daydream' }] })),
    );
    expect(page).toContain('Hold Me Now');
    expect(page).toContain('Electric Daydream');
    expect([...page.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1])).toEqual(['/talent/casting/a1', '/talent/casting/b2']);
  });

  it('says so when no song has a casting', () => {
    const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TalentList, { castings: [] })));
    expect(page).toContain('No casting yet');
  });
});

describe('the start page for admins', () => {
  it('opens 1 in 360', async () => {
    const { StartPage } = await import('../src/pages/start/StartPage');
    const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(StartPage, { talent: true })));
    expect([...page.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1])).toContain('/talent');
  });
});

describe('the live casting request', () => {
  it('asks for landscape, with the chosen rapper when there is one', async () => {
    const { liveCastingPath } = await import('../src/api/liveCasting');
    expect(liveCastingPath('a1', null)).toBe('/api/songs/a1/casting/live?orientation=landscape');
    expect(liveCastingPath('a1', 'av 1')).toBe('/api/songs/a1/casting/live?orientation=landscape&rapperId=av%201');
  });
});
