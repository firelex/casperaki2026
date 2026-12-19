// The loudness check (docs/superpowers/specs/2026-12-06-loudness-check-design.md): section windows, the EBU R128
// measurement of a stretch, the comparison with the last check (identical audio = no audible difference), the route
// and the assistant's tool. Renders are faked with ffmpeg tones.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';

import { runTool, type ToolContext } from '../src/assistant/tools.js';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { checkText, LoudnessChecks, measureWindow, sectionWindows } from '../src/render/loudnessCheck.js';
import { againstVerse, bandShares } from '../src/render/loudnessCheck.js';
import type { RenderService } from '../src/render/renderService.js';
import { openSongsStore } from '../src/store.js';

const SONG = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'loudness' }) as Song;
const songSec = SONG.songStructure.reduce((n, s) => n + s.bars.length * 2, 0); // 2 s a bar at 120 bpm

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'loudness-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A 24-bit stereo WAV of a sine at `volume` for the whole song (the first section silent when `silentStart`). */
function tone(name: string, volume: number, silentStart = 0): string {
  const out = join(dir, name);
  const filter = silentStart ? `volume=${volume},adelay=${silentStart * 1000}|${silentStart * 1000}` : `volume=${volume}`;
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=f=440:d=${songSec}:r=44100`, '-ac', '2', '-af', filter, '-t', String(songSec), '-c:a', 'pcm_s24le', '-y', out]);
  return out;
}

/** Renders that copy a prepared file (the mix, and each group's), and a mastering that copies too. */
function fakeRenders(files: { mix: string; groups?: Record<string, string> }) {
  const calls: (string | undefined)[] = [];
  const renders: Pick<RenderService, 'renderMix' | 'master'> = {
    renderMix: async (d, _canonical, _mix, solo) => {
      calls.push(solo);
      mkdirSync(d, { recursive: true });
      const wav = join(d, 'out-unmastered.wav');
      copyFileSync(solo ? files.groups![solo]! : files.mix, wav);
      return wav;
    },
    master: async (unmastered, mastered) => copyFileSync(unmastered, mastered),
  };
  return { renders, calls };
}

const checksWith = (renders: Pick<RenderService, 'renderMix' | 'master'>) =>
  new LoudnessChecks({ renders, ffmpegBin: 'ffmpeg', workDir: join(dir, 'checks'), mixConfigFor: () => undefined, clock: () => new Date().toISOString() });

describe('the loudness check', () => {
  it('lays the sections end to end from the structure and tempo', () => {
    const w = sectionWindows(SONG);
    expect(w[0]!.startSec).toBe(0);
    for (let i = 1; i < w.length; i++) expect(w[i]!.startSec).toBeCloseTo(w[i - 1]!.endSec, 6);
    expect(w.at(-1)!.endSec).toBeCloseTo(songSec, 6);
  });

  it('measures a stretch, and calls a silent one silent', async () => {
    const wav = tone('t.wav', 0.5, 4);
    const quiet = await measureWindow('ffmpeg', wav, 0, 4);
    expect(quiet).toEqual({ lufs: null, peakDb: null });
    const loud = await measureWindow('ffmpeg', wav, 6, 10);
    // ffmpeg's sine is at 1/8 of full scale (-18 dBFS); volume 0.5 (-6) and the mono-to-stereo pan law (-3): -27 dBFS
    expect(loud.lufs).toBeGreaterThan(-32);
    expect(loud.lufs).toBeLessThan(-22);
    expect(loud.peakDb).toBeCloseTo(-27, 0);
  });

  it('compares with the last check: the same audio is no audible difference; louder audio is measured', async () => {
    const a = tone('a.wav', 0.25);
    const b = tone('b.wav', 0.5);
    const files = { mix: a, groups: { vocals: a } };
    const { renders, calls } = fakeRenders(files);
    const checks = checksWith(renders);
    const first = await checks.check('p', SONG, undefined, ['vocals']);
    expect(first.comparison).toBeUndefined();
    expect(calls).toEqual([undefined, 'vocals']);
    expect(first.check.sections).toHaveLength(SONG.songStructure.length);
    expect(checkText(first)).toContain('no earlier check');
    const same = await checks.check('p', SONG, undefined, ['vocals']);
    expect(same.comparison?.identical).toBe(true);
    expect(checkText(same)).toContain('no audible difference');
    files.mix = b;
    const louder = await checks.check('p', SONG, undefined, []);
    expect(louder.comparison?.identical).toBe(false);
    for (const s of louder.comparison!.sections) expect(s.mixDb).toBeCloseTo(6, 0);
    expect(checkText(louder, [SONG.songStructure[0]!.name])).toContain('mix +6.0');
    expect(await checks.check('other', SONG, undefined, [])).not.toHaveProperty('comparison');
  }, 60_000);

  it('refuses more than three groups or a group the mix does not have', async () => {
    const checks = checksWith(fakeRenders({ mix: tone('a.wav', 0.25) }).renders);
    await expect(checks.check('p', SONG, undefined, ['vocals', 'drums', 'bass', 'keys'])).rejects.toThrow('at most 3');
    await expect(checks.check('p', SONG, undefined, ['banjo' as 'vocals'])).rejects.toThrow('not group buses: banjo');
  });

  it('is the assistant tool, which names the sections it reports', async () => {
    const checks = checksWith(fakeRenders({ mix: tone('a.wav', 0.25) }).renders);
    const ctx: ToolContext = { song: SONG, title: 't', pro: false, loudness: { run: (s, g) => checks.check('p', s, undefined, g) } };
    const first = SONG.songStructure[0]!.name;
    const r = await runTool('check_loudness', { sections: [first] }, ctx);
    expect(r.summary).toContain(`${first}: mix`);
    expect(r.summary.split('\n').filter((l) => / mix -?\d/u.test(l))).toHaveLength(1);
    await expect(Promise.resolve().then(() => runTool('check_loudness', {}, { ...ctx, loudness: undefined }))).rejects.toThrow('not set up');
  });

  it('the route answers 404 for a song the user does not have', async () => {
    const store = openSongsStore({ path: ':memory:' });
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store, renders: fakeRenders({ mix: tone('a.wav', 0.25) }).renders as RenderService });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const res = await fetch(`${url}/api/songs/0123456789abcdef/loudness-check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ song: SONG }) });
    expect(res.status).toBe(404);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
  });
});

describe('bands: how bright and how full each section is (owner 2026-12-13)', () => {
  const sr = 44100;
  const tone = (hz: number, sec: number, amp = 0.5) => Float32Array.from({ length: sr * sec }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr));
  it('a 100 Hz tone is all bass, a 6 kHz tone all high; silence has no bands', () => {
    const low = bandShares(tone(100, 2), sr, 0, 2)!;
    expect(low.bass).toBeGreaterThan(-0.5);
    expect(low.high).toBeLessThan(-40);
    const high = bandShares(tone(6000, 2), sr, 0, 2)!;
    expect(high.high).toBeGreaterThan(-0.5);
    expect(high.bass).toBeLessThan(-40);
    expect(bandShares(new Float32Array(sr * 2), sr, 0, 2)).toBeNull();
  });
  it('level and brightness against the first verse', () => {
    const base = { startSec: 0, endSec: 1, mix: { lufs: -14, peakDb: -1 }, groups: {} };
    const rows = againstVerse([
      { ...base, section: 'intro1', unmasteredLufs: -20, bands: { sub: -20, bass: -3, lowMid: -6, mid: -10, high: -20, air: -30 } },
      { ...base, section: 'verse1', unmasteredLufs: -18, bands: { sub: -20, bass: -3, lowMid: -6, mid: -10, high: -20, air: -30 } },
      { ...base, section: 'chorus1', unmasteredLufs: -15.5, bands: { sub: -20, bass: -3, lowMid: -6, mid: -10, high: -17, air: -30 } },
      { ...base, section: 'break1', unmasteredLufs: null, bands: null },
    ]);
    expect(rows.map((r) => [r.section, r.levelDb])).toEqual([['intro1', -2], ['verse1', 0], ['chorus1', 2.5], ['break1', null]]);
    expect(rows[2]!.brightDb).toBeGreaterThan(2.5);
    expect(rows[3]!.brightDb).toBeNull();
  });
});

// Metre (task 14): each section's window ends after its bars of three beats.
describe('sectionWindows of a jig', () => {
  it('a section of n bars lasts n x 1.5 s at 120 bpm', () => {
    const jig = orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 120, seed: 'windows-jig', timeSignature: '6/8', allowAnyMetre: true }));
    let at = 0;
    for (const [i, w] of sectionWindows(jig).entries()) {
      expect(w.startSec).toBeCloseTo(at, 6);
      at += jig.songStructure[i]!.bars.length * 1.5;
      expect(w.endSec).toBeCloseTo(at, 6);
    }
  });
});
