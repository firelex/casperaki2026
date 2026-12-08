// 1 in 360 Talent's details page for visitors who are not signed in: what it is, how a casting works in four steps,
// and three example castings, on YouTube (owner 2026-12-08): the poster until Play, then the YouTube player.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { EXAMPLE_CASTINGS } from '../src/pages/talent-info/castings';
import { ExampleCastingVideo, TalentInfoPage } from '../src/pages/talent-info/TalentInfoPage';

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

  it('plays the three example castings from YouTube: Cassie, Marbox and Deejay One', () => {
    const html = page();
    expect(EXAMPLE_CASTINGS.map((c) => `${c.artist} - ${c.song} - ${c.youtube}`)).toEqual([
      'Cassie - Casper Pop - https://youtu.be/_imFYZlTffo',
      'Marbox - Hold Me Now - https://youtu.be/Rq6qiGWT_aw',
      'Deejay One - Nobody Knows - https://youtu.be/ly1FW2XDnak',
    ]);
    expect(html).not.toContain('<video');
    for (const c of EXAMPLE_CASTINGS) expect(html).toContain(`src="${c.poster}"`);
    expect(html.match(/Play the casting/gu)).toHaveLength(3);
  });

  it('puts the YouTube player in the poster\'s place once played', () => {
    const c = EXAMPLE_CASTINGS[1]!;
    const html = renderToStaticMarkup(createElement(ExampleCastingVideo, { casting: c, playing: true, onPlay: () => undefined }));
    expect(html).toContain('src="https://www.youtube-nocookie.com/embed/Rq6qiGWT_aw?autoplay=1&amp;rel=0&amp;playsinline=1"');
    expect(html).not.toContain(`src="${c.poster}"`);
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
