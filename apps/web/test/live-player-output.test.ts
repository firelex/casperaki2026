// The live player's listening level (setOutputGainDb): a gain between the engine and the speakers, before the level
// tap, 0 dB by default; not part of the mix. Run against a fake audio context that records the nodes.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LivePlayer } from '../src/audio/livePlayer';

class FakeAudioNode {
  connectedTo: unknown[] = [];
  connect(n: unknown) {
    this.connectedTo.push(n);
  }
}
class FakeGain extends FakeAudioNode {
  gain = { value: 1 };
}
class FakeAnalyser extends FakeAudioNode {
  fftSize = 0;
}
class FakeContext {
  static last: FakeContext;
  state: 'running' | 'closed' = 'running';
  destination = {};
  gains: FakeGain[] = [];
  constructor() {
    FakeContext.last = this;
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createAnalyser() {
    return new FakeAnalyser();
  }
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

/** The node the engine connects to (the player's private output()). */
const outputOf = (p: LivePlayer) => (p as unknown as { output(ctx: unknown): unknown }).output(p.audioContext());

describe('setOutputGainDb', () => {
  it('sets the gain between the engine and the level tap to 10^(dB/20)', () => {
    const p = new LivePlayer({ matchedMastering: false });
    const out = outputOf(p) as FakeGain;
    expect(out).toBeInstanceOf(FakeGain);
    expect(out.gain.value).toBe(1);
    expect(out.connectedTo[0]).toBeInstanceOf(FakeAnalyser);
    expect((out.connectedTo[0] as FakeAnalyser).connectedTo[0]).toBe(FakeContext.last.destination);
    p.setOutputGainDb(-12);
    expect(out.gain.value).toBe(10 ** (-12 / 20));
    p.setOutputGainDb(0);
    expect(out.gain.value).toBe(1);
  });

  it('keeps a level set before anything played, and refuses a level that is not a number', () => {
    const p = new LivePlayer({ matchedMastering: false });
    p.setOutputGainDb(-6);
    expect((outputOf(p) as FakeGain).gain.value).toBe(10 ** (-6 / 20));
    expect(outputOf(p)).toBe(FakeContext.last.gains[0]);
    expect(() => p.setOutputGainDb(Number.NaN)).toThrow(/number of dB/u);
  });

  it('after the browser closes the context, a new gain node on the new context carries the level', () => {
    const p = new LivePlayer({ matchedMastering: false });
    p.setOutputGainDb(-9);
    const old = outputOf(p) as FakeGain;
    const first = FakeContext.last;
    first.state = 'closed';
    const out = outputOf(p) as FakeGain;
    expect(FakeContext.last).not.toBe(first);
    expect(out).not.toBe(old);
    expect(out).toBe(FakeContext.last.gains[0]);
    expect(out.gain.value).toBe(10 ** (-9 / 20));
    expect((out.connectedTo[0] as FakeAnalyser).connectedTo[0]).toBe(FakeContext.last.destination);
  });
});
