// The live player's seamless swap at a new tempo (the practice tempo): the position and the loop are mapped on the swap
// itself (timeScale), with no pre-roll seek mid-playback; an edit (no timeScale) swaps exactly as before; a swap that
// completes while paused stays paused. Run against a fake audio context and worklet node that record the messages.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LivePlayer, swapPlacement } from '../src/audio/livePlayer';

const SR = 44100;
/** The length (seconds) the next worklet node reports when ready. */
let nextDuration = 0;
/** When set, the next worklet node fails to start with this message instead of reporting ready. */
let nextError: string | undefined;

class FakePort {
  sent: Record<string, unknown>[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  postMessage(m: Record<string, unknown>) {
    this.sent.push(m);
  }
}
class FakeNode {
  static made: FakeNode[] = [];
  port = new FakePort();
  onprocessorerror: (() => void) | null = null;
  constructor() {
    const duration = nextDuration;
    const error = nextError;
    nextError = undefined;
    FakeNode.made.push(this);
    setTimeout(() => this.port.onmessage?.({ data: error !== undefined ? { type: 'error', message: error } : { type: 'ready', totalFrames: duration * SR, sampleRate: SR, laneNames: [] } }), 0);
  }
  connect() {}
  disconnect() {}
}
class FakeContext {
  static last: FakeContext;
  state: 'running' | 'suspended' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = SR;
  destination = {};
  baseLatency = 0;
  outputLatency = 0;
  constructor() {
    FakeContext.last = this;
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  createAnalyser() {
    return { fftSize: 0, connect() {} };
  }
  createGain() {
    return { gain: { value: 1 }, connect() {} };
  }
}

const g = globalThis as Record<string, unknown>;
const fetchSong = async () => ({}) as never;

function player(): LivePlayer {
  const p = new LivePlayer({ matchedMastering: false });
  const inner = p as unknown as Record<string, unknown>;
  inner.ensurePrepared = async () => ({ payload: { mixConfig: '{}', song: '{}', insts: [] }, realSamples: [] });
  inner.wasm = async () => new ArrayBuffer(8);
  inner.stubs = async () => [];
  inner.worklet = async () => undefined;
  return p;
}

/** Play `key` (a fresh load) of `duration` seconds and let `sec` seconds pass. */
async function playing(p: LivePlayer, key: string, duration: number) {
  nextDuration = duration;
  await p.play(key, fetchSong);
  expect(p.getState().status).toBe('playing');
}
const seeksOf = (n: FakeNode) => n.port.sent.filter((m) => m.type === 'seek');
const loopsOf = (n: FakeNode) => n.port.sent.filter((m) => m.type === 'loop');

beforeEach(() => {
  g.AudioContext = FakeContext;
  g.AudioWorkletNode = FakeNode;
  FakeNode.made = [];
});
afterEach(() => {
  delete g.AudioContext;
  delete g.AudioWorkletNode;
});

describe('swapPlacement', () => {
  it('scales the position and the loop by old tempo / new tempo, the loop before any length check', () => {
    expect(swapPlacement({ position: 17, durationSec: 10, loopRange: { start: 2, end: 18 }, timeScale: 0.5 })).toEqual({ swapAt: 8.5, loopRange: { start: 1, end: 9 } });
    expect(swapPlacement({ position: 10, durationSec: 40, loopRange: { start: 2, end: 18 }, timeScale: 2 })).toEqual({ swapAt: 20, loopRange: { start: 4, end: 36 } });
    const loop = { start: 2, end: 18 };
    const same = swapPlacement({ position: 7, durationSec: 20, loopRange: loop, timeScale: 1 });
    expect(same.swapAt).toBe(7);
    expect(same.loopRange).toBe(loop);
  });
});

describe('the live player swapping in a new tempo while playing', () => {
  it('speeding up near the end of a loop keeps the loop, scaled, and goes on at the same place in the music', async () => {
    const p = player();
    await playing(p, 'k100', 20);
    p.setLoopRange({ start: 2, end: 18 });
    p.setLooping(true); // (jumps to the loop's start, 2 s)
    FakeContext.last.currentTime += 15; // at 17 s, 1 s before the loop's end
    nextDuration = 10; // twice as fast: half as long
    await p.play('k200', fetchSong, { seamless: true, timeScale: 0.5 });
    const st = p.getState();
    expect(st.status).toBe('playing');
    expect(st.loopRange).toEqual({ start: 1, end: 9 });
    expect(st.looping).toBe(true);
    const swapped = FakeNode.made[1]!;
    expect(seeksOf(swapped)).toEqual([{ type: 'seek', frame: Math.round(8.5 * SR), preroll: 0 }]);
    expect(loopsOf(swapped).at(-1)).toEqual({ type: 'loop', start: 1 * SR, end: 9 * SR });
    expect(p.renderPosition()).toBeCloseTo(8.5, 9);
  });

  it('slowing down: the position and the loop stretch', async () => {
    const p = player();
    await playing(p, 'k100', 20);
    p.setLoopRange({ start: 2, end: 18 });
    p.setLooping(true);
    FakeContext.last.currentTime += 8; // at 10 s
    nextDuration = 40;
    await p.play('k50', fetchSong, { seamless: true, timeScale: 2 });
    expect(p.getState().loopRange).toEqual({ start: 4, end: 36 });
    expect(p.getState().looping).toBe(true);
    expect(seeksOf(FakeNode.made[1]!)).toEqual([{ type: 'seek', frame: 20 * SR, preroll: 0 }]);
  });

  it('an edit (no time scale) swaps as before: the same position, the same loop, and no other seek', async () => {
    const p = player();
    await playing(p, 'v1', 20);
    p.setLoopRange({ start: 2, end: 18 });
    p.setLooping(true);
    const loop = p.getState().loopRange;
    FakeContext.last.currentTime += 5; // at 7 s
    const oldSeeks = seeksOf(FakeNode.made[0]!).length;
    nextDuration = 20;
    await p.play('v2', fetchSong, { seamless: true });
    expect(p.getState().loopRange).toBe(loop);
    expect(seeksOf(FakeNode.made[1]!)).toEqual([{ type: 'seek', frame: 7 * SR, preroll: 0 }]);
    expect(seeksOf(FakeNode.made[0]!).length).toBe(oldSeeks);
  });

  it('the engine an edit replaces is told to stop, so it does not go on rendering (owner 2026-12-11: stutter after edits)', async () => {
    const p = player();
    await playing(p, 'v1', 20);
    nextDuration = 20;
    await p.play('v2', fetchSong, { seamless: true });
    nextDuration = 20;
    await p.play('v3', fetchSong, { seamless: true });
    const disposed = (n: FakeNode) => n.port.sent.some((m) => m.type === 'dispose');
    expect(FakeNode.made.map(disposed)).toEqual([true, true, false]);
  });

  it('a swap that completes while paused stays paused, the audio still suspended', async () => {
    const p = player();
    await playing(p, 'k100', 20);
    FakeContext.last.currentTime += 4;
    nextDuration = 10;
    const swap = p.play('k200', fetchSong, { seamless: true, timeScale: 0.5 });
    await p.pause();
    await swap;
    expect(p.getState().status).toBe('paused');
    expect(p.getState().error).toBeUndefined();
    expect(p.getState().key).toBe('k200');
    expect(FakeContext.last.state).toBe('suspended');
    expect(p.renderPosition()).toBeCloseTo(2, 9);
  });

  it('refuses a time scale that is not a positive number, or one without a swap', async () => {
    const p = player();
    await expect(p.play('k', fetchSong, { seamless: true, timeScale: 0 })).rejects.toThrow(/positive/u);
    await expect(p.play('k', fetchSong, { timeScale: 2 })).rejects.toThrow(/only for a seamless swap/u);
  });
});

describe('a player held for a take\'s count-in', () => {
  it('refuses a swap until it has started, and swaps once it runs', async () => {
    const p = player();
    nextDuration = 20;
    await p.play('k100', fetchSong, { hold: true });
    expect(FakeNode.made[0]!.port.sent.some((m) => m.type === 'hold')).toBe(true);
    // Held with no start yet.
    await expect(p.play('k200', fetchSong, { seamless: true, timeScale: 0.5 })).rejects.toThrow(/held for a count-in/u);
    // Started at a time still to come: still refused, and no second engine was built.
    const begin = p.startHeld(FakeContext.last.currentTime + 2);
    await expect(p.play('k200', fetchSong, { seamless: true, timeScale: 0.5 })).rejects.toThrow(/held for a count-in/u);
    expect(FakeNode.made).toHaveLength(1);
    // Once it runs, a swap goes through.
    FakeContext.last.currentTime = begin + 1;
    nextDuration = 10;
    await p.play('k200', fetchSong, { seamless: true, timeScale: 0.5 });
    expect(p.getState().key).toBe('k200');
  });
});

// Owner 2026-12-13: "the stutter again - probably two engines running at the same time. We should never allow this."
describe('one engine plays at a time', () => {
  const disposed = (n: FakeNode) => n.port.sent.some((m) => m.type === 'dispose');

  it('a player that starts playing pauses the other player of the page', async () => {
    const a = player();
    const b = player();
    await playing(a, 'song', 20);
    await playing(b, 'pattern', 4);
    await new Promise((r) => setTimeout(r, 0));
    expect(a.getState().status).toBe('paused');
    expect(b.getState().status).toBe('playing');
  });

  it('another Casperaki page starting to play pauses this one', async () => {
    const a = player();
    await playing(a, 'song', 20);
    const other = new BroadcastChannel('casperaki-sound');
    other.postMessage({ type: 'playing', page: 'another page' });
    await new Promise((r) => setTimeout(r, 20));
    other.close();
    expect(a.getState().status).toBe('paused');
  });

  it('an engine whose swap fails is disposed, the one playing keeps playing', async () => {
    const p = player();
    await playing(p, 'v1', 20);
    nextError = 'out of memory';
    await p.play('v2', fetchSong, { seamless: true });
    const [first, second] = FakeNode.made.slice(-2) as [FakeNode, FakeNode];
    expect(disposed(second)).toBe(true);
    expect(disposed(first)).toBe(true); // the error stops the player (as before), so nothing plays on
    expect(p.getState().status).toBe('error');
  });
});


// Owner 2026-12-13: a stutter again (a freshly sung vocal, then Add vocal FX's Done): a player's engine that starts
// stops any other engine of that player still connected, naming it in the console.
describe('one engine connected per player', () => {
  it('stops another engine of the same player still connected; another player\'s is left alone', async () => {
    const { heard, dispose } = await import('../src/audio/livePlayer');
    const node = () => {
      const posted: unknown[] = [];
      return { posted, disconnected: false, port: { postMessage: (m: unknown) => posted.push(m), onmessage: null } as unknown as MessagePort, disconnect() { this.disconnected = true; } };
    };
    const a = {} as never;
    const b = {} as never;
    const leaked = node();
    const other = node();
    const now = node();
    heard(a, leaked, 'v1');
    heard(b, other, 'pattern');
    const errors: string[] = [];
    const was = console.error;
    console.error = (m: string) => errors.push(m);
    try {
      heard(a, now, 'v2');
    } finally {
      console.error = was;
    }
    expect(leaked.disconnected).toBe(true);
    expect(leaked.posted).toContainEqual({ type: 'dispose' });
    expect(other.disconnected).toBe(false);
    expect(now.disconnected).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('v1');
    dispose(other);
    dispose(now);
  });
});
