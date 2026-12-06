// Real-time casting 1, Task 4: the player's clock is the audio clock, minus the time spent paused.
import { describe, expect, it } from 'vitest';

import { LiveClock } from '../src/talent/liveClock';

describe('the live clock', () => {
  it('counts audio time from start, not while paused', () => {
    const ctx = { currentTime: 10 };
    const clock = new LiveClock(ctx);
    expect(clock.seconds).toBe(0);
    expect(clock.running).toBe(false);
    clock.start();
    ctx.currentTime = 12.5;
    expect(clock.seconds).toBe(2.5);
    ctx.currentTime = 13;
    clock.pause();
    ctx.currentTime = 20;
    expect(clock.seconds).toBe(3);
    expect(clock.running).toBe(false);
    clock.start();
    ctx.currentTime = 21;
    expect(clock.seconds).toBe(4);
  });

  it('refuses to start twice', () => {
    const clock = new LiveClock({ currentTime: 0 });
    clock.start();
    expect(() => clock.start()).toThrow(/already/);
  });
});

describe('the warm-up before Play', () => {
  it('draws half a second into and before the end of each segment, and every 15 s, in order, within the show', async () => {
    const { warmUpTimes } = await import('../src/talent/warmUp');
    expect(warmUpTimes([{ startSeconds: 0, endSeconds: 31 }, { startSeconds: 31, endSeconds: 40 }], 40)).toEqual([0.5, 15, 30, 30.5, 31.5, 39.5]);
  });
});

describe('seeking', () => {
  it('jumps to a time, paused or playing', () => {
    const ctx = { currentTime: 10 };
    const clock = new LiveClock(ctx);
    clock.seek(30);
    expect(clock.seconds).toBe(30);
    clock.start();
    ctx.currentTime = 12;
    expect(clock.seconds).toBe(32);
    clock.seek(5);
    expect(clock.seconds).toBe(5);
    ctx.currentTime = 13;
    expect(clock.seconds).toBe(6);
  });

  it('refuses a time below zero', () => {
    expect(() => new LiveClock({ currentTime: 0 }).seek(-1)).toThrow(/seek/);
  });
});

describe('the warm-up of the judges’ part', () => {
  it('draws the final timeline’s judges segment only (the performance was warmed on loading)', async () => {
    const { judgesWarmUpTimes } = await import('../src/talent/warmUp');
    const segs = [{ kind: 'performance', startSeconds: 0, endSeconds: 31 }, { kind: 'judges', startSeconds: 31, endSeconds: 52 }];
    expect(judgesWarmUpTimes(segs, 52)).toEqual([31.5, 45, 51.5]);
    expect(() => judgesWarmUpTimes([segs[0]!], 31)).toThrow(/judges segment/u);
  });
});
