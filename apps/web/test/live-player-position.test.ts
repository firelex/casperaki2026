// The live player's position (final fix wave 2026-12-20): a position that is not a number of seconds is an error where
// it is computed, naming what it was made of, not a NaN handed on to the play bar (Transport's Lcd, whose bar count
// threw on it); a seek to a time that is not a number is refused.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LivePlayer } from '../src/audio/livePlayer';

class FakeContext {
  state = 'running';
  currentTime = 5;
  baseLatency = 0;
  outputLatency = 0;
  destination = {};
}

const g = globalThis as unknown as Record<string, unknown>;
let saved: unknown;
beforeEach(() => {
  saved = g.AudioContext;
  g.AudioContext = FakeContext;
});
afterEach(() => {
  g.AudioContext = saved;
});

/** A player paused in a 60-second song at `anchorPos`. */
function paused(anchorPos: number): LivePlayer {
  const p = new LivePlayer({ matchedMastering: false });
  p.audioContext();
  const inner = p as unknown as { anchorPos: number; anchorTime: number; node: unknown; state: Record<string, unknown> };
  inner.anchorPos = anchorPos;
  inner.anchorTime = 5;
  inner.node = { port: { postMessage: () => undefined } };
  inner.state = { ...inner.state, status: 'paused', key: 'song:x', durationSec: 60 };
  return p;
}

describe('the live player position', () => {
  it('is the anchored position while paused', () => {
    expect(paused(12).position()).toBe(12);
  });
  it('throws, naming its parts, when it is not a number of seconds', () => {
    expect(() => paused(Number.NaN).position()).toThrow(/position is NaN seconds .*anchored at NaN/u);
  });
  it('refuses a seek to a time that is not a number', () => {
    const p = paused(12);
    expect(() => p.seek(Number.NaN)).toThrow(/seek: NaN is not a time in the song/u);
    expect(p.position()).toBe(12);
    p.seek(30);
    expect(p.position()).toBe(30);
  });
});
