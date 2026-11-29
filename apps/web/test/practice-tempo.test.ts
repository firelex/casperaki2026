import { describe, expect, it } from 'vitest';

import { PracticeTempoBook, seekAfterSwap } from '../src/editor/sequencer/practiceTempo';

const book = (...pairs: [string, number][]) => {
  const b = new PracticeTempoBook();
  for (const [k, bpm] of pairs) b.remember(k, bpm);
  return b;
};

describe('the practice tempo while playing', () => {
  it('seeks to the same place in the music: old position × old tempo / new tempo', () => {
    expect(seekAfterSwap(10, 100, 50)).toBe(20);
    expect(seekAfterSwap(9, 60, 90)).toBe(6);
    expect(() => seekAfterSwap(1, 0, 90)).toThrow(/positive/u);
  });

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

  it('a tempo changed while the first Play loads: once the old tempo plays, it is swapped to the new one', () => {
    const b = book(['k100', 100], ['k80', 80]);
    // Play pressed at 100; the slider moved to 80 while loading: nothing to do yet.
    expect(b.needsSwap('loading', 'k100', 'k80')).toBe(false);
    // The 100 render now plays: swap to 80, at the same place in the music.
    expect(b.needsSwap('playing', 'k100', 'k80')).toBe(true);
    const { token, reload } = b.startSwap('k80', 'k100');
    expect(reload).toBe(false);
    expect(b.needsSwap('playing', 'k100', 'k80')).toBe(false); // on its way
    expect(b.finishSwap(token, 8)).toEqual({ seekTo: 10, factor: 1.25 });
  });

  it('a slider dragged 100 → 90 → 70 → 50 while playing: only the last swap seeks, from the audio heard (100), to pos × 2', () => {
    const b = book(['k100', 100], ['k90', 90], ['k70', 70], ['k50', 50]);
    const t90 = b.startSwap('k90', 'k100').token;
    expect(b.needsSwap('playing', 'k100', 'k70')).toBe(true);
    const t70 = b.startSwap('k70', 'k100').token;
    expect(b.needsSwap('playing', 'k100', 'k50')).toBe(true);
    const t50 = b.startSwap('k50', 'k100').token;
    // The overtaken loads finish (the player never swaps them in): nothing happens.
    expect(b.finishSwap(t90, 12)).toBeUndefined();
    expect(b.finishSwap(t70, 12)).toBeUndefined();
    expect(b.finishSwap(t50, 12)).toEqual({ seekTo: 24, factor: 2 });
    // and nothing is left on its way
    expect(b.needsSwap('playing', 'k50', 'k50')).toBe(false);
  });

  it('back to the tempo playing while another loads: the playing render is built again to overtake that load', () => {
    const b = book(['k100', 100], ['k90', 90]);
    const t90 = b.startSwap('k90', 'k100').token;
    expect(b.needsSwap('playing', 'k100', 'k100')).toBe(true);
    const back = b.startSwap('k100', 'k100');
    expect(back.reload).toBe(true);
    expect(b.finishSwap(t90, 5)).toBeUndefined();
    expect(b.finishSwap(back.token, 5)).toEqual({ seekTo: 5, factor: 1 });
  });
});
