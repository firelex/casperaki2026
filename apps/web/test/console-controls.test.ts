import { describe, expect, it } from 'vitest';

import {
  clips,
  fineDragDb,
  isFine,
  muteAllBut,
  nextClipLatch,
  nextPeakHold,
  parseDbInput,
  PEAK_HOLD_MS,
  soloOnly,
} from '../src/editor/sequencer/consoleControls';

describe('peak hold', () => {
  it('holds the highest reading for 1.5 s, then follows the level', () => {
    let h = nextPeakHold(undefined, -6, 0);
    expect(h).toEqual({ db: -6, at: 0 });
    h = nextPeakHold(h, -12, 500);
    expect(h).toEqual({ db: -6, at: 0 });
    h = nextPeakHold(h, -12, PEAK_HOLD_MS - 1);
    expect(h).toEqual({ db: -6, at: 0 });
    h = nextPeakHold(h, -12, PEAK_HOLD_MS);
    expect(h).toEqual({ db: -12, at: PEAK_HOLD_MS });
  });
  it('a higher reading replaces the hold at once', () => {
    expect(nextPeakHold({ db: -6, at: 0 }, -3, 100)).toEqual({ db: -3, at: 100 });
  });
  it('no reading clears it', () => {
    expect(nextPeakHold({ db: -6, at: 0 }, undefined, 100)).toBeUndefined();
  });
});

describe('clip light', () => {
  it('lights at 0 dBFS or above and stays latched', () => {
    expect(clips(0.999)).toBe(false);
    expect(clips(1)).toBe(true);
    expect(clips(undefined)).toBe(false);
    let on = nextClipLatch(false, 0.5);
    expect(on).toBe(false);
    on = nextClipLatch(on, 1.2);
    expect(on).toBe(true);
    on = nextClipLatch(on, 0.1);
    expect(on).toBe(true);
    on = nextClipLatch(on, undefined);
    expect(on).toBe(true);
  });
});

describe('fine drag', () => {
  it('moves a quarter as far as a normal drag', () => {
    expect(fineDragDb(-6, 10, 0.66)).toBeCloseTo(-6 + 1.65);
    expect(fineDragDb(-6, -20, 0.66)).toBeCloseTo(-6 - 3.3);
  });
  it('refuses a scale of zero', () => {
    expect(() => fineDragDb(0, 1, 0)).toThrow();
  });
  it('Shift, Cmd or Ctrl ask for fine steps', () => {
    expect(isFine({ shiftKey: true, metaKey: false, ctrlKey: false })).toBe(true);
    expect(isFine({ shiftKey: false, metaKey: true, ctrlKey: false })).toBe(true);
    expect(isFine({ shiftKey: false, metaKey: false, ctrlKey: true })).toBe(true);
    expect(isFine({ shiftKey: false, metaKey: false, ctrlKey: false })).toBe(false);
  });
});

describe('typed fader value', () => {
  it('reads dB in the forms people type', () => {
    expect(parseDbInput('-3.5', -60, 6)).toEqual({ ok: true, db: -3.5 });
    expect(parseDbInput(' +2 ', -60, 6)).toEqual({ ok: true, db: 2 });
    expect(parseDbInput('−6 dB', -60, 6)).toEqual({ ok: true, db: -6 });
    expect(parseDbInput('0db', -60, 6)).toEqual({ ok: true, db: 0 });
    expect(parseDbInput('.5', -60, 6)).toEqual({ ok: true, db: 0.5 });
  });
  it('refuses what is not a number', () => {
    expect(parseDbInput('', -60, 6).ok).toBe(false);
    expect(parseDbInput('loud', -60, 6).ok).toBe(false);
    expect(parseDbInput('1e3', -60, 6).ok).toBe(false);
  });
  it('refuses values out of range with a message, without clamping', () => {
    const r = parseDbInput('7', -60, 6);
    expect(r).toEqual({ ok: false, message: 'Type a level from -60 to +6 dB' });
    expect(parseDbInput('-61', -60, 6).ok).toBe(false);
    expect(parseDbInput('6', -60, 6)).toEqual({ ok: true, db: 6 });
  });
});

describe('solo and mute shortcuts', () => {
  it('Option/Alt-click Solo solos only this track', () => {
    expect(soloOnly('Bass')).toEqual(['Bass']);
  });
  it('Cmd/Ctrl-click Mute mutes every other track', () => {
    expect(muteAllBut(['Drums', 'Bass', 'Keys'], 'Bass')).toEqual(['Drums', 'Keys']);
  });
  it('refuses a track that is not on the console', () => {
    expect(() => muteAllBut(['Drums'], 'Bass')).toThrow();
  });
});
