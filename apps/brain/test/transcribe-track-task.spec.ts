// transcribeTrack: an uploaded vocal's notes from the hum service (pitch only, key-snapped, seconds from the clip's start).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { addUserAudioTrack, orchestrate } from '@casperaki/arrangement';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SongChangedError } from '../src/sing/singTask.js';
import { runTranscribeTrack, transcribedInto, type TranscribeTrackContext } from '../src/sing/transcribeTrackTask.js';

const FFMPEG = process.env.FFMPEG_BIN ?? 'ffmpeg';
const SHA = 'f'.repeat(64);

interface FakeHum { url: string; forms: Record<string, string>[]; stop: () => Promise<void> }

async function startFakeHum(notes: { onsetSec: number; offsetSec: number; midi: number }[]): Promise<FakeHum> {
  const forms: Record<string, string>[] = [];
  const server: Server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData();
      const fields: Record<string, string> = {};
      for (const [k, v] of form.entries()) if (typeof v === 'string') fields[k] = v;
      forms.push(fields);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ bpm: 120, beats: [], downbeats: [], key: { tonic: 0, scale: 'major' }, notes, tookMs: 3 }));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, forms, stop: () => new Promise<void>((r) => server.close(() => r())) };
}

const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'transcribe-track' });
const upload = (group: 'vocals' | 'bass') => addUserAudioTrack(base, { track: group === 'vocals' ? 'Vocal 2' : 'Bass take', group, startSec: 1, sha256: SHA, durationSeconds: 2, lufs: -16.8 });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'transcribe-track-'));
  mkdirSync(join(dir, 'takes'));
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:d=2', '-c:a', 'libvorbis', join(dir, 'takes', `${SHA}.ogg`)]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ctxOf = (song: ReturnType<typeof upload>, track: string, humUrl: string): TranscribeTrackContext => ({
  input: song,
  options: { track },
  takesDir: join(dir, 'takes'),
  filesDir: join(dir, 'files'),
  humServiceUrl: humUrl,
  ffmpegBin: FFMPEG,
  signal: new AbortController().signal,
  setSteps: () => undefined,
  now: () => '2026-11-29T00:00:00.000Z',
});

describe('transcribeTrack', () => {
  it('sends the take to the hum service and returns key-snapped notes', async () => {
    const hum = await startFakeHum([
      { onsetSec: 0.1, offsetSec: 0.6, midi: 64 },
      { onsetSec: 0.7, offsetSec: 0.72, midi: 65 }, // shorter than 0.05 s: dropped
      { onsetSec: 0.8, offsetSec: 1.5, midi: 63.2 }, // D#4 rounds to 63, snaps into C major (62)
    ]);
    try {
      const out = await runTranscribeTrack(ctxOf(upload('vocals'), 'Vocal 2', hum.url));
      expect(out).toEqual({ track: 'Vocal 2', notes: [{ onsetSec: 0.1, offsetSec: 0.6, midi: 64 }, { onsetSec: 0.8, offsetSec: 1.5, midi: 62 }] });
      expect(hum.forms).toEqual([{ mode: 'click', bpm: '120', firstBeatSec: '0', beats_per_bar: '4', time_signature: '4/4' }]);
    } finally {
      await hum.stop();
    }
  });

  it("sends a 3/4 song's metre to the hum service", async () => {
    const hum = await startFakeHum([{ onsetSec: 0.1, offsetSec: 0.6, midi: 64 }]);
    try {
      await runTranscribeTrack(ctxOf({ ...upload('vocals'), timeSignature: '3/4' }, 'Vocal 2', hum.url));
      expect(hum.forms[0]).toMatchObject({ beats_per_bar: '3', time_signature: '3/4' });
    } finally {
      await hum.stop();
    }
  });

  it('throws when no notes are heard', async () => {
    const hum = await startFakeHum([]);
    try {
      await expect(runTranscribeTrack(ctxOf(upload('vocals'), 'Vocal 2', hum.url))).rejects.toThrow('No notes were heard in Vocal 2.');
    } finally {
      await hum.stop();
    }
  });

  it('refuses a track not in the vocals group', async () => {
    const hum = await startFakeHum([]);
    try {
      await expect(runTranscribeTrack(ctxOf(upload('bass'), 'Bass take', hum.url))).rejects.toThrow(/Vocals group/u);
    } finally {
      await hum.stop();
    }
  });
});

describe('transcribeTrack results going into the song', () => {
  const notes = [{ onsetSec: 0.1, offsetSec: 0.6, midi: 64 }];

  it('puts the notes on the uploaded vocal', () => {
    const song = transcribedInto(upload('vocals'), { track: 'Vocal 2', notes });
    expect(song.aiArtifacts.find((a) => a.kind === 'user-audio')!.transcription).toEqual(notes);
  });

  it('is a changed song (not a crash) when the track is gone or no longer a vocal', () => {
    expect(() => transcribedInto(base, { track: 'Vocal 2', notes })).toThrow(SongChangedError);
    expect(() => transcribedInto(upload('bass'), { track: 'Bass take', notes })).toThrow(SongChangedError);
  });
});
