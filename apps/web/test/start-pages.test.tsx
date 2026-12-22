// The public pages: the start page with the three Casperaki apps, and Showcase with its songs.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { START_IMAGES, srcSet } from '../src/pages/start/images';
import { LegalPage } from '../src/pages/start/LegalPage';
import { TeachersPage } from '../src/pages/start/TeachersPage';
import { FOUNDERS, TeamPage } from '../src/pages/start/TeamPage';
import { reloads, StartPage } from '../src/pages/start/StartPage';
import { TvPage } from '../src/pages/tv/TvPage';
import { MakePage } from '../src/pages/make/MakePage';
import { C64Page } from '../src/pages/c64/C64Page';
import { SCHOOL_ENTRIES } from '../src/schools/entries';
import { VIDEOS } from '../src/pages/tv/videos';

const html = (page: ComponentType) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page)));
const PUBLIC = new URL('../public', import.meta.url).pathname;

describe('the start page', () => {
  it('is also Studio\u2019s page: under the opening, Studio\u2019s chapters; no schools, no 1 in 360 (owner, 2026-12-21)', () => {
    const page = html(StartPage);
    for (const id of ['how', 'control', 'mix', 'sounds', 'faq']) expect(page).toContain(`id="${id}"`);
    for (const title of ['A song in a second.', 'You hold the controls.', 'Turn your mix all the way up.', 'Not a prompt box.', 'Your next song is a draft away.']) expect(page).toContain(title);
    for (const gone of ['1 in 360', '/schools/', '/talent', 'learn-section', 'From your first beat to the big screen', 'Inside Casperaki']) expect(page).not.toContain(gone);
    expect(page).not.toContain('Coming soon');
  });

  it('opens with the owner’s headline over the two apps’ pictures, which exist', () => {
    const page = html(StartPage);
    expect(page).toContain('<p class="start-brand">Pop music used to be great. Let’s bring it back.</p>');
    expect(page).toContain('<h1 id="start-title" class="start-headline">Create an artist. Make a hit.</h1>');
    expect(page).toContain('Then watch the music videos in Showcase.');
    expect(page).not.toContain('Pop deserves better');
    const actions = page.match(/<div class="start-hero-actions">(.*?)<\/div>/u)?.[1] ?? '';
    expect([...actions.matchAll(/href="([^"]+)"[^>]*>([^<]+)</gu)].map((m) => [m[1], m[2]])).toEqual([['/showcase', 'Watch the videos']]);
    expect(actions).toContain('<button type="button" class="landing-btn landing-btn-primary">Start a song</button>'); // signed out: sign in first
    const pictures = [...page.matchAll(/<img src="([^"]+)" srcSet="[^"]+" sizes="100vw" alt="" class="start-hero-picture"/gu)].map((m) => m[1]);
    expect(pictures).toEqual(['/landing/studio-wide.webp', '/start/tv.webp']);
    for (const picture of pictures) expect(existsSync(PUBLIC + picture), picture).toBe(true);
    expect(pictures).not.toContain('/start/films.webp');
  });

  it('cross-fades its pictures with no black between them: the fade is timed for how many there are', () => {
    const pictures = html(StartPage).match(/class="start-hero-picture"/gu)?.length ?? 0;
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
    const frames = css.match(/@keyframes start-slide \{([^}]*\}){5}/u)?.[0] ?? '';
    const stops = [...frames.matchAll(/([\d.]+)% \{ opacity: (\d)/gu)].map((m) => [Number(m[1]), Number(m[2])]);
    // Each picture holds until its share of the cycle ends (100 / pictures %), then fades out as the next fades in.
    const holdsTo = stops.filter(([, o]) => o === 1).at(-1)?.[0];
    expect(holdsTo).toBeCloseTo(100 / pictures, 1);
  });

  it('has one static headline, no per-picture headlines', () => {
    const page = html(StartPage);
    expect(page).not.toContain('start-hero-slide');
    expect(page.match(/class="start-headline"/gu)).toHaveLength(1);
  });



  it('renders no reveal on the server: it is decided in the browser, before the first paint', () => {
    expect(html(StartPage)).not.toContain('start-reveal');
  });
});

describe('the start page’s bar, journey and footer', () => {
  it('has the site’s header, see-through over the opening, with Sign in when signed out', () => {
    expect(html(StartPage)).toContain('<header class="site-header" data-overlay="true">');
    expect(html(StartPage)).toContain('>Sign in</button>');
  });

  it('links Studio, Showcase and Team from the bar; Showcase loads afresh (it is not cross-origin isolated)', () => {
    const bar = html(StartPage).match(/<nav aria-label="Casperaki" class="site-links">(.*?)<\/nav>/u)?.[1] ?? '';
    expect([...bar.matchAll(/href="([^"]+)"[^>]*>([^<]+)</gu)].map((m) => [m[1], m[2]])).toEqual([['/studio', 'Studio'], ['/showcase', 'Showcase']]);
    expect(reloads('/showcase')).toBe(true);
    expect(reloads('/studio')).toBe(false);
  });

  it('shows the journey in two numbered steps, the first one current at first', () => {
    const steps = [...html(StartPage).matchAll(/<li( data-state="current")?( aria-current="step")?[^>]*><span class="start-journey-bar"><\/span><span class="start-journey-label"><span class="start-journey-number">(\d)<\/span>([^<]+)<\/span><\/li>/gu)];
    expect(steps.map((m) => `${m[3]} ${m[4]}`)).toEqual(['1 Write your song', '2 Watch the videos']);
    expect(steps.map((m) => m[2] !== undefined)).toEqual([true, false]);
  });

  it('links the apps, Team and Imprint, Privacy and Terms from the footer; the legal pages say they are being prepared', () => {
    const footer = html(StartPage).match(/<footer class="start-footer">(.*?)<\/footer>/u)?.[1] ?? '';
    expect([...footer.matchAll(/href="([^"]+)"/gu)].map((m) => m[1])).toEqual(['/studio', '/showcase', '/imprint', '/privacy', '/terms']);
    expect(footer).toContain('© 2026 Casperaki');
    for (const title of ['Imprint', 'Privacy', 'Terms'] as const) {
      const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LegalPage, { title })));
      expect(page).toContain(`>${title}</h1>`);
      expect(page).toContain('This page is being prepared.');
    }
  });
});

describe('For teachers', () => {
  it('has the owner’s headline and text', () => {
    const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TeachersPage)));
    expect(page).toContain('>Write a school musical together.</h1>');
    expect(page).toContain('Help your pupils write original songs, arrange them in Casperaki Studio and bring their own musical to the stage.');
  });
});

describe('Team', () => {
  it('names both founders by first name, without pictures, with their bios and why we made Casperaki', () => {
    const page = html(TeamPage);
    expect(FOUNDERS.map((f) => f.name)).toEqual(['Mathias', 'Stefan']);
    expect(FOUNDERS.map((f) => f.role)).toEqual(['Founder', 'Co-founder']);
    for (const f of FOUNDERS) {
      expect(page).toContain(`>${f.name}</h2>`);
      for (const para of f.bio) expect(page).toContain(para.replaceAll('’', '’'));
    }
    expect(page).not.toContain('<img src="/start/team/');
    expect(page).toContain('He believes technology should expand human creativity, not replace it.');
    expect(page).toContain('Pop music used to be great.');
  });
});

describe('the start page’s pictures', () => {
  it('have their smaller copies, named in each srcset with its width', () => {
    for (const image of START_IMAGES) {
      for (const [file] of srcSet(image).split(', ').map((c) => c.split(' '))) expect(existsSync(PUBLIC + file), file).toBe(true);
    }
    expect(srcSet('/start/talent.webp')).toBe('/start/talent-640.webp 640w, /start/talent-1280.webp 1280w, /start/talent.webp 1890w');
    expect(() => srcSet('/start/films.webp')).toThrow(/no width/u);
  });

  it('give shared links a picture: the site’s Open Graph and Twitter card point at a file that exists', () => {
    const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(index).toContain('<meta property="og:image" content="https://casperaki.com/share/casperaki.jpg" />');
    expect(index).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(existsSync(PUBLIC + '/share/casperaki.jpg')).toBe(true);
  });
});

describe('the school entries', () => {
  it('end with Music Production', () => {
    expect(SCHOOL_ENTRIES).toHaveLength(3);
    expect(SCHOOL_ENTRIES[2]).toMatchObject({
      to: '/schools/production',
      name: 'Music Production',
      body: 'Mix a real song. Bring the vocals forward, balance the drums and make it stick.',
      image: '/start/production-school.webp',
    });
  });
});

describe('Casperaki 64’s public page (/c64)', () => {
  it('explains the three programs in chapters, with real screenshots that exist, none twice', () => {
    const page = html(C64Page);
    for (const id of ['make', 'build', 'think', 'parents']) expect(page).toContain(`id="${id}"`);
    for (const title of ['Make music.', 'Build games.', 'Think ahead.', 'You decide how it helps.']) expect(page).toContain(title);
    const pictures = [...page.matchAll(/<img src="([^"]+)"/gu)].map((m) => m[1]!).filter((p) => !p.endsWith('.svg'));
    expect(pictures.length).toBe(10);
    expect(new Set(pictures).size).toBe(pictures.length);
    for (const p of pictures) {
      expect(p, p).toMatch(/^\/(64\/screens|start\/inside)\//u);
      expect(existsSync(PUBLIC + p), p).toBe(true);
    }
    expect(existsSync(PUBLIC + '/64/scene.webp')).toBe(true);
  });

  it('opens MAKE here and THINK on the gateway', () => {
    const page = html(C64Page);
    expect(page).toMatch(/href="\/make"[^>]*>Open MAKE</u);
    expect(page).toContain('href="https://datigator.tail705b8f.ts.net/chess/"');
  });
});

describe('MAKE (Casperaki 64)', () => {
  it('shows Studio first, then the three schools, each linking to its place, with pictures that exist', () => {
    const page = html(MakePage);
    expect(page).toContain('<h1 class="make-title">Make</h1>');
    const cards = [...page.matchAll(/<a class="make-card[^"]*" href="([^"]+)"[^>]*>(?:<div class="make-card-tint">)?<img src="([^"]+)"/gu)];
    expect(cards.map((m) => m[1])).toEqual(['/studio', '/schools/piano', '/schools/drums', '/schools/production']);
    for (const [, , image] of cards) expect(existsSync(PUBLIC + image), image).toBe(true);
    for (const action of ['Make a song', 'Learn piano', 'Learn drums', 'Learn to mix']) expect(page).toContain(`>${action}</span>`);
  });

  it('has Casperaki 64’s bar: the menu of its programs (MAKE here, the others on the gateway) and MAKE’s places', () => {
    const page = html(MakePage);
    expect(page).toContain('<header class="c64-bar">');
    expect(page).not.toContain('class="site-header"');
    expect([...page.matchAll(/<a class="suite-item" role="menuitem" href="([^"]+)"/gu)].map((m) => m[1])).toEqual([
      '/c64',
      'https://datigator.tail705b8f.ts.net/code/',
      'https://datigator.tail705b8f.ts.net/chess/',
    ]);
    expect(page).toContain('<div class="suite-item here" role="menuitem"><b>casperaki music</b>');
    const places = [...(page.match(/<nav aria-label="Make" class="c64-links">(.*?)<\/nav>/u)?.[1] ?? '').matchAll(/href="([^"]+)"/gu)].map((m) => m[1]);
    expect(places).toEqual(['/make', '/studio', '/schools/piano', '/schools/drums', '/schools/production']);
    expect(existsSync(PUBLIC + '/64/fonts/JeffPixel.woff2')).toBe(true);
  });
});

describe('Showcase', () => {
  it('is called Showcase', () => {
    expect(html(TvPage)).toContain('>Showcase</h1>');
  });

  it('offers every video’s song to download, from files that exist', () => {
    const page = html(TvPage);
    for (const video of VIDEOS) {
      expect(page).toContain(`download="${video.artist} - ${video.song}.mp3"`);
      expect(page).toContain(`aria-label="${video.song} by ${video.artist}"`);
      expect(existsSync(PUBLIC + video.mp3), video.mp3).toBe(true);
      expect(existsSync(PUBLIC + video.image), video.image).toBe(true);
    }
  });
});
