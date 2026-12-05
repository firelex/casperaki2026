// The public pages: the start page with the four Casperaki apps, and Casperaki TV with its songs.

import { existsSync } from 'node:fs';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { StartPage } from '../src/pages/start/StartPage';
import { TvPage } from '../src/pages/tv/TvPage';
import { SCHOOL_ENTRIES } from '../src/schools/entries';
import { VIDEOS } from '../src/pages/tv/videos';

const html = (page: ComponentType) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page)));
const PUBLIC = new URL('../public', import.meta.url).pathname;

describe('the start page', () => {
  it('names the four apps and links to the two that exist, then the three schools', () => {
    const page = html(StartPage);
    for (const name of ['Casperaki Studio', 'Casperaki Films', 'Casperaki TV', '1 in 360 Talent']) expect(page).toContain(name);
    expect([...page.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1])).toEqual(['/studio', '/tv', '/schools/piano', '/schools/drums', '/schools/production']);
    expect(page.match(/Coming soon/gu)).toHaveLength(2);
    expect(page).toContain('Learn to play, and learn to mix.');
    expect(page).not.toContain('Watch, listen, then play along.');
  });
});

describe('the school entries', () => {
  it('end with Music Production', () => {
    expect(SCHOOL_ENTRIES).toHaveLength(3);
    expect(SCHOOL_ENTRIES[2]).toMatchObject({
      to: '/schools/production',
      name: 'Music Production',
      body: 'Mix your first song: what each part does, and how to balance them.',
      image: '/start/production-school.webp',
    });
  });
});

describe('Casperaki TV', () => {
  it('offers every video’s song to hear and download, from files that exist', () => {
    const page = html(TvPage);
    for (const video of VIDEOS) {
      expect(page).toContain(`download="${video.artist} - ${video.song}.mp3"`);
      expect(page).toContain(`href="${video.youtube}"`);
      expect(existsSync(PUBLIC + video.mp3), video.mp3).toBe(true);
      expect(existsSync(PUBLIC + video.image), video.image).toBe(true);
    }
  });
});
