// Songs from Casperaki 64's console (POST /api/music-code/console/play, docs/music-code-studio.md section 8): the key,
// the program run as Make song runs it, the song maker's refusals, the length limit, and a render that is stopped.
// The render itself is a stand-in here (the real one needs the sample library); runBounded and renderConsoleSong are
// tested with small shell scripts standing in for the renderer and ffmpeg.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { parseSong } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { RenderService, RenderStopped, runBounded } from '../src/render/renderService.js';
import { CONSOLE_KEY_HEADER, CONSOLE_LOGIN_HEADER, type ConsoleSongRenderer } from '../src/routes/musicCodeConsole.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

const KEY = 'k'.repeat(40);

interface Harness { url: string; store: SongsStore; stop: () => Promise<void> }

async function boot(env: Record<string, string>, consoleSongs?: ConsoleSongRenderer): Promise<Harness> {
  const store = openSongsStore({ path: ':memory:' });
  const dataDir = mkdtempSync(join(tmpdir(), 'console-songs-'));
  const app = createApp(loadConfig({ BRAIN_RENDERS_DIR: join(dataDir, 'renders'), ...env } as NodeJS.ProcessEnv), { store, ...(consoleSongs ? { consoleSongs } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, store, stop: () => new Promise<void>((r) => server.close(() => { store.close(); r(); })) };
}

const BEAT = 'music.use("studio")\ntempo(120)\nloop("drums", "kick . snare .", { sound = "studio.kit.Dance" })\nloop("bass", "c2 . e2 g2", { sound = "bass" })\n';

async function play(h: Harness, body: Record<string, unknown>, headers: Record<string, string> = { [CONSOLE_KEY_HEADER]: KEY, [CONSOLE_LOGIN_HEADER]: 'casper' }) {
  const res = await fetch(`${h.url}/api/music-code/console/play`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code: BEAT, seed: 7, style: 'edm', key: 'C', bars: 4, ...body }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A stand-in renderer: writes a small "MP3" and remembers the songs it was given. */
function fakeRenderer(): ConsoleSongRenderer & { songs: string[]; limits: number[] } {
  const songs: string[] = [];
  const limits: number[] = [];
  return {
    songs,
    limits,
    async renderConsoleSong(dir, canonical, deadlineMs) {
      songs.push(canonical);
      limits.push(deadlineMs);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'out.mp3'), Buffer.from('ID3 not really an mp3'));
      return join(dir, 'out.mp3');
    },
  };
}

describe('POST /api/music-code/console/play', () => {
  const renderer = fakeRenderer();
  let h: Harness;
  beforeAll(async () => {
    h = await boot({ BRAIN_CONSOLE_KEY: KEY, BRAIN_CONSOLE_RENDER_TIMEOUT_SEC: '45' }, renderer);
  });
  afterAll(async () => {
    await h.stop();
  });

  it('makes the program into a song as Make song does, renders it and sends the audio; nothing is saved', async () => {
    const r = await play(h, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Buffer.from(r.body.audio as string, 'base64').toString()).toBe('ID3 not really an mp3');
    expect(r.body).toMatchObject({ seconds: 8, bpm: 120, bars: 4 });
    expect((r.body.report as { kept: string[] }).kept.length).toBeGreaterThan(0);
    expect(renderer.limits.at(-1)).toBe(45_000);
    const song = parseSong(JSON.parse(renderer.songs.at(-1)!));
    expect(song.bpm).toBe(120);
    expect(song.instrumentDefinitions.map((d) => d.name).sort()).toEqual(['Bass', 'Drums']);
    // D8: the song is no one's project.
    expect(h.store.listProjects('local-dev')).toHaveLength(0);
  });

  it('refuses a request without the key, with a wrong key, or without a login', async () => {
    expect((await play(h, {}, {})).status).toBe(401);
    expect((await play(h, {}, { [CONSOLE_KEY_HEADER]: 'x'.repeat(40), [CONSOLE_LOGIN_HEADER]: 'casper' })).status).toBe(401);
    const noLogin = await play(h, {}, { [CONSOLE_KEY_HEADER]: KEY });
    expect(noLogin.status).toBe(400);
    expect(noLogin.body.error).toBe('no_login');
  });

  it('gives the program\'s mistake with its line, as the studio\'s music library words it', async () => {
    const r = await play(h, { code: 'music.use("studio")\nloop("bass", "c2 e2", { sound = "bass", detune = 1 })\n' });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: 'program_error', line: 2 });
    expect(r.body.message).toMatch(/detune is one of the chip's filters: it cannot be used with music.use\("studio"\)/);
  });

  it('passes on the song maker\'s refusal', async () => {
    const r = await play(h, { code: 'music.use("studio")\nbeats_per_bar(5)\nloop("d", "kick . . . .", { sound = "studio.kit.Dance" })\n' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('cannot_make_song');
    expect(r.body.message).toMatch(/4 or 3 beats a bar/);
  });

  it('refuses a song longer than three minutes before rendering anything', async () => {
    const before = renderer.songs.length;
    const r = await play(h, { bars: 100 });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('too_long');
    expect(r.body.message).toMatch(/3:20 long \(100 bars\).*up to 3:00/);
    expect(renderer.songs.length).toBe(before);
  });

  it('answers 504 with the reason when the render was stopped for taking too long', async () => {
    const slow = await boot({ BRAIN_CONSOLE_KEY: KEY }, {
      renderConsoleSong: () => Promise.reject(new RenderStopped('timeout', 'the song took longer than 120 s to make, so it was stopped')),
    });
    try {
      const r = await play(slow, {});
      expect(r.status).toBe(504);
      expect(r.body).toEqual({ error: 'render_timeout', message: 'the song took longer than 120 s to make, so it was stopped' });
    } finally {
      await slow.stop();
    }
  });

  it('stops the render when the console stops waiting', async () => {
    let seen!: (signal: AbortSignal) => void;
    const got = new Promise<AbortSignal>((r) => (seen = r));
    const waiting = await boot({ BRAIN_CONSOLE_KEY: KEY }, {
      renderConsoleSong: (_dir, _song, _limit, signal) => {
        seen(signal);
        return new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new RenderStopped('cancelled', 'the console stopped waiting for the song'))));
      },
    });
    try {
      const page = new AbortController();
      const p = fetch(`${waiting.url}/api/music-code/console/play`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [CONSOLE_KEY_HEADER]: KEY, [CONSOLE_LOGIN_HEADER]: 'casper' },
        body: JSON.stringify({ code: BEAT, seed: 7, style: 'edm', key: 'C', bars: 4 }),
        signal: page.signal,
      }).catch((e: Error) => e.name);
      const signal = await got;
      expect(signal.aborted).toBe(false);
      page.abort();
      expect(await p).toBe('AbortError');
      expect(await until(() => signal.aborted, 2000)).toBe(true);
    } finally {
      await waiting.stop();
    }
  });
});

describe('console songs not set up', () => {
  it('answers 503 naming the setting when BRAIN_CONSOLE_KEY is not set', async () => {
    const h = await boot({}, fakeRenderer());
    try {
      const r = await play(h, {});
      expect(r.status).toBe(503);
      expect(r.body.message).toMatch(/BRAIN_CONSOLE_KEY/);
    } finally {
      await h.stop();
    }
  });

  it('answers 503 naming the setting when the brain cannot render', async () => {
    const h = await boot({ BRAIN_CONSOLE_KEY: KEY });
    try {
      const r = await play(h, {});
      expect(r.status).toBe(503);
      expect(r.body.message).toMatch(/CASPERAKI_SAMPLE_LIBRARY_ROOT/);
    } finally {
      await h.stop();
    }
  });

  it('refuses a key shorter than 32 characters at start', () => {
    expect(() => loadConfig({ BRAIN_CONSOLE_KEY: 'short' } as NodeJS.ProcessEnv)).toThrow(/at least 32 characters/);
  });
});

/** Whether a process with this id still runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(test: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return test();
}

/** Processes a test started (stand-ins for the renderer and ffmpeg, and their children): whatever happens to the test,
 *  none is left running after it. */
const started: string[] = [];
afterEach(() => {
  for (const file of started.splice(0)) {
    if (!existsSync(file)) continue;
    for (const pid of readFileSync(file, 'utf8').split(/\s+/u).filter(Boolean).map(Number)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
      }
    }
  }
});

describe('runBounded', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'run-bounded-'));

  it('kills the process and the processes it started when its time is up', async () => {
    const pids = join(dir, 'pids');
    started.push(pids);
    // A "renderer" that starts a child of its own (as a wrapper starting ffmpeg would) and waits for it.
    const script = `sleep 30 & echo $$ $! > ${pids}; wait`;
    const t0 = Date.now();
    const err = await runBounded('/bin/sh', ['-c', script], process.env, join(dir, 'a.log'), 300, new AbortController().signal).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RenderStopped);
    expect((err as RenderStopped).why).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(5000);
    const [shell, sleeper] = readFileSync(pids, 'utf8').trim().split(' ').map(Number);
    expect(await until(() => !alive(shell!) && !alive(sleeper!), 2000)).toBe(true);
    expect(readFileSync(join(dir, 'a.log'), 'utf8')).toMatch(/--- stopped: sh took longer than 0.3 s/);
  });

  it('kills it when the one waiting goes away, and rejects with that reason', async () => {
    const stop = new AbortController();
    const pid = join(dir, 'b-pid');
    started.push(pid);
    const p = runBounded('/bin/sh', ['-c', `echo $$ > ${pid}; exec sleep 30`], process.env, join(dir, 'b.log'), 60_000, stop.signal);
    setTimeout(() => stop.abort(new RenderStopped('cancelled', 'gone')), 100);
    await expect(p).rejects.toMatchObject({ why: 'cancelled' });
  });

  it('rejects with the output\'s last lines when the process fails, and resolves when it succeeds', async () => {
    await expect(runBounded('/bin/sh', ['-c', 'echo broken >&2; exit 3'], process.env, join(dir, 'c.log'), 5000, new AbortController().signal)).rejects.toThrow(/sh failed: exit code 3\nbroken/);
    await expect(runBounded('/bin/sh', ['-c', 'exit 0'], process.env, join(dir, 'd.log'), 5000, new AbortController().signal)).resolves.toBeUndefined();
  });
});

describe('RenderService.renderConsoleSong', { timeout: 30_000 }, () => {
  /** A render service whose steps are shell scripts: `slow` names the step that hangs (and starts a child that would
   *  outlive it if only the step itself were killed). */
  function service(slow: 'render' | 'ffmpeg' | null): { renders: RenderService; root: string } {
    const root = mkdtempSync(join(tmpdir(), 'console-render-'));
    started.push(join(root, 'children'));
    const tool = (name: string, body: string) => {
      const p = join(root, name);
      writeFileSync(p, `#!/bin/sh\n${body}\n`);
      chmodSync(p, 0o755);
      return p;
    };
    const hang = (step: string) => `sleep 30 & echo $! >> ${join(root, 'children')}; echo ${step} hangs; wait`;
    const emit = tool('emit.mjs', '');
    writeFileSync(emit, 'process.exit(0);\n');
    const renderBin = tool('render', slow === 'render' ? hang('render') : 'touch "$2"');
    const masteringBin = tool('master', 'touch "$2"');
    // ffmpeg's last argument is the MP3 it writes.
    const ffmpegBin = tool('ffmpeg', slow === 'ffmpeg' ? hang('ffmpeg') : 'for a; do last="$a"; done; touch "$last"');
    mkdirSync(join(root, 'stubs'));
    mkdirSync(join(root, 'library'));
    const renders = new RenderService({
      rendersDir: join(root, 'renders'),
      emitScript: emit,
      renderBin,
      stubSamplesDir: join(root, 'stubs'),
      sampleLibraryRoot: join(root, 'library'),
      mix: true,
      ffmpegBin,
      nodeBin: process.execPath,
      masteringBin,
      masteringReferencesDir: join(root, 'refs'),
    });
    return { renders, root };
  }
  // No genre: mastered towards the standard reference, which needs no file here.
  const song = JSON.stringify({ aiArtifacts: [] });

  it('lowers, renders, masters and encodes to out.mp3', async () => {
    const { renders, root } = service(null);
    const mp3 = await renders.renderConsoleSong(join(root, 'song'), song, 10_000, new AbortController().signal);
    expect(mp3).toBe(join(root, 'song', 'out.mp3'));
    expect(existsSync(mp3)).toBe(true);
    expect(readFileSync(join(root, 'song', 'encode.log'), 'utf8')).toMatch(/-nostdin/);
  });

  for (const step of ['render', 'ffmpeg'] as const) {
    it(`stops a hanging ${step} at the time limit, its children too, and says so`, async () => {
      const { renders, root } = service(step);
      // Long enough for the steps before the hanging one (node starts for the lowering), short enough to wait for.
      const limit = step === 'render' ? 1000 : 3000;
      const err = await renders.renderConsoleSong(join(root, 'song'), song, limit, new AbortController().signal).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RenderStopped);
      expect((err as Error).message).toBe(`the song took longer than ${limit / 1000} s to make, so it was stopped`);
      const children = readFileSync(join(root, 'children'), 'utf8').trim().split('\n').map(Number);
      expect(await until(() => children.every((pid) => !alive(pid)), 2000)).toBe(true);
      // Nothing named after the step is still running.
      const left = execFileSync('/bin/sh', ['-c', `ps -eo args | grep -F "${root}" | grep -v grep || true`]).toString().trim();
      expect(left).toBe('');
    });
  }

  it('leaves the queue when its time runs out while another render is running, starting nothing', async () => {
    const { renders, root } = service(null);
    let release!: () => void;
    // Something else holds the queue (as a long song render does).
    void renders.renderMix(join(root, 'other'), song).catch(() => undefined);
    const blocker = new Promise<void>((r) => (release = r));
    (renders as unknown as { queue: unknown[] }).queue.unshift({ oneOff: () => blocker });
    const err = await renders.renderConsoleSong(join(root, 'song'), song, 300, new AbortController().signal).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RenderStopped);
    expect(existsSync(join(root, 'song', 'lower.log'))).toBe(false);
    release();
  });
});
