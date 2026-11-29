// cleanTrack: an uploaded track's audio through the vocals service's clean stage (voice separation, room de-reverb,
// the vocal chain), levelled and stored as a new take; the result swaps the track's audio.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { addUserAudioTrack, orchestrate } from '@casperaki/arrangement';
import { userAudioTracks } from '@casperaki/song-schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { integratedLoudness } from '../src/audio/loudness.js';
import { SongChangedError } from '../src/sing/singTask.js';
import type { VocalsClient } from '../src/sing/vocalsClient.js';
import { cleanedInto, runCleanTrack, type CleanTrackContext } from '../src/sing/cleanTrackTask.js';

const FFMPEG = process.env.FFMPEG_BIN ?? 'ffmpeg';
const SHA = 'c'.repeat(64);
const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'clean-track' });
const song = addUserAudioTrack(base, { track: 'Vocal 2', group: 'vocals', startSec: 1, sha256: SHA, durationSeconds: 2, lufs: -16.8 });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'clean-track-'));
  mkdirSync(join(dir, 'takes'));
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:d=2', '-c:a', 'libvorbis', join(dir, 'takes', `${SHA}.ogg`)]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in vocals service: the clean stage answers with a quieter 2 s tone. */
function fakeService() {
  const submitted: Record<string, unknown>[] = [];
  const cleaned = join(dir, 'cleaned.wav');
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:d=2', '-af', 'volume=-20dB', '-ar', '48000', cleaned]);
  const client = {
    submit: async (p: Record<string, unknown>) => {
      submitted.push(p);
      return 'job-1';
    },
    result: async () => ({ state: 'done' as const, error: null, steps: [] }),
    file: async () => readFileSync(cleaned),
    cancel: async () => true,
  } as unknown as VocalsClient;
  return { client, submitted };
}

const ctxOf = (client: VocalsClient, options = { track: 'Vocal 2', separate: false, dereverb: true, chain: true }): CleanTrackContext => ({
  input: song,
  options,
  client,
  takesDir: join(dir, 'takes'),
  filesDir: join(dir, 'files'),
  ffmpegBin: FFMPEG,
  pollMs: 1,
  signal: new AbortController().signal,
  jobs: null,
  setJobs: () => undefined,
  setSteps: () => undefined,
  now: () => '2026-11-29T00:00:00.000Z',
});

describe('cleanTrack', () => {
  it('sends the take with the ticked steps and stores the cleaned audio as a levelled take', async () => {
    const svc = fakeService();
    const out = await runCleanTrack(ctxOf(svc.client));
    expect(svc.submitted).toHaveLength(1);
    expect(svc.submitted[0]).toMatchObject({ stage: 'clean', separate: false, dereverb: true, chain: true });
    expect(typeof svc.submitted[0]!.audio).toBe('string');
    expect(out.track).toBe('Vocal 2');
    expect(out.sha256).not.toBe(SHA);
    expect(out.lufs).toBe(-16.8);
    expect(out.durationSeconds).toBeCloseTo(2, 1);
    const stored = join(dir, 'takes', `${out.sha256}.ogg`);
    expect(existsSync(stored)).toBe(true);
    expect(await integratedLoudness(FFMPEG, stored)).toBeCloseTo(-16.8, 0);
  });

  it('refuses no step', async () => {
    await expect(runCleanTrack(ctxOf(fakeService().client, { track: 'Vocal 2', separate: false, dereverb: false, chain: false }))).rejects.toThrow(/at least one/u);
  });

  it('the result swaps the audio; a changed song when the track is gone', () => {
    const r = { track: 'Vocal 2', sha256: '7'.repeat(64), durationSeconds: 2, lufs: -16.8 };
    const [a] = userAudioTracks(cleanedInto(song, r));
    expect(a!.output.sha256).toBe(r.sha256);
    expect(a!.attachedTo).toMatchObject({ startSec: 1 });
    expect(() => cleanedInto(base, r)).toThrow(SongChangedError);
  });
});
