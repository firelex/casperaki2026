import { describe, expect, it } from 'vitest';

import { framesToConcatList } from './recorder.js';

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
