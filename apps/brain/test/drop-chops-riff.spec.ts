// The drop chops as "It Ain't Me" does them (owner 2026-12-03): a riff of neighbouring scale notes and a beat gate.
import { describe, expect, it } from 'vitest';

import { gate, riffNotes } from '../src/sing/dropChops.js';

describe('drop chops', () => {
  it('the riff takes four neighbouring notes of the song\'s scale around the sung pitch', () => {
    expect(riffNotes('Am', 62)).toEqual([60, 62, 64, 65]); // C4 D4 E4 F4, the reference's riff
    expect(riffNotes('A', 61)).toEqual([59, 61, 62, 64]); // B3 C#4 D4 E4
  });

  it('the gate cuts the first 16th of every beat by about 18 dB and leaves the rest', () => {
    const spb = 0.5;
    const out = new Float32Array(44100).fill(1);
    gate(out, spb, 0);
    const at = (sec: number) => out[Math.round(sec * 44100)]!;
    expect(20 * Math.log10(at(0.06))).toBeCloseTo(-18, 0);
    expect(at(0.3)).toBe(1);
    expect(20 * Math.log10(at(0.56))).toBeCloseTo(-18, 0);
  });
});
