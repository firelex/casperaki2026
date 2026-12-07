// Showcase's pop stars: a filter by singer, and a page per singer for fans and press (backstory, the music video,
// the model card, stills and the press downloads).
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { ArtistPage } from '../src/pages/tv/ArtistPage';
import { TvPage } from '../src/pages/tv/TvPage';
import { SOURCE_FILES } from '../src/pages/tv/sources';
import { ARTISTS, shownImage, VIDEOS } from '../src/pages/tv/videos';

const PUBLIC = new URL('../public', import.meta.url).pathname;
const at = (path: string) =>
  renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [path] }, createElement(Routes, null, createElement(Route, { path: '/showcase', element: createElement(TvPage) }), createElement(Route, { path: '/showcase/:artist', element: createElement(ArtistPage) }))),
  );
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/gu)].map((m) => m[1]!);

describe('the Showcase filter', () => {
  it('shows every video, with a chip per pop star', () => {
    const page = at('/showcase');
    for (const v of VIDEOS) expect(page).toContain(v.song);
    expect(hrefs(page)).toEqual(expect.arrayContaining(['/showcase', '/showcase?artist=cassie', '/showcase?artist=marbox', '/showcase?artist=deejay-one']));
  });

  it('shows one pop star’s videos when chosen, with a link to their page', () => {
    const page = at('/showcase?artist=marbox');
    expect(page).toContain('Hold Me Now');
    expect(page).not.toContain('Casper Pop');
    expect(hrefs(page)).toContain('/showcase/marbox');
  });
});

describe('the source files', () => {
  it('Showcase points to the songs and videos on Hugging Face, with their licence', () => {
    const page = at('/showcase');
    expect(SOURCE_FILES.url).toBe('https://huggingface.co/datasets/mstrasser/casperaki-showcase');
    expect(hrefs(page)).toContain(SOURCE_FILES.url);
    expect(page).toContain('CC BY-NC 4.0');
  });
});

describe('a pop star’s page', () => {
  it('tells the story, plays the video and offers the press kit', () => {
    const page = at('/showcase/cassie');
    const cassie = ARTISTS.find((a) => a.id === 'cassie')!;
    expect(page).toContain(cassie.backstory[0]!.slice(0, 40));
    expect(page).toContain('virtual pop star');
    expect(page).toContain('Play the video');
    const links = hrefs(page);
    expect(links).toContain(cassie.modelCard);
    for (const s of cassie.stills) expect(links).toContain(s);
    expect(links).toContain('/tv/cassie-casper-pop.mp3');
    expect(links).toContain('/api/showcase/files/cassie-casper-pop-music-video.mp4');
    // shown as optimised WebP, downloaded full size
    expect(page).toContain(`src="${shownImage(cassie.modelCard)}"`);
    for (const st of cassie.stills) expect(page).toContain(`src="${shownImage(st)}"`);
    expect(page).not.toMatch(/<img [^>]*src="[^"]+\.jpg"/u);
    expect(links).toContain(SOURCE_FILES.url);
  });

  it('says so for a pop star it does not know', () => {
    expect(at('/showcase/nobody')).toContain('No pop star called');
  });

  it('every picture and download in the web app exists', () => {
    for (const a of ARTISTS) {
      for (const f of [a.modelCard, a.portrait, ...a.stills]) {
        expect(existsSync(PUBLIC + f), f).toBe(true);
        expect(existsSync(PUBLIC + shownImage(f)), shownImage(f)).toBe(true);
      }
      expect(a.musicVideo).toMatch(/^\/api\/showcase\/files\/[a-z0-9-]+\.mp4$/u);
    }
    for (const v of VIDEOS) expect(ARTISTS.some((a) => a.id === v.artistId), v.song).toBe(true);
  });
});
