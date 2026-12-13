// POST /api/uploads/track: a track's audio uploaded, levelled and stored as <sha256>.ogg in the takes directory.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { integratedLoudness } from '../src/audio/loudness.js';
import { orchestrate } from '@casperaki/arrangement';

import { createUploadsRouter } from '../src/routes/uploads.js';

const FFMPEG = process.env.FFMPEG_BIN ?? 'ffmpeg';

interface Harness { url: string; dir: string; stop: () => Promise<void> }

async function boot(o: { takesDir?: string | undefined; maxBytes?: number } = {}): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'uploads-spec-'));
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use(createUploadsRouter({ takesDir: 'takesDir' in o ? o.takesDir : join(dir, 'takes'), ffmpegBin: FFMPEG, ...(o.maxBytes ? { maxBytes: o.maxBytes } : {}) }));
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    dir,
    stop: () => new Promise<void>((resolve) => server.close(() => { rmSync(dir, { recursive: true, force: true }); resolve(); })),
  };
}

/** A generated audio file (ffmpeg lavfi source) as bytes. */
function audio(dir: string, source: string, seconds: number, name = 'in.wav'): Buffer {
  const p = join(dir, name);
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `${source}${source.includes('=') ? ':' : '='}d=${seconds}`, '-t', String(seconds), p]);
  return readFileSync(p);
}

const upload = (h: Harness, body: Buffer, group = 'electricGuitars') =>
  fetch(`${h.url}/api/uploads/track?group=${group}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body });

describe('POST /api/uploads/track', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('stores a levelled ogg and answers its sha', async () => {
    const res = await upload(h, audio(h.dir, 'sine=frequency=330', 3));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sha256: string; durationSeconds: number; lufs: number };
    expect(body.durationSeconds).toBeCloseTo(3, 1);
    expect(body.lufs).toBe(-24);
    const stored = join(h.dir, 'takes', `${body.sha256}.ogg`);
    expect(createHash('sha256').update(readFileSync(stored)).digest('hex')).toBe(body.sha256);
    expect(readFileSync(stored).subarray(0, 4).toString('ascii')).toBe('OggS');
    expect(await integratedLoudness(FFMPEG, stored)).toBeCloseTo(-24, 0);
  });

  it('vocals are levelled to -16.8', async () => {
    const res = await upload(h, audio(h.dir, 'sine=frequency=440', 3), 'vocals');
    const body = (await res.json()) as { sha256: string; lufs: number };
    expect(body.lufs).toBe(-16.8);
    expect(await integratedLoudness(FFMPEG, join(h.dir, 'takes', `${body.sha256}.ogg`))).toBeCloseTo(-16.8, 0);
  });

  it('refuses an unknown group', async () => {
    const res = await upload(h, audio(h.dir, 'sine', 1), 'strings');
    expect(res.status).toBe(400);
  });

  it('refuses audio over 10 minutes', async () => {
    const res = await upload(h, audio(h.dir, 'anoisesrc=amplitude=0.1', 601, 'long.ogg'));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/10 minutes/u);
  });

  it('refuses a file ffmpeg cannot read', async () => {
    const res = await upload(h, Buffer.from('this is not audio at all'));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/could not read/u);
  });

  it('refuses a file over the size limit', async () => {
    const small = await boot({ maxBytes: 1000 });
    try {
      expect((await upload(small, Buffer.alloc(5000, 1))).status).toBe(413);
    } finally {
      await small.stop();
    }
  });

  it('answers 503 when the brain has no takes directory', async () => {
    const none = await boot({ takesDir: undefined });
    try {
      const res = await upload(none, audio(none.dir, 'sine', 1));
      expect(res.status).toBe(503);
      expect(((await res.json()) as { message: string }).message).toMatch(/BRAIN_VOCAL_TAKES_DIR/u);
    } finally {
      await none.stop();
    }
  });
});

// Owner 2026-12-13: Turn into vocal chops.
describe('POST /api/uploads/section-chops', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });
  const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'chops-route' });
  const chop = (section: string) =>
    fetch(`${h.url}/api/uploads/section-chops`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ song, section, options: { pick: [0], variation: 0, stutter: true, blips: 'some', lowpassHz: null, delay: null, gapsOnly: false } }) });

  it('refuses an unknown section, and a section that is not sung, saying why', async () => {
    const unknown = await chop('nowhere');
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: string }).error).toBe('unknown_section');
    const unsung = await chop(song.songStructure[1]!.name);
    expect(unsung.status).toBe(400);
    expect(((await unsung.json()) as { message: string }).message).toMatch(/is not sung.*sing it first/u);
  });
});

