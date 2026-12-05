// The public pages: the start page with the three Casperaki apps, and Showcase with its songs.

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
  it('names the three apps and links to the two that are open, then the three schools', () => {
    const page = html(StartPage);
    for (const name of ['Casperaki Studio', 'Showcase', '1 in 360 Talent']) expect(page).toContain(name);
    expect(page).not.toContain('Casperaki Films');
    expect(page).not.toContain('Casperaki TV');
    expect([...page.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1])).toEqual(['/studio', '/showcase', '/schools/piano', '/schools/drums', '/schools/production']);
    expect(page.match(/Coming soon/gu)).toHaveLength(1);
    expect(page).toContain('Learn to play, and learn to mix.');
  });

  it('opens 1 in 360 for admins', () => {
    const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(StartPage, { talent: true })));
    expect(page).toContain('href="/talent"');
    expect(page).not.toContain('Coming soon');
  });

  it('opens with "Pop deserves better." over six pictures that exist (the CSS cross-fade is timed for six)', () => {
    const page = html(StartPage);
    expect(page).toContain('<h1 id="start-title" class="start-headline">Pop deserves better.</h1>');
    const pictures = [...page.matchAll(/<img src="([^"]+)" alt="" class="start-hero-picture"/gu)].map((m) => m[1]);
    expect(pictures).toHaveLength(6);
    for (const picture of pictures) expect(existsSync(PUBLIC + picture), picture).toBe(true);
    expect(pictures).not.toContain('/start/films.webp');
  });

  it('renders no reveal on the server: it is decided in the browser, before the first paint', () => {
    expect(html(StartPage)).not.toContain('start-reveal');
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

describe('Showcase', () => {
  it('is called Showcase', () => {
    expect(html(TvPage)).toContain('>Showcase</h1>');
  });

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
