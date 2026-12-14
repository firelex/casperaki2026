import { describe, expect, it } from 'vitest';

import { clipSeconds, type Clip } from './edit.js';
import { clipFrameCounts, clipVideoFilter, FPS, LABEL_FONT, renderEpisode } from './render.js';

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

describe('the speed label', () => {
  const base: Clip = { fromMs: 0, toMs: 60_000, speed: 4, holdS: 3, music: 'off', dir: '/rec', label: '4×' };

  it('a sped-up clip shows its speed in the top left corner while it moves, not over the held frame', () => {
    const vf = clipVideoFilter(base);
    expect(vf).toMatch(/setpts=\(PTS-STARTPTS\)\/4/);
    expect(vf).toContain(`drawtext=fontfile=${LABEL_FONT}:text='4×'`);
    expect(vf).toMatch(/enable='lt\(t\\,15\.000\)'/);
    // drawn after the hold is added (the hold clones the last frame: drawn before, the held frame would keep the label)
    expect(vf.indexOf('drawtext')).toBeGreaterThan(vf.indexOf('tpad'));
  });

  it('a clip at real speed has no label', () => {
    expect(clipVideoFilter({ ...base, speed: 1, label: undefined, music: 'full' } as Clip)).not.toContain('drawtext');
  });

  it('refuses a sped-up clip with page sound (never sped-up music) or without its label, before any work', () => {
    const plan = (clip: Clip) => ({ clips: [clip], totalS: 18, avatarBox: { x: 1500, y: 660, w: 380, h: 380 } as const });
    const rec = new Map([['/rec', { frames: [{ file: '/f.jpg', atMs: 0 }], audio: [{ file: '/a.webm', atMs: 0 }], endMs: 60_000 }]]);
    expect(() => renderEpisode(plan({ ...base, music: 'full' }), rec, '/nonexistent/out.mp4')).toThrow(/clip 0.*4×.*page sound/);
    const { label: _, ...unlabelled } = base;
    expect(() => renderEpisode(plan(unlabelled), rec, '/nonexistent/out.mp4')).toThrow(/clip 0.*label/);
  });
});
