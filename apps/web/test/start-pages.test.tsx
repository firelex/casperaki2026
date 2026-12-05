// The public pages: the start page with the three Casperaki apps, and Showcase with its songs.

import { existsSync, statSync } from 'node:fs';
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
    expect([...page.matchAll(/<a [^>]*class="start-app[^"]*"[^>]*href="([^"]+)"|<a [^>]*href="([^"]+)"[^>]*class="start-app[^"]*"/gu)].map((m) => m[1] ?? m[2])).toEqual(['/studio', '/showcase', '/schools/piano', '/schools/drums', '/schools/production']);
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
    expect(page).toContain('<h1 id="start-title" class="start-brand">Pop deserves better.</h1>');
    const pictures = [...page.matchAll(/<img src="([^"]+)" alt="" class="start-hero-picture"/gu)].map((m) => m[1]);
    expect(pictures).toHaveLength(6);
    for (const picture of pictures) expect(existsSync(PUBLIC + picture), picture).toBe(true);
    expect(pictures).not.toContain('/start/films.webp');
  });

  it('gives each picture of the opening its own headline; only the first is shown to screen readers at first', () => {
    const page = html(StartPage);
    const slides = [...page.matchAll(/<div class="start-hero-slide"( data-state="current")?(?: data-state="leaving")?( aria-hidden="true")?><p class="start-headline">([^<]+)<\/p>/gu)];
    expect(slides.map((m) => m[3])).toEqual(['Write your own song.', 'Enter the casting show.', 'Win your music video.', 'Learn to play it.', 'Keep the beat.', 'Mix it like a pro.']);
    expect(slides.map((m) => [m[1] !== undefined, m[2] !== undefined])).toEqual([[true, false], ...Array.from({ length: 5 }, () => [false, true])]);
  });

  it('shows six real screens inside Casperaki, each linking to its place, from files that exist and are small', () => {
    const page = html(StartPage);
    const tiles = [...page.matchAll(/<a class="start-inside-tile start-inside-(\w+)" href="([^"]+)"[^>]*><div class="start-inside-frame"><img src="([^"]+)"/gu)];
    expect(tiles.map((m) => [m[1], m[2]])).toEqual([
      ['console', '/studio'],
      ['songs', '/studio'],
      ['learn', '/studio'],
      ['piano', '/schools/piano/1/12'],
      ['drums', '/schools/drums/1/10'],
      ['production', '/schools/production/1/12'],
    ]);
    for (const [, , , image] of tiles) {
      expect(existsSync(PUBLIC + image), image).toBe(true);
      expect(statSync(PUBLIC + image).size, image).toBeLessThan(150_000);
    }
  });

  it('shows Studio and Showcase by their own screens, 1 in 360 by its picture', () => {
    const page = html(StartPage);
    const screens = [...page.matchAll(/<div class="start-app-screen"><img src="([^"]+)"/gu)].map((m) => m[1]);
    expect(screens).toEqual(['/start/inside/studio.webp', '/start/inside/showcase.webp']);
    for (const screen of screens) expect(existsSync(PUBLIC + screen), screen).toBe(true);
    expect(page).toContain('src="/start/talent.webp" alt="" loading="lazy" class="start-app-image"');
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
      expect(page).toContain(`aria-label="${video.song} by ${video.artist}"`);
      expect(existsSync(PUBLIC + video.mp3), video.mp3).toBe(true);
      expect(existsSync(PUBLIC + video.image), video.image).toBe(true);
    }
  });
});
