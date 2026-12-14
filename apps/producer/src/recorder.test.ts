import { appendFileSync, existsSync, mkdtempSync } from 'node:fs';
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
    const page = {
      createCDPSession: async () => cdp,
      exposeFunction: async (name: string, fn: (...a: unknown[]) => void) => void exposed.set(name, fn),
      evaluate: async () => {},
    };
    return {
      studio: { page, snapshot: async () => ({}) } as never,
      frame: (atS: number) => handlers.get('Page.screencastFrame')!({ data: Buffer.from('jpeg').toString('base64'), sessionId: 1, metadata: { timestamp: atS } }),
      chunk: (atMs: number) => exposed.get('__producerAudioChunk')!(Buffer.from('webm').toString('base64'), atMs),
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
      { file: join(dir, 'audio', '000001.webm'), atMs: 1_000_000 },
      { file: join(dir, 'audio', '000002.webm'), atMs: 1_001_000 },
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
