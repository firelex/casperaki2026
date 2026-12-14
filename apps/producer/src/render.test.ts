import { describe, expect, it } from 'vitest';

import { clipSeconds, type Clip } from './edit.js';
import { clipFrameCounts, FPS, renderEpisode } from './render.js';

describe('clipFrameCounts', () => {
  it('carries the rounding from clip to clip, so the total stays within one frame of the plan', () => {
    // 150 clips of awkward lengths: each alone would round by up to half a frame.
    const clips: Clip[] = Array.from({ length: 150 }, (_, i) => ({ fromMs: 0, toMs: 1000 + i * 7 + 13.3, speed: 1, holdS: (i % 3) * 0.0171, music: 'full', dir: '/rec' }));
    const totalS = clips.reduce((s, c) => s + clipSeconds(c), 0);
    const counts = clipFrameCounts(clips);
    const frames = counts.reduce((a, b) => a + b, 0);
    expect(Math.abs(frames / FPS - totalS)).toBeLessThanOrEqual(0.5 / FPS);
    counts.forEach((n, i) => expect(Math.abs(n / FPS - clipSeconds(clips[i]!))).toBeLessThanOrEqual(1 / FPS));
  });
});

describe('renderEpisode', () => {
  it('throws naming a clip whose recording it was not given, before any work', () => {
    const plan = { clips: [{ fromMs: 0, toMs: 1000, speed: 1, holdS: 0, music: 'full' as const, dir: '/ep/recording-2' }], totalS: 1, avatarBox: { x: 1500, y: 660, w: 380, h: 380 } as const };
    const rec = { frames: [{ file: '/f.jpg', atMs: 0 }], audio: [{ file: '/a.webm', atMs: 0 }], endMs: 1000 };
    expect(() => renderEpisode(plan, new Map([['/ep/recording-1', rec]]), '/nonexistent/out.mp4')).toThrow(/clip 0.*\/ep\/recording-2/);
  });
});
