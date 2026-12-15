import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { framesToConcatList, recoverRecording, startRecording } from './recorder.js';

describe('framesToConcatList', () => {
  it('gives each frame the time to the next', () => {
    const list = framesToConcatList(
      [
        { file: '/seg/frames/000001.jpg', atMs: 1000 },
        { file: '/seg/frames/000002.jpg', atMs: 1040 },
        { file: '/seg/frames/000003.jpg', atMs: 1540 },
      ],
      2000,
    );
    expect(list.split('\n').slice(0, 7)).toEqual([
      'ffconcat version 1.0',
      "file '/seg/frames/000001.jpg'",
      'duration 0.040',
      "file '/seg/frames/000002.jpg'",
      'duration 0.500',
      "file '/seg/frames/000003.jpg'",
      'duration 0.460',
    ]);
  });

  it('the last frame lasts until endMs', () => {
    const list = framesToConcatList([{ file: '/seg/frames/000001.jpg', atMs: 1000 }], 3500);
    // ffmpeg's concat reader ignores the last entry's duration, so the last frame is listed once more after it.
    expect(list).toBe("ffconcat version 1.0\nfile '/seg/frames/000001.jpg'\nduration 2.500\nfile '/seg/frames/000001.jpg'\n");
  });

  it('throws for frames out of time order', () => {
    expect(() =>
      framesToConcatList(
        [
          { file: '/a.jpg', atMs: 2000 },
          { file: '/b.jpg', atMs: 1000 },
        ],
        3000,
      ),
    ).toThrow(/out of time order/);
  });

  it('throws when endMs is not after the last frame, or there are no frames', () => {
    expect(() => framesToConcatList([{ file: '/a.jpg', atMs: 2000 }], 2000)).toThrow(/endMs/);
    expect(() => framesToConcatList([], 2000)).toThrow(/no frames/);
  });

  it("quotes a file name that holds a '", () => {
    expect(framesToConcatList([{ file: "/it's/a.jpg", atMs: 0 }], 1000)).toContain("file '/it'\\''s/a.jpg'");
  });
});

describe('a recording that was never stopped', () => {
  /** A Studio page whose screencast and audio tap the test drives by hand. */
  function fakeStudio() {
    const handlers = new Map<string, (e: unknown) => void>();
    const exposed = new Map<string, (...a: unknown[]) => void>();
    const cdp = {
      on: (event: string, fn: (e: unknown) => void) => void handlers.set(event, fn),
      send: async () => ({}),
      detach: async () => {},
    };
    const pageHandlers = new Map<string, (e: unknown) => void>();
    const mainFrame = {};
    // What the page answers when the recorder asks it to start the tap (after a load: 'none' until the bridge is up).
    const tapAnswers: string[] = [];
    const evaluate = vi.fn(async () => tapAnswers.shift() ?? 'started');
    const page = {
      createCDPSession: async () => cdp,
      exposeFunction: async (name: string, fn: (...a: unknown[]) => void) => void exposed.set(name, fn),
      evaluate,
      on: (event: string, fn: (e: unknown) => void) => void pageHandlers.set(event, fn),
      mainFrame: () => mainFrame,
    };
    return {
      studio: { page, snapshot: async () => ({}) } as never,
      evaluate,
      tapAnswers,
      navigate: () => pageHandlers.get('framenavigated')!(mainFrame),
      frame: (atS: number) => handlers.get('Page.screencastFrame')!({ data: Buffer.from('jpeg').toString('base64'), sessionId: 1, metadata: { timestamp: atS } }),
      chunk: (atMs: number, tapId = 'tap-a') => exposed.get('__producerAudioChunk')!(Buffer.from('webm').toString('base64'), atMs, tapId),
    };
  }

  it('is recovered from its index with the same frames and times', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const f = fakeStudio();
    await startRecording(f.studio, dir);
    f.frame(1000);
    f.chunk(1_000_000);
    f.frame(1000.5);
    f.chunk(1_001_000);
    f.frame(1001.25);
    // The process dies here: stop() is never called. A crash can also leave a half-written last line.
    appendFileSync(join(dir, 'index.jsonl'), '{"kind":"fra');
    const got = recoverRecording(dir, null);
    expect(got.frames).toEqual([
      { file: join(dir, 'frames', '000001.jpg'), atMs: 1_000_000 },
      { file: join(dir, 'frames', '000002.jpg'), atMs: 1_000_500 },
      { file: join(dir, 'frames', '000003.jpg'), atMs: 1_001_250 },
    ]);
    expect(got.audio).toEqual([
      { file: join(dir, 'audio', '000001.webm'), atMs: 1_000_000, stream: 1 },
      { file: join(dir, 'audio', '000002.webm'), atMs: 1_001_000, stream: 1 },
    ]);
    expect(got.endMs).toBe(1_001_250);
    expect(existsSync(got.frames[2]!.file)).toBe(true);
  });

  it('ends at the latest logged segment end when the screen stood still after the last frame', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const f = fakeStudio();
    await startRecording(f.studio, dir);
    f.frame(1000);
    f.chunk(1_000_200);
    // No frame for a still screen; a segment was logged up to 1_004_000.
    expect(recoverRecording(dir, 1_004_000).endMs).toBe(1_004_000);
    // A logged end before the last frame or chunk does not pull the end back.
    expect(recoverRecording(dir, 999_000).endMs).toBe(1_000_200);
  });

  it('keeps a last line that is whole but lacks its newline, and reports a dropped half line', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const f = fakeStudio();
    await startRecording(f.studio, dir);
    f.frame(1000);
    appendFileSync(join(dir, 'index.jsonl'), JSON.stringify({ kind: 'frame', file: join(dir, 'frames', '000002.jpg'), atMs: 1_000_700 }));
    expect(recoverRecording(dir, null).frames.map((x) => x.atMs)).toEqual([1_000_000, 1_000_700]);

    const half = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const g = fakeStudio();
    await startRecording(g.studio, half);
    g.frame(1000);
    appendFileSync(join(half, 'index.jsonl'), '{"kind":"frame","fi');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(recoverRecording(half, null).frames).toHaveLength(1);
      expect(errors).toHaveBeenCalledWith(expect.stringMatching(/never finished and is dropped: \{"kind":"frame","fi/));
    } finally {
      errors.mockRestore();
    }
  });
});

describe('a recording whose last line is whole but wrong', () => {
  it('throws: only a half-written line (not JSON) is dropped (final review minor 9)', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.jsonl'), `${JSON.stringify({ kind: 'frame', file: '/f1.jpg', atMs: 1 })}\n${JSON.stringify({ kind: 'picture', file: '/x', atMs: 2 })}`);
    expect(() => recoverRecording(dir, null)).toThrow(/line 2 is not a frame or audio entry/u);
  });
});

describe('the audio of a recording', () => {
  function fakeStudio() {
    const handlers = new Map<string, (e: unknown) => void>();
    const exposed = new Map<string, (...a: unknown[]) => void>();
    const pageHandlers = new Map<string, (e: unknown) => void>();
    const mainFrame = {};
    const tapAnswers: string[] = [];
    const evaluate = vi.fn(async () => tapAnswers.shift() ?? 'started');
    const cdp = { on: (event: string, fn: (e: unknown) => void) => void handlers.set(event, fn), send: async () => ({}), detach: async () => {} };
    const page = {
      createCDPSession: async () => cdp,
      exposeFunction: async (name: string, fn: (...a: unknown[]) => void) => void exposed.set(name, fn),
      evaluate,
      on: (event: string, fn: (e: unknown) => void) => void pageHandlers.set(event, fn),
      mainFrame: () => mainFrame,
    };
    return {
      studio: { page, snapshot: async () => ({}) } as never,
      evaluate,
      tapAnswers,
      navigate: (frame: unknown = mainFrame) => pageHandlers.get('framenavigated')!(frame),
      frame: (atS: number) => handlers.get('Page.screencastFrame')!({ data: Buffer.from('jpeg').toString('base64'), sessionId: 1, metadata: { timestamp: atS } }),
      chunk: (atMs: number, tapId: string) => exposed.get('__producerAudioChunk')!(Buffer.from('webm').toString('base64'), atMs, tapId),
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('keeps one time line across a reload: each tap (one WebM stream) gets its own stream number in the index', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const f = fakeStudio();
    await startRecording(f.studio, dir, { rearmPollMs: 1 });
    f.frame(1000);
    f.chunk(1_000_000, 'tap-a');
    f.chunk(1_001_000, 'tap-a');
    f.chunk(1_005_000, 'tap-b');
    expect(recoverRecording(dir, 1_006_000).audio.map((a) => [a.atMs, a.stream])).toEqual([
      [1_000_000, 1],
      [1_001_000, 1],
      [1_005_000, 2],
    ]);
  });

  it('starts the tap again on the new document after a navigation, once the bridge is there', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const f = fakeStudio();
    await startRecording(f.studio, dir, { rearmPollMs: 1 });
    const before = f.evaluate.mock.calls.length;
    // the new document: no bridge yet, then the bridge with no tap running (the recorder starts it)
    f.tapAnswers.push('none', 'none', 'started');
    f.navigate();
    await settle();
    expect(f.evaluate.mock.calls.length - before).toBe(3);
    // a navigation inside the page (the tap still runs): asked once, nothing started
    f.tapAnswers.push('running');
    f.navigate();
    await settle();
    expect(f.evaluate.mock.calls.length - before).toBe(4);
    // a child frame's navigation is not the page's
    f.navigate({});
    await settle();
    expect(f.evaluate.mock.calls.length - before).toBe(4);
  });

  it('says when the audio has stopped coming: no chunk for more than 10 s while recording', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recording-1');
    const f = fakeStudio();
    const rec = await startRecording(f.studio, dir, { rearmPollMs: 1 });
    const t0 = Date.now();
    expect(rec.audioProblem(t0 + 5_000)).toBeNull();
    f.chunk(1_000_000, 'tap-a');
    expect(rec.audioProblem(Date.now() + 9_000)).toBeNull();
    expect(rec.audioProblem(Date.now() + 11_000)).toMatch(/no audio chunk has arrived for 11 s .*1 chunk/);
  });
});
