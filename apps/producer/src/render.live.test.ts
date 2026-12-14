// Live: records the Studio playing (as the Task 2 probe does), voices a narration line through the brain's voice route
// (Deejay One's speaking voice, the speech service) and renders a short cut of a synthetic session log: one say line,
// one 10-second listen and one wait. Needs a running test brain (scripts/test-brain.sh start), PRODUCER_BRAIN_URL,
// PRODUCER_CHROME, PRODUCER_OUT_DIR and ffmpeg on the PATH. The MP4 stays in a live-render-* folder under PRODUCER_OUT_DIR.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { brainClient, cookieOf } from './brainClient.js';
import { loadConfig } from './config.js';
import { planEdit } from './edit.js';
import { startRecording } from './recorder.js';
import { renderEpisode, voiceNarration } from './render.js';
import type { LogEntry } from './sessionLog.js';
import { openStudio, type Studio } from './studio.js';

// "Hold Me Now", a demo account song in the copied songs database (its address id).
const SONG = 'd724578b40a02ef0';
const LISTEN_MS = 10_000;
const WAIT_MS = 8_000;

describe('the episode cut (live)', () => {
  let studio: Studio | undefined;
  afterAll(async () => {
    await studio?.close();
  });

  it('renders a narrated cut at 1920×1080 with audio, as long as the plan', async () => {
    const cfg = loadConfig();
    mkdirSync(cfg.outRoot, { recursive: true });
    const dir = mkdtempSync(join(cfg.outRoot, 'live-render-'));
    studio = await openStudio(cfg, { songId: SONG, headless: true });
    await studio.waitSettled(120_000);
    const page = studio.page;
    const pageNow = () => page.evaluate(() => performance.timeOrigin + performance.now());

    const recDir = join(dir, 'recording');
    const recording = await startRecording(studio, recDir);
    await page.waitForSelector('[data-producer="play"]:not([disabled])', { timeout: 120_000 });
    await page.click('[data-producer="play"]');
    await page.waitForFunction(() => window.__casperakiProducer!.snapshot().playing, { timeout: 30_000 });
    const listenStart = await pageNow();
    await new Promise((r) => setTimeout(r, LISTEN_MS + WAIT_MS + 500));
    const seg = await recording.stop();

    const cookie = await cookieOf(studio, cfg);
    const brain = brainClient(cfg, cookie);
    const voices = await voiceNarration(brain, cfg, cookie, [{ id: 'intro', text: "Let's hear how the chorus sits before we touch anything." }], join(dir, 'voices'));

    const log: LogEntry[] = [
      { t: 'song', songId: SONG },
      { t: 'segment', dir: recDir, startMs: seg.frames[0]!.atMs, endMs: seg.endMs },
      { t: 'say', atMs: listenStart - 100, id: 'intro', text: "Let's hear how the chorus sits before we touch anything." },
      { t: 'listen', startMs: listenStart, endMs: listenStart + LISTEN_MS, question: 'Does the chorus sit well?', answer: 'Yes.' },
      { t: 'wait', startMs: listenStart + LISTEN_MS, endMs: listenStart + LISTEN_MS + WAIT_MS, what: 'a render' },
    ];
    const plan = planEdit(log, voices, { minS: 0 });
    const out = join(dir, 'episode.mp4');
    renderEpisode(plan, new Map([[recDir, seg]]), out);
    expect(existsSync(join(dir, 'edit.json'))).toBe(true);

    const probe = JSON.parse(
      execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', out], { encoding: 'utf8' }),
    ) as { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration: string } };
    const v = probe.streams.find((s) => s.codec_type === 'video');
    const hasAudio = probe.streams.some((s) => s.codec_type === 'audio');
    const duration = Number(probe.format.duration);
    console.log(`episode ${out}: ${v?.width}×${v?.height}, audio ${hasAudio}, ${duration.toFixed(3)} s vs planned ${plan.totalS.toFixed(3)} s; narration ${voices.get('intro')!.seconds} s; clips ${JSON.stringify(plan.clips)}`);
    expect(v?.width).toBe(1920);
    expect(v?.height).toBe(1080);
    expect(hasAudio).toBe(true);
    expect(Math.abs(duration - plan.totalS)).toBeLessThanOrEqual(0.2);
  });
});
