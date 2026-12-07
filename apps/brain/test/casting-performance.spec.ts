// Play at once (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): a casting submitted from 1 in 360
// starts its performance beside the script. The castingPerformance task exports and cuts the song, picks the applause
// and the verdict music, mixes performance-piece.wav and gives a judges-pending stage timeline; the soundtrack then
// reuses that performance and mixes the judges' piece (and still the whole casting.wav for the MP4).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong } from '@casperaki/song-schema';
import { CastingTimelineSchema } from '@casperaki/video';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UserAvatars } from '../src/avatars/userAvatars.js';
import { holdLoopFromSeconds, pickFor } from '../src/casting/mix.js';
import type { PendingStageTimeline } from '../src/casting/timeline.js';
import { EventHub } from '../src/events.js';
import { hashCanonical } from '../src/routes/songs.js';
import { VocalsClient } from '../src/sing/vocalsClient.js';
import { openSongsStore, type SongsStore, type TaskRow } from '../src/store.js';
import { BackgroundTasks, castingOptionsOf } from '../src/tasks/tasks.js';
import { fakeChat, fakeListening } from './fakeCastingChat.js';
import { startFakeSpeechService, type FakeSpeechService } from './fakeSpeechService.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const recipe = { pack: 'drophunter', parts: { body: '0' }, textures: {}, colors: {} };
const tone = (p: string, seconds: number, frequency = 330) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=${seconds}`, p]);
const seconds = (wav: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString());
/** A file's samples, mono 48 kHz floats. */
const samples = (wav: string): Float32Array => {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', wav, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
};

// Intro 0-16, Verse 1 16-32, Verse 2 32-48, Pre-chorus 1 48-64, Chorus 1 64-80, …: performed 0-16 then 48-80 (48 s).
const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-3' });
const SONG_ID = 'a000000000000001';

/** A frequency's level (dB of its amplitude) in a window of `window` samples from `from` (48 kHz), Hann-windowed so a
 *  nearby tone (the lines' 440 Hz) does not leak into it. */
const toneDb = (a: Float32Array, hz: number, from: number, window: number) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < window; i++) {
    const x = (a[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (window - 1)));
    const w = (2 * Math.PI * hz * i) / 48_000;
    re += x * Math.cos(w);
    im -= x * Math.sin(w);
  }
  return 20 * Math.log10((4 * Math.hypot(re, im)) / window + 1e-12);
};
const APPLAUSE_HZ: Record<string, number> = { 'a1.wav': 500, 'a2.wav': 700 };
const BED_HZ: Record<string, number> = { 'b1.wav': 220, 'b2.wav': 260 };

/** A window's loudness (dB of its mean square), `window` samples from `from`. */
const windowDb = (a: Float32Array, from: number, window: number) => {
  let sum = 0;
  for (let i = from; i < Math.min(a.length, from + window); i++) sum += a[i]! * a[i]!;
  return 10 * Math.log10(sum / window + 1e-12);
};

describe('the castingPerformance task', { timeout: 400_000 }, () => {
  let dir: string;
  let store: SongsStore;
  let avatars: UserAvatars;
  let speech: FakeSpeechService;
  let tasks: BackgroundTasks;
  let exports: number;
  let events: EventHub;
  let exportFails: boolean;
  /** The song's export waits for this (a test holds the performance task running with it). */
  let exportGate: Promise<void>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'casting-performance-'));
    mkdirSync(join(dir, 'music', 'applause'), { recursive: true });
    mkdirSync(join(dir, 'music', 'verdict-beds'));
    tone(join(dir, 'music', 'applause', 'a1.wav'), 12, 500);
    tone(join(dir, 'music', 'applause', 'a2.wav'), 12, 700);
    tone(join(dir, 'music', 'verdict-beds', 'b1.wav'), 60, 220);
    tone(join(dir, 'music', 'verdict-beds', 'b2.wav'), 60, 260);
    tone(join(dir, 'song.mp3'), 120);
    store = openSongsStore({ path: ':memory:' });
    const canonical = canonicalStringifySong(song, 2);
    store.put({ id: SONG_ID, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
    store.upsertProject({ ownerId: 'me', songId: SONG_ID, title: 'Electric Daydream', createdAt: 't', updatedAt: 't' });
    store.insertTask({ id: 'sing-1', ownerId: 'me', songId: SONG_ID, kind: 'sing', input: '', startedAt: 't', options: { singerId: 'kesha' } });
    store.setTaskState('sing-1', { state: 'done', result: {}, message: null, finishedAt: 't' });
    avatars = new UserAvatars(join(dir, 'singers'));
    speech = await startFakeSpeechService();
    exports = 0;
    exportFails = false;
    exportGate = Promise.resolve();
    events = new EventHub();
    tasks = new BackgroundTasks({
      store,
      events,
      hash: hashCanonical,
      clock: () => new Date().toISOString(),
      casting: { chat: fakeChat(), avatars, findSinger: () => ({ name: 'Kesha', description: 'bright pop voice' }), listening: fakeListening(dir) },
      castingSoundtrack: {
        client: new VocalsClient(speech.url, 'speech service'),
        filesDir: join(dir, 'files'),
        pollMs: 5,
        ffmpegBin: 'ffmpeg',
        musicDir: join(dir, 'music'),
        avatars,
        singerVoice: () => undefined,
        exportSong: async () => {
          await exportGate;
          if (exportFails) throw new Error('the renderer is down');
          exports += 1;
          return { path: join(dir, 'song.mp3'), seconds: 120 };
        },
      },
    });
  }, 60_000);
  afterEach(async () => {
    await tasks.idle();
    await speech.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  const submit = () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    return tasks.startCastingScript('me', SONG_ID, { avatarId: mia.id, outcome: 'threeOne', thenSoundtrack: true });
  };
  const ofKind = (kind: TaskRow['kind']) => store.listTasks('me', '').filter((t) => t.kind === kind);

  it('submit starts the performance task beside the script', () => {
    const script = submit();
    const performances = ofKind('castingPerformance');
    expect(performances).toHaveLength(1);
    const [performance] = performances;
    expect(performance!.options).toEqual({ scriptTaskId: script.id });
    expect(performance!.state).toBe('running');
    expect(script.state).toBe('running');
    // The script names its performance, so the soundtrack chained after it finds it.
    expect(castingOptionsOf(script).performanceTaskId).toBe(performance!.id);
  });

  it('the performance task makes performance-piece.wav as long as the performance segment, and a pending timeline', async () => {
    const script = submit();
    await tasks.idle();
    const performance = store.getTask('me', ofKind('castingPerformance')[0]!.id)!;
    expect(performance.message ?? null).toBeNull();
    expect(performance.state).toBe('done');
    const result = performance.result as Record<string, unknown>;
    // The engine takes it as it is.
    const timeline = CastingTimelineSchema.parse(result);
    expect(timeline).toMatchObject({ format: 'stage', judgesPending: true, lines: [], scriptTaskId: script.id, binSeconds: 0.05 });
    expect(timeline.votesAt).toBeUndefined();
    // A second of lead, the 64 s recut (intro, verse 2, pre-chorus, chorus), the 3 s fade; then the judges' panel: 4 s of fly-in and a 30 s hold.
    expect(timeline.segments).toEqual([
      { kind: 'performance', startSeconds: 0, endSeconds: 68 },
      { kind: 'judges', startSeconds: 68, endSeconds: 102 },
    ]);
    expect(timeline.durationSeconds).toBe(102);
    expect(timeline.performance).toEqual({ songFromSeconds: 0, songToSeconds: 64, fadeSeconds: 3, videoStartSeconds: 1 });
    expect(timeline.applauseStartSeconds).toBe(65);
    expect(result['songSpans']).toEqual([{ fromSeconds: 0, toSeconds: 16 }, { fromSeconds: 32, toSeconds: 80 }]);
    // The same applause and verdict music the soundtrack picks for this script.
    expect(result['music']).toEqual({ applause: pickFor(['a1.wav', 'a2.wav'], script.id, 'applause'), verdictBed: pickFor(['b1.wav', 'b2.wav'], script.id, 'verdict music') });
    const piece = tasks.stepFile('me', performance.id, 'performance', 'performance-piece.wav');
    expect(seconds(piece)).toBeCloseTo(68, 1);
    expect(existsSync(tasks.stepFile('me', performance.id, 'performance', 'performance.wav'))).toBe(true);
  });

  it("the soundtrack's judges piece plus the performance piece equal casting.wav", async () => {
    submit();
    await tasks.idle();
    const performance = store.getTask('me', ofKind('castingPerformance')[0]!.id)!;
    const soundtrack = store.getTask('me', ofKind('castingSoundtrack')[0]!.id)!;
    expect(soundtrack.message ?? null).toBeNull();
    expect(soundtrack.state).toBe('done');
    expect(soundtrack.options).toMatchObject({ performanceTaskId: performance.id });
    // The soundtrack reused the performance: the song was exported once, and cut once.
    expect(exports).toBe(1);
    expect(existsSync(join(dir, 'files', soundtrack.id, 'soundtrack', 'performance.wav'))).toBe(false);
    const final = CastingTimelineSchema.parse(soundtrack.result);
    expect(final.judgesPending).toBeUndefined();
    expect(final.segments[0]).toEqual({ kind: 'performance', startSeconds: 0, endSeconds: 68 });
    expect((soundtrack.result as { music: { applause: string; verdictBed: string } }).music).toMatchObject((performance.result as { music: object }).music);
    const judgesPiece = tasks.stepFile('me', soundtrack.id, 'soundtrack', 'judges-piece.wav');
    const whole = tasks.stepFile('me', soundtrack.id, 'soundtrack', 'casting.wav');
    expect(seconds(judgesPiece)).toBeCloseTo(final.durationSeconds - 68, 1);
    const pieces = [samples(tasks.stepFile('me', performance.id, 'performance', 'performance-piece.wav')), samples(judgesPiece)];
    const joined = new Float32Array(pieces[0]!.length + pieces[1]!.length);
    joined.set(pieces[0]!, 0);
    joined.set(pieces[1]!, pieces[0]!.length);
    const all = samples(whole);
    expect(joined.length).toBe(all.length);
    const window = 24_000;
    const db = (a: Float32Array, from: number) => {
      let sum = 0;
      for (let i = from; i < Math.min(a.length, from + window); i++) sum += a[i]! * a[i]!;
      return 10 * Math.log10(sum / window + 1e-12);
    };
    let compared = 0;
    for (let from = 0; from < all.length; from += window) {
      const [a, b] = [db(joined, from), db(all, from)];
      // Silence (the second before the song) is equal however its decibels come out.
      if (a < -70 && b < -70) continue;
      compared += 1;
      expect(Math.abs(a - b), `the 0.5 s window at ${(from / 48_000).toFixed(1)} s`).toBeLessThan(0.5);
    }
    expect(compared).toBeGreaterThan(100);
  });

  it('also makes the hold piece and the engine’s audio: the performance and the hold end to end', async () => {
    submit();
    await tasks.idle();
    const performance = store.getTask('me', ofKind('castingPerformance')[0]!.id)!;
    const soundtrack = store.getTask('me', ofKind('castingSoundtrack')[0]!.id)!;
    expect(soundtrack.state).toBe('done');
    const piece = samples(tasks.stepFile('me', performance.id, 'performance', 'performance-piece.wav'));
    const hold = samples(tasks.stepFile('me', performance.id, 'performance', 'hold-piece.wav'));
    // The pending judges segment: 4 s of fly-in and the 30 s hold.
    expect(hold.length / 48_000).toBeCloseTo(34, 2);
    const joined = samples(tasks.stepFile('me', performance.id, 'performance', 'performance-and-hold.wav'));
    expect(joined.length).toBe(piece.length + hold.length);
    expect(joined.subarray(piece.length, piece.length + 48_000)).toEqual(hold.subarray(0, 48_000));
    // The hold goes on as the whole mix does: its first 4 s (the applause, before the first line) are casting.wav's.
    const all = samples(tasks.stepFile('me', soundtrack.id, 'soundtrack', 'casting.wav'));
    const window = 24_000;
    for (let from = 0; from < 4 * 48_000; from += window) {
      expect(Math.abs(windowDb(hold, from, window) - windowDb(all, piece.length + from, window)), `the hold at ${(from / 48_000).toFixed(1)} s`).toBeLessThan(0.5);
    }
    // From where the applause has died away the hold is the verdict music alone, at one level, to its end.
    const loopFrom = holdLoopFromSeconds(performance.result as PendingStageTimeline);
    expect(loopFrom).toBeCloseTo(6.5, 3);
    const tail: number[] = [];
    for (let from = Math.ceil(loopFrom * 48_000); from + window <= hold.length; from += window) tail.push(windowDb(hold, from, window));
    expect(tail.length).toBeGreaterThan(50);
    for (const db of tail) {
      expect(db).toBeGreaterThan(-60);
      expect(Math.abs(db - tail[0]!)).toBeLessThan(0.5);
    }
    // The judges' piece is ready for the browser when the soundtrack is.
    expect(existsSync(tasks.stepFile('me', soundtrack.id, 'soundtrack', 'judges-piece.mp3'))).toBe(true);
  });

  it('publishes castingJudges when the judges’ part is made', async () => {
    const published = vi.spyOn(events, 'publish');
    submit();
    await tasks.idle();
    const judges = published.mock.calls.map(([, e]) => e).filter((e) => e.type === 'castingJudges');
    expect(judges).toEqual([{ type: 'castingJudges', songId: SONG_ID, state: 'ready' }]);
  });

  it('publishes castingJudges failed when the judges’ part fails', async () => {
    exportFails = true;
    const published = vi.spyOn(events, 'publish');
    submit();
    await tasks.idle();
    expect(store.getTask('me', ofKind('castingSoundtrack')[0]!.id)!.state).toBe('failed');
    const judges = published.mock.calls.map(([, e]) => e).filter((e) => e.type === 'castingJudges');
    expect(judges).toEqual([{ type: 'castingJudges', songId: SONG_ID, state: 'failed' }]);
  });

  it('publishes castingJudges failed once when the script is cancelled', async () => {
    const published = vi.spyOn(events, 'publish');
    const script = submit();
    tasks.cancel('me', script.id);
    await tasks.idle();
    expect(ofKind('castingSoundtrack')).toHaveLength(0);
    const judges = published.mock.calls.map(([, e]) => e).filter((e) => e.type === 'castingJudges');
    expect(judges).toEqual([{ type: 'castingJudges', songId: SONG_ID, state: 'failed' }]);
  });

  it('publishes castingJudges failed once when the soundtrack is cancelled', async () => {
    const published = vi.spyOn(events, 'publish');
    submit();
    // Wait for the chained soundtrack to start, then cancel it while it runs.
    for (let i = 0; i < 2000 && ofKind('castingSoundtrack').length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    const soundtrack = ofKind('castingSoundtrack')[0];
    if (!soundtrack) throw new Error('the soundtrack never started');
    expect(soundtrack.state).toBe('running');
    tasks.cancel('me', soundtrack.id);
    await tasks.idle();
    expect(store.getTask('me', soundtrack.id)!.message).toBe('Cancelled');
    const judges = published.mock.calls.map(([, e]) => e).filter((e) => e.type === 'castingJudges');
    expect(judges).toEqual([{ type: 'castingJudges', songId: SONG_ID, state: 'failed' }]);
  });
  it('also makes the late judges’ piece: from the first line, no applause, the verdict music at its level at once', async () => {
    submit();
    await tasks.idle();
    const soundtrack = store.getTask('me', ofKind('castingSoundtrack')[0]!.id)!;
    expect(soundtrack.state).toBe('done');
    const final = CastingTimelineSchema.parse(soundtrack.result);
    const music = (soundtrack.result as { music: { applause: string; verdictBed: string } }).music;
    const judgesStart = final.segments.find((x) => x.kind === 'judges')!.startSeconds;
    const firstLine = final.lines[0]!.startSeconds;
    expect(firstLine - judgesStart).toBeCloseTo(4, 3);
    const normal = samples(tasks.stepFile('me', soundtrack.id, 'soundtrack', 'judges-piece.wav'));
    const late = samples(tasks.stepFile('me', soundtrack.id, 'soundtrack', 'judges-late.wav'));
    expect(late.length / 48_000).toBeCloseTo(final.durationSeconds - firstLine, 1);
    expect(existsSync(tasks.stepFile('me', soundtrack.id, 'soundtrack', 'judges-late.mp3'))).toBe(true);
    const window = 24_000;
    const lineAt = Math.round((firstLine - judgesStart) * 48_000);
    // The first 2.5 s after the first line: the judges' piece has the applause dying away there, the late piece none.
    for (let from = 0; from < 2.5 * 48_000; from += window) {
      const applause = toneDb(normal, APPLAUSE_HZ[music.applause]!, lineAt + from, window);
      const lateApplause = toneDb(late, APPLAUSE_HZ[music.applause]!, from, window);
      if (from < 2 * 48_000) expect(applause, `the applause in the judges' piece at ${(from / 48_000).toFixed(1)} s after the first line`).toBeGreaterThan(-45);
      expect(lateApplause, `the applause in the late piece at ${(from / 48_000).toFixed(1)} s`).toBeLessThan(-80);
    }
    // The verdict music is at its level in the late piece's first 0.5 s: as loud as later on, and as loud as in the
    // judges' piece once it has faded in there (where the judges' piece is still fading in at the first line).
    const bedHz = BED_HZ[music.verdictBed]!;
    const lateFirst = toneDb(late, bedHz, 0, window);
    expect(Math.abs(lateFirst - toneDb(late, bedHz, 3 * 48_000, window))).toBeLessThan(0.5);
    expect(Math.abs(lateFirst - toneDb(normal, bedHz, lineAt + 3 * 48_000, window))).toBeLessThan(0.5);
    expect(toneDb(normal, bedHz, lineAt, window)).toBeLessThan(lateFirst - 3);
    // After the applause and the fade-in the two pieces are the same.
    for (let from = 3 * 48_000; from + window <= late.length; from += window) {
      const [a, b] = [windowDb(late, from, window), windowDb(normal, lineAt + from, window)];
      if (a < -70 && b < -70) continue;
      expect(Math.abs(a - b), `the late piece at ${(from / 48_000).toFixed(1)} s`).toBeLessThan(0.5);
    }
  });

  describe('the soundtrack waiting for a performance still being made', () => {
    /** Waits until `ok` holds (a few seconds at most). */
    const until = async (what: string, ok: () => boolean) => {
      for (let i = 0; i < 4000; i++) {
        if (ok()) return;
        await new Promise((r) => setTimeout(r, 5));
      }
      throw new Error(`never: ${what}`);
    };
    /** Holds the performance's export until the soundtrack waits for it; returns the gate's release. */
    const waiting = async () => {
      let release!: () => void;
      exportGate = new Promise<void>((r) => (release = r));
      submit();
      await until('the soundtrack waits for the performance', () => {
        const t = ofKind('castingSoundtrack')[0];
        return t !== undefined && t.steps.some((x) => x.id === 'export' && x.label === 'Wait for the performance' && x.state === 'running');
      });
      expect(ofKind('castingPerformance')[0]!.state).toBe('running');
      return { release, soundtrack: ofKind('castingSoundtrack')[0]!, performance: ofKind('castingPerformance')[0]! };
    };

    it('goes on once the performance is done', async () => {
      const { release, soundtrack } = await waiting();
      release();
      await tasks.idle();
      expect(store.getTask('me', soundtrack.id)!.message ?? null).toBeNull();
      expect(store.getTask('me', soundtrack.id)!.state).toBe('done');
    });

    it('fails naming the performance when it fails', async () => {
      const { release, soundtrack, performance } = await waiting();
      exportFails = true;
      release();
      await tasks.idle();
      expect(store.getTask('me', performance.id)!.state).toBe('failed');
      const t = store.getTask('me', soundtrack.id)!;
      expect(t.state).toBe('failed');
      expect(t.message).toBe(`casting soundtrack: the casting performance task ${performance.id} failed: the renderer is down`);
    });

    it('is cancelled while it waits', async () => {
      const { release, soundtrack, performance } = await waiting();
      const logged = vi.spyOn(console, 'error');
      tasks.cancel('me', soundtrack.id);
      expect(store.getTask('me', soundtrack.id)!.message).toBe('Cancelled');
      // Its run ends while the performance is still being made: it stopped waiting.
      const stopped = `[tasks] castingSoundtrack ${soundtrack.id} failed: casting soundtrack: stopped while waiting for the casting performance task ${performance.id}`;
      await until('the soundtrack stops waiting', () => logged.mock.calls.some(([m]) => m === stopped));
      expect(store.getTask('me', performance.id)!.state).toBe('running');
      expect(store.getTask('me', soundtrack.id)!.message).toBe('Cancelled');
      logged.mockRestore();
      release();
      await tasks.idle();
      expect(store.getTask('me', performance.id)!.state).toBe('done');
    });
  });
});
