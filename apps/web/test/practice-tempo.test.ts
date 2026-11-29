import { describe, expect, it } from 'vitest';

import { PracticeTempoBook } from '../src/editor/sequencer/practiceTempo';

const book = (...pairs: [string, number][]) => {
  const b = new PracticeTempoBook();
  for (const [k, bpm] of pairs) b.remember(k, bpm);
  return b;
};

describe('the practice tempo while playing', () => {
  it('knows the tempo of each render, and fails loud on one it does not know', () => {
    const b = book(['k100', 100]);
    expect(b.bpmOf('k100')).toBe(100);
    expect(() => b.bpmOf('other')).toThrow(/no tempo known for other/u);
    expect(b.knows('k100')).toBe(true);
    expect(b.knows('other')).toBe(false);
    expect(() => b.remember('k100', 90)).toThrow(/was 100 BPM, now 90 BPM/u);
  });

  it('swaps only while playing another render than the current tempo’s', () => {
    const b = book(['k100', 100], ['k80', 80]);
    expect(b.needsSwap('playing', 'k100', 'k100')).toBe(false);
    expect(b.needsSwap('paused', 'k100', 'k80')).toBe(false);
    expect(b.needsSwap('loading', 'k100', 'k80')).toBe(false);
    expect(b.needsSwap('playing', 'k100', 'k80')).toBe(true);
  });

  it('a tempo changed while the first Play loads: once the old tempo plays, it is swapped to the new one, scaled 100/80', () => {
    const b = book(['k100', 100], ['k80', 80]);
    expect(b.needsSwap('loading', 'k100', 'k80')).toBe(false);
    expect(b.needsSwap('playing', 'k100', 'k80')).toBe(true);
    const swap = b.startSwap('k80', 'k100');
    expect(swap).toEqual({ token: swap.token, reload: false, timeScale: 1.25 });
    expect(b.needsSwap('playing', 'k100', 'k80')).toBe(false); // on its way
    b.finishSwap(swap.token);
    b.settle('k80');
    expect(b.needsSwap('playing', 'k80', 'k80')).toBe(false);
  });

  it('a slider dragged 100 → 90 → 70 → 50 while playing: each swap is scaled from the audio heard (100), the last by 2', () => {
    const b = book(['k100', 100], ['k90', 90], ['k70', 70], ['k50', 50]);
    const s90 = b.startSwap('k90', 'k100');
    expect(b.needsSwap('playing', 'k100', 'k70')).toBe(true);
    const s70 = b.startSwap('k70', 'k100');
    expect(b.needsSwap('playing', 'k100', 'k50')).toBe(true);
    const s50 = b.startSwap('k50', 'k100');
    // (The player plays only the last of them: the overtaken ones never swap in.) The last maps position × 2.
    expect(s50.timeScale).toBe(2);
    expect(s90.timeScale).toBeCloseTo(100 / 90, 12);
    // The overtaken ones finishing leave the last on its way.
    b.finishSwap(s90.token);
    b.finishSwap(s70.token);
    expect(b.needsSwap('playing', 'k100', 'k50')).toBe(false);
    b.finishSwap(s50.token);
    expect(b.needsSwap('playing', 'k50', 'k50')).toBe(false);
  });

  it('a swap overtaken by a plain Play of the same render is over once that render plays', () => {
    const b = book(['k100', 100], ['k80', 80], ['k60', 60]);
    b.startSwap('k80', 'k100');
    // Play pressed (not a swap): the player now plays k80.
    b.settle('k80');
    // a later tempo change swaps from k80
    expect(b.needsSwap('playing', 'k80', 'k60')).toBe(true);
    expect(b.startSwap('k60', 'k80').timeScale).toBeCloseTo(80 / 60, 12);
  });

  it('back to the tempo playing while another loads: the playing render is built again to overtake that load, unscaled', () => {
    const b = book(['k100', 100], ['k90', 90]);
    b.startSwap('k90', 'k100');
    expect(b.needsSwap('playing', 'k100', 'k100')).toBe(true);
    expect(b.startSwap('k100', 'k100')).toMatchObject({ reload: true, timeScale: 1 });
  });
});
