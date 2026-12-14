// Live: drives a real Studio in headless Chromium against a running brain (scripts/test-brain.sh start), records ten
// seconds of it playing and renders the recording with ffmpeg. Needs PRODUCER_BRAIN_URL, PRODUCER_CHROME and
// PRODUCER_OUT_DIR, and ffmpeg on the PATH.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';
import { framesToConcatList, startRecording, type SegmentFiles } from './recorder.js';
import { openStudio, type Studio } from './studio.js';

// "Hold Me Now", a demo account song in the copied songs database (its address id).
const SONG = 'd724578b40a02ef0';
const RECORD_MS = 10_000;

/** Renders the segment to `out` (H.264 + AAC), the video's time 0 at the first frame, the audio placed by its start. */
function renderProbe(seg: SegmentFiles, segmentDir: string, out: string): void {
  const list = join(segmentDir, 'frames.ffconcat');
  writeFileSync(list, framesToConcatList(seg.frames, seg.endMs));
  // The chunks are one WebM stream cut in pieces (only the first has the header): joined in order, they are the file.
  const webm = join(segmentDir, 'audio.webm');
  writeFileSync(webm, Buffer.concat(seg.audio.map((a) => readFileSync(a.file))));
  const startMs = seg.frames[0]!.atMs;
  const offsetSec = (seg.audio[0]!.atMs - startMs) / 1000;
  // Audio that started before the first frame is cut by its lead; audio that started after it is delayed.
  const audioIn = offsetSec >= 0 ? ['-itsoffset', offsetSec.toFixed(3), '-i', webm] : ['-ss', (-offsetSec).toFixed(3), '-i', webm];
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', list,
    ...audioIn,
    '-map', '0:v', '-map', '1:a',
    '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-t', ((seg.endMs - startMs) / 1000).toFixed(3),
    out,
  ]);
}

describe('the Studio session and recorder (live)', () => {
  let studio: Studio | undefined;
  afterAll(async () => {
    await studio?.close();
  });

  it('records ten seconds of the Studio playing', async () => {
    const cfg = loadConfig();
    mkdirSync(cfg.outRoot, { recursive: true });
    const dir = mkdtempSync(join(cfg.outRoot, 'live-test-'));
    studio = await openStudio(cfg, { songId: SONG, headless: true });
    await studio.waitSettled(120_000);
    expect((await studio.snapshot()).title).toBe('Hold Me Now');

    const recording = await startRecording(studio, join(dir, 'segment'));
    await studio.page.waitForSelector('[data-producer="play"]:not([disabled])', { timeout: 120_000 });
    await studio.page.click('[data-producer="play"]');
    await studio.page.waitForFunction(() => window.__casperakiProducer!.snapshot().playing, { timeout: 30_000 });
    await new Promise((r) => setTimeout(r, RECORD_MS));
    const seg = await recording.stop();

    const probe = join(dir, 'probe.mp4');
    renderProbe(seg, join(dir, 'segment'), probe);
    const duration = Number(
      execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', probe], { encoding: 'utf8' }).trim(),
    );
    // volumedetect reports on stderr.
    const vd = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', probe, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
    if (vd.status !== 0) throw new Error(`ffmpeg volumedetect failed (${String(vd.status)}):\n${vd.stderr}`);
    const stderr = vd.stderr;
    const mean = /mean_volume: (-?[\d.]+) dB/.exec(stderr);
    if (!mean) throw new Error(`volumedetect printed no mean volume:\n${stderr}`);
    const meanDb = Number(mean[1]);
    console.log(`probe ${probe}: ${duration.toFixed(2)} s, ${seg.frames.length} frames, ${seg.audio.length} audio chunks, mean volume ${meanDb} dB`);

    expect(duration).toBeGreaterThanOrEqual(9.5);
    expect(seg.frames.length).toBeGreaterThanOrEqual(100);
    expect(meanDb).toBeGreaterThan(-50);
  });
});
