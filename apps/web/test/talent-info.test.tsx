// 1 in 360 Talent's details page for visitors who are not signed in: what it is, how a casting works in four steps,
// and three example castings as MP4s (the app's own export), served from the brain's Showcase folder.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { EXAMPLE_CASTINGS } from '../src/pages/talent-info/castings';
import { TalentInfoPage } from '../src/pages/talent-info/TalentInfoPage';

const page = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TalentInfoPage)));

describe('the 1 in 360 Talent page', () => {
  it('has a poster image in public/ for each example casting', () => {
    for (const c of EXAMPLE_CASTINGS) expect(existsSync(new URL(`../public${c.poster}`, import.meta.url).pathname), c.poster).toBe(true);
  });

  it('says what it is and how a casting works, in four steps', () => {
    const html = page();
    expect(html).toContain('1 in 360 Talent');
    for (const step of ['Design your singer', 'Pick your song', 'The casting', 'Export']) expect(html).toMatch(new RegExp(`<h3[^>]*>${step}`, 'u'));
    expect(html).not.toContain('Pop deserves better');
  });

  it('plays the three example castings: Cassie, Marbox and Deejay One', () => {
    const html = page();
    expect(EXAMPLE_CASTINGS.map((c) => `${c.artist} - ${c.song}`)).toEqual(['Cassie - Casper Pop', 'Marbox - Hold Me Now', 'Deejay One - Nobody Knows']);
    const videos = [...html.matchAll(/<video [^>]*src="([^"]+)"/gu)].map((m) => m[1]);
    expect(videos).toEqual(EXAMPLE_CASTINGS.map((c) => c.video));
    for (const c of EXAMPLE_CASTINGS) expect(c.video).toMatch(/^\/api\/showcase\/files\/[a-z0-9-]+-casting\.mp4$/u);
  });

  it('leads to the sign-in and to Showcase', () => {
    const html = page();
    expect(html).toContain('href="/sign-in?return_to=%2Ftalent"');
    expect(html).toContain('href="/showcase"');
  });
});

describe('signed out, /talent', () => {
  it('is routed to the Talent page, not the Studio landing', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const signedOut = src.slice(src.indexOf('if (!user) {'), src.indexOf('return (\n    <SessionProvider>'));
    const talent = signedOut.indexOf('<Route path="/talent/*" element={<TalentInfoPage />} />');
    expect(talent).toBeGreaterThan(0);
    expect(talent).toBeLessThan(signedOut.indexOf('<Route path="*" element={<LandingPage />} />'));
  });
});
