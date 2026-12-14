import { describe, expect, it } from 'vitest';

import { clipSeconds, type Clip } from './edit.js';
import { clipFrameCounts, FPS } from './render.js';

describe('clipFrameCounts', () => {
  it('carries the rounding from clip to clip, so the total stays within one frame of the plan', () => {
    // 150 clips of awkward lengths: each alone would round by up to half a frame.
    const clips: Clip[] = Array.from({ length: 150 }, (_, i) => ({ fromMs: 0, toMs: 1000 + i * 7 + 13.3, speed: 1, holdS: (i % 3) * 0.0171, music: 'full' }));
    const totalS = clips.reduce((s, c) => s + clipSeconds(c), 0);
    const counts = clipFrameCounts(clips);
    const frames = counts.reduce((a, b) => a + b, 0);
    expect(Math.abs(frames / FPS - totalS)).toBeLessThanOrEqual(0.5 / FPS);
    counts.forEach((n, i) => expect(Math.abs(n / FPS - clipSeconds(clips[i]!))).toBeLessThanOrEqual(1 / FPS));
  });
});
