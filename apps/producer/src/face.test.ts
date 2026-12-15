import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { Clip } from './edit.js';
import { checkFaceRecord, FACE_RATE, faceRecordFile, faceWindows, narrationLineTimes, narrationTrack, trackSeconds } from './face.js';
import { FPS } from './render.js';

const dir = mkdtempSync(join(tmpdir(), 'face-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A 16 kHz mono 16-bit WAV of `n` samples all at `value`. */
function wav(file: string, n: number, value: number): void {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + n * 2, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(FACE_RATE, 24); h.writeUInt32LE(FACE_RATE * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(n * 2, 40);
  const d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(value, i * 2);
  writeFileSync(file, Buffer.concat([h, d]));
}
const samples = (file: string): Int16Array => {
  const b = readFileSync(file);
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  expect(b.readUInt32LE(24)).toBe(FACE_RATE);
  expect(b.readUInt16LE(22)).toBe(1);
  let at = 12;
  while (b.toString('ascii', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4);
  const len = b.readUInt32LE(at + 4);
  return new Int16Array(b.buffer.slice(b.byteOffset + at + 8, b.byteOffset + at + 8 + len));
};

describe('narrationTrack', () => {
  it('puts each line at its clip start plus atS, sample-exact, and pads to the episode length', async () => {
    wav(join(dir, 'a.wav'), 8000, 5000);
    wav(join(dir, 'b.wav'), 4000, 7000);
    const c = (toMs: number, narration?: Clip['narration']): Clip => ({ fromMs: 0, toMs, speed: 1, holdS: 0, music: 'full', dir: '/rec', ...(narration ? { narration } : {}) });
    // clip 0: 3 s (90 frames), a.wav at 1 s; clip 1: 3 s, b.wav at 0.5 s (video time 3.5 s); 2 s of nothing after: total 8 s.
    const plan = {
      clips: [c(3000, [{ id: 'a', file: join(dir, 'a.wav'), atS: 1 }]), c(3000, [{ id: 'b', file: join(dir, 'b.wav'), atS: 0.5 }]), c(2000)],
      totalS: 8,
      avatarBox: { x: 1500, y: 660, w: 380, h: 380 } as const,
    };
    const out = join(dir, 'track.wav');
    await narrationTrack(plan, dir, out);
    const s = samples(out);
    expect(s.length).toBe(8 * FACE_RATE);
    const aAt = FACE_RATE; // 1 s
    const bAt = Math.round(3.5 * FACE_RATE);
    expect(s[aAt - 1]).toBe(0);
    expect(s[aAt]).toBe(5000);
    expect(s[aAt + 7999]).toBe(5000);
    expect(s[aAt + 8000]).toBe(0);
    expect(s[bAt - 1]).toBe(0);
    expect(s[bAt]).toBe(7000);
    expect(s[bAt + 3999]).toBe(7000);
    expect(s[bAt + 4000]).toBe(0);
    expect(FPS).toBe(30);
  });

  const one = (file: string, atS: number, toMs = 1000) => ({ clips: [{ fromMs: 0, toMs, speed: 1, holdS: 0, music: 'full' as const, dir: '/rec', narration: [{ id: 'x', file, atS }] }], totalS: toMs / 1000, avatarBox: { x: 1500, y: 660, w: 380, h: 380 } as const });

  it('throws for a voice file that is missing, or outside the voice folder', async () => {
    await expect(narrationTrack(one(join(dir, 'nope.wav'), 0), dir, join(dir, 'o.wav'))).rejects.toThrow(/nope\.wav.*missing/);
    await expect(narrationTrack(one('/elsewhere/a.wav', 0), dir, join(dir, 'o.wav'))).rejects.toThrow(/not in the voice folder/);
  });

  it('allows a line one frame over its clip (rounding), not more', async () => {
    wav(join(dir, 'edge.wav'), 16_000, 1000); // 1 s in a 1 s clip, from 1/30 s: one frame over
    await expect(narrationTrack(one(join(dir, 'edge.wav'), 1 / FPS), dir, join(dir, 'o.wav'))).resolves.toBeUndefined();
    await expect(narrationTrack(one(join(dir, 'edge.wav'), 2 / FPS), dir, join(dir, 'o.wav'))).rejects.toThrow(/runs past/);
  });

  it('throws naming a line that would run past the end of its clip', async () => {
    wav(join(dir, 'long.wav'), 16_000, 1000); // 1 s
    await expect(narrationTrack(one(join(dir, 'long.wav'), 0.5), dir, join(dir, 'o.wav'))).rejects.toThrow(/line x.*runs past the end of its clip/);
  });
});

describe('faceWindows (the track rendered a minute at a time)', () => {
  const L = (id: string, startS: number, endS: number) => ({ id, startS, endS });
  const check = (lines: ReturnType<typeof L>[], totalS: number) => {
    const w = faceWindows(lines, totalS);
    expect(w[0]!.fromS).toBe(0);
    expect(w[w.length - 1]!.toS).toBeCloseTo(totalS, 9);
    w.forEach((x, i) => {
      expect(x.toS - x.fromS).toBeLessThanOrEqual(60 + 1e-9);
      expect(x.toS).toBeGreaterThan(x.fromS);
      if (i > 0) expect(x.fromS).toBe(w[i - 1]!.toS);
      // on whole frames, and no line runs across a boundary
      expect(Math.abs(x.toS * 30 - Math.round(x.toS * 30))).toBeLessThan(1e-9);
      for (const l of lines) expect(l.startS < x.toS - 1e-9 && x.toS < l.endS - 1e-9, `${l.id} across ${x.toS}`).toBe(false);
    });
    return w;
  };

  it('a track of a minute or less is one window', () => {
    expect(faceWindows([L('a', 1, 20)], 60)).toEqual([{ fromS: 0, toS: 60 }]);
  });

  it('puts each boundary in the middle of the silence nearest before each 60 s mark', () => {
    const lines = [L('a', 10, 55), L('b', 58, 100), L('c', 115, 150)];
    const w = check(lines, 170);
    // 60 s falls in b: the silence 55–58 s; then 116.5 s falls in c: the silence 100–115 s; then 167.5 s: 150–167.5 s
    expect(w.map((x) => x.toS)).toEqual([56.5, 107.5, 4762 / 30, 170]);
  });

  it('a boundary that falls in a silence splits that silence before the mark', () => {
    check([L('a', 0, 50), L('b', 70, 110)], 130);
    expect(faceWindows([L('a', 0, 50), L('b', 70, 110)], 130)[0]).toEqual({ fromS: 0, toS: 55 });
  });

  it('a long episode with lines every few seconds is split into windows of at most a minute', () => {
    const lines = Array.from({ length: 120 }, (_, i) => L(`line-${i + 1}`, i * 7 + 0.4, i * 7 + 6.1));
    expect(check(lines, 14 * 60).length).toBeGreaterThanOrEqual(14);
  });

  it('throws naming a line longer than 60 s, which no window can hold', () => {
    expect(() => faceWindows([L('short', 1, 3), L('rambling', 5, 70)], 90)).toThrow(/rambling \(5\.00–70\.00 s\).*longer than 60 s/s);
  });
});

describe('the face record (face.json): a reused face must match its cut', () => {
  it('passes for the same lines, and throws when the cut moved a line, lost one, or changed length', async () => {
    wav(join(dir, 'r1.wav'), 8000, 100);
    wav(join(dir, 'r2.wav'), 8000, 100);
    const c = (toMs: number, narration?: Clip['narration']): Clip => ({ fromMs: 0, toMs, speed: 1, holdS: 0, music: 'full', dir: '/rec', ...(narration ? { narration } : {}) });
    const plan = (atS: number, second = true) => ({
      clips: [c(3000, [{ id: 'r1', file: join(dir, 'r1.wav'), atS }]), c(3000, second ? [{ id: 'r2', file: join(dir, 'r2.wav'), atS: 0 }] : undefined)],
      totalS: 6,
      avatarBox: { x: 1500, y: 660, w: 380, h: 380 } as const,
    });
    const face = join(dir, 'face.mp4');
    expect(faceRecordFile(face)).toBe(join(dir, 'face.json'));
    expect(() => checkFaceRecord(face, plan(1))).toThrow(/no record of the narration.*face\.json/s);
    writeFileSync(faceRecordFile(face), JSON.stringify({ totalS: trackSeconds(plan(1)), lines: narrationLineTimes(plan(1)) }));
    expect(narrationLineTimes(plan(1)).map((l) => [l.id, l.startS, l.endS])).toEqual([['r1', 1, 1.5], ['r2', 3, 3.5]]);
    expect(() => checkFaceRecord(face, plan(1))).not.toThrow();
    expect(() => checkFaceRecord(face, plan(1.2))).toThrow(/line 1 as r1 at 1\.000–1\.500 s, but this cut has r1 at 1\.200/);
    expect(() => checkFaceRecord(face, plan(1, false))).toThrow(/2 narration lines, but this cut has 1/);
    const longer = { ...plan(1), clips: [...plan(1).clips, c(1000)] };
    expect(() => checkFaceRecord(face, longer)).toThrow(/track of 6\.000 s, but this cut's track is 7\.000 s/);
  });
});
