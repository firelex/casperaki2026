import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { Clip } from './edit.js';
import { FACE_RATE, narrationTrack } from './face.js';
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
