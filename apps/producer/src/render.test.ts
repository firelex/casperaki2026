import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { BrainClient } from './brainClient.js';
import type { ProducerConfig } from './config.js';

import { clipSeconds, type Clip } from './edit.js';
import { audioStreams, clipFrameCounts, clipFrames, clipVideoFilter, faceOverlayFilter, FPS, LABEL_FONT, renderEpisode, validatePlan, VOICE_BATCH, voiceNarration } from './render.js';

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
    const rec = { frames: [{ file: '/f.jpg', atMs: 0 }], audio: [{ file: '/a.webm', atMs: 0, stream: 1 }], endMs: 1000 };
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
    const rec = new Map([['/rec', { frames: [{ file: '/f.jpg', atMs: 0 }], audio: [{ file: '/a.webm', atMs: 0, stream: 1 }], endMs: 60_000 }]]);
    expect(() => renderEpisode(plan({ ...base, music: 'full' }), rec, '/nonexistent/out.mp4')).toThrow(/clip 0.*4×.*page sound/);
    const { label: _, ...unlabelled } = base;
    expect(() => renderEpisode(plan(unlabelled), rec, '/nonexistent/out.mp4')).toThrow(/clip 0.*label/);
  });
});

describe('a joined clip', () => {
  const clip: Clip = { dir: '/rec', fromMs: 1000, toMs: 3000, joined: [{ fromMs: 10_000, toMs: 10_500 }, { fromMs: 20_000, toMs: 22_000 }], speed: 4, holdS: 0, music: 'off', label: '4×' };
  const seg = {
    frames: [500, 2000, 9000, 10_200, 21_000].map((atMs) => ({ file: `/f${atMs}.jpg`, atMs })),
    audio: [{ file: '/a.webm', atMs: 0, stream: 1 }],
    endMs: 30_000,
  };

  it('shows its stretches one after the other, with the time between them left out', () => {
    expect(clipFrames(seg, clip, 0)).toEqual({
      frames: [
        { file: '/f500.jpg', atMs: 1000 },
        { file: '/f2000.jpg', atMs: 2000 },
        { file: '/f9000.jpg', atMs: 3000 },
        { file: '/f10200.jpg', atMs: 3200 },
        { file: '/f10200.jpg', atMs: 3500 },
        { file: '/f21000.jpg', atMs: 4500 },
      ],
      endMs: 5500,
    });
    // lasts its stretches' time at its speed
    expect(clipFrameCounts([clip])).toEqual([Math.round((4.5 / 4) * FPS)]);
  });

  it('a sped-up run of a long step and tiny ones renders whole frames', () => {
    const tiny: Clip = { dir: '/rec', fromMs: 0, toMs: 900_000, joined: [{ fromMs: 905_000, toMs: 906_000 }, { fromMs: 910_000, toMs: 910_200 }], speed: 61, holdS: 3, music: 'off', label: '61×' };
    expect(clipFrameCounts([tiny])[0]).toBeGreaterThan(400);
    expect(clipVideoFilter(tiny)).toContain(`lt(t\\,${(901.2 / 61).toFixed(3)})`);
  });
});

describe('audioStreams', () => {
  it('splits a recording\'s chunks into its WebM streams (one per tap), each starting at its first chunk', () => {
    const a = (atMs: number, stream: number) => ({ file: `/a${atMs}.webm`, atMs, stream });
    expect(audioStreams([a(1000, 1), a(2000, 1), a(9000, 2), a(10_000, 2)])).toEqual([
      { startMs: 1000, files: ['/a1000.webm', '/a2000.webm'] },
      { startMs: 9000, files: ['/a9000.webm', '/a10000.webm'] },
    ]);
  });

  it('throws when a stream comes back after another began, or there is no audio', () => {
    const a = (atMs: number, stream: number) => ({ file: `/a${atMs}.webm`, atMs, stream });
    expect(() => audioStreams([a(1000, 1), a(2000, 2), a(3000, 1)])).toThrow(/stream 1.*after stream 2/);
    expect(() => audioStreams([])).toThrow(/no audio/);
  });
});

describe('the face', () => {
  const box = { x: 1500, y: 660, w: 380, h: 380 } as const;

  it('overlays the face in the avatar box: 30 fps, scaled 376, 2 px frame, last frame held', () => {
    const f = faceOverlayFilter(box, 900);
    expect(f).toContain('fps=30,scale=376:376');
    expect(f).toContain('tpad=stop_mode=clone');
    expect(f).toContain('pad=380:380:2:2:color=0x3a3d48');
    expect(f).toContain('overlay=1500:660');
  });

  const synthetic = (file: string, spec: string) => {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', spec, file], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  };
  const plan = (totalS: number) => ({ clips: [{ fromMs: 0, toMs: 1000, speed: 1, holdS: 0, music: 'full' as const, dir: '/rec' }], totalS, avatarBox: box });
  const rec = new Map([['/rec', { frames: [{ file: '/f.jpg', atMs: 0 }], audio: [{ file: '/a.webm', atMs: 0, stream: 1 }], endMs: 1000 }]]);

  it('throws for a face shorter than the episode by more than 1 s, or longer by more than 2 s, before any work', () => {
    const dir = mkdtempSync(join(tmpdir(), 'face-render-'));
    try {
      const face = join(dir, 'face.mp4');
      synthetic(face, 'color=c=red:s=64x64:r=25:d=4');
      expect(() => renderEpisode(plan(6), rec, join(dir, 'out.mp4'), face)).toThrow(/face video.*shorter than the episode/);
      expect(() => renderEpisode(plan(1), rec, join(dir, 'out.mp4'), face)).toThrow(/face video.*longer than the episode/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the overlay filter runs in ffmpeg: a short face is held to the end of a 2 s episode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'face-render-'));
    try {
      synthetic(join(dir, 'base.mp4'), 'color=c=blue:s=1920x1080:r=30:d=2');
      synthetic(join(dir, 'face.mp4'), 'color=c=red:s=128x128:r=25:d=1');
      const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, 'base.mp4'), '-i', join(dir, 'face.mp4'), '-filter_complex', faceOverlayFilter(box, 2), '-map', '[v]', join(dir, 'out.mp4')], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('validatePlan', () => {
  it('throws for a stretch past the recording end, before any work', () => {
    const plan = { clips: [{ fromMs: 0, toMs: 5000, speed: 1, holdS: 0, music: 'full' as const, dir: '/rec' }], totalS: 5, avatarBox: { x: 1500, y: 660, w: 380, h: 380 } as const };
    const rec = new Map([['/rec', { frames: [{ file: '/f.jpg', atMs: 0 }], audio: [{ file: '/a.webm', atMs: 0, stream: 1 }], endMs: 1000 }]]);
    expect(() => validatePlan(plan, rec)).toThrow(/clip 0.*after the recording's end/);
  });
});

describe('voiceNarration', () => {
  it('asks the brain for at most VOICE_BATCH lines at a time, and keeps every line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'voices-'));
    const asked: number[] = [];
    const brain = {
      voice: async (lines: readonly { id: string }[]) => {
        asked.push(lines.length);
        return { lines: lines.map((l) => ({ id: l.id, file: `${l.id}.wav`, seconds: 1, url: `/v/${l.id}.wav` })) };
      },
    } as unknown as BrainClient;
    vi.stubGlobal('fetch', async () => new Response('RIFF', { status: 200 }));
    try {
      const lines = Array.from({ length: 45 }, (_, i) => ({ id: `line-${i + 1}`, text: 'x' }));
      const voices = await voiceNarration(brain, { brainUrl: 'http://brain' } as unknown as ProducerConfig, 'c', lines, dir);
      expect(asked).toEqual([VOICE_BATCH, VOICE_BATCH, 45 - 2 * VOICE_BATCH]);
      expect([...voices.keys()]).toEqual(lines.map((l) => l.id));
    } finally {
      vi.unstubAllGlobals();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
