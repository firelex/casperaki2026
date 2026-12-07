import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { VideoSection } from '../src/pages/tv/TvPage';
import { VIDEOS } from '../src/pages/tv/videos';
import { youtubeEmbed, youtubeId } from '../src/pages/tv/youtube';

describe('Showcase videos play in place', () => {
  it('reads the video id from youtu.be and youtube.com addresses', () => {
    expect(youtubeId('https://youtu.be/YUp3U9xRxFA')).toBe('YUp3U9xRxFA');
    expect(youtubeId('https://www.youtube.com/watch?v=WvODZVuSTkA&t=3')).toBe('WvODZVuSTkA');
    expect(() => youtubeId('https://example.com/video')).toThrow(/no YouTube video id/u);
  });
  it('embeds without cookies, starting at once', () => {
    expect(youtubeEmbed('https://youtu.be/YUp3U9xRxFA')).toBe('https://www.youtube-nocookie.com/embed/YUp3U9xRxFA?autoplay=1&rel=0&playsinline=1');
  });
  it('every Showcase video has a YouTube id', () => {
    for (const v of VIDEOS) expect(() => youtubeId(v.youtube)).not.toThrow();
  });
  it('shows the picture and a Play button until played, then the player in its place', () => {
    const props = { video: VIDEOS[0]!, onWatch: () => undefined };
    const before = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(VideoSection, { ...props, playing: false })));
    expect(before).toContain('tv-video-image');
    expect(before).toContain('Play the video');
    expect(before).not.toContain('<iframe');
    const after = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(VideoSection, { ...props, playing: true })));
    expect(after).toContain(`youtube-nocookie.com/embed/${youtubeId(VIDEOS[0]!.youtube)}`);
    expect(after).not.toContain('tv-video-image');
    expect(after).toContain('Open on YouTube');
  });
});
