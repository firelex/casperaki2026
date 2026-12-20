// Learn for drums (owner 2026-11-29: "a similar 3D visualization and score for drums"): the bar as kit notation with
// the sticking, and the sticks' motion over the kit.

import { describe, expect, it } from 'vitest';

import { drumHitsOfBar, drumPart, drumsToAbc, stickDrums } from '../src/editor/sequencer/drumNotation';
import { stickAt } from '../src/editor/sequencer/drumMotion';

const KICK = 36;
const SNARE = 38;
const HAT = 42;
const CRASH = 49;
const TOM1 = 50;

/** A bar pattern as the drum editor keeps it: pitch -> steps in 32nds. */
const bar = (parts: Record<number, number[]>) => new Map(Object.entries(parts).map(([p, s]) => [Number(p), new Set(s)]));

describe('drum notation', () => {
  it('reads the bar as hits in time order (beats)', () => {
    expect(drumHitsOfBar(bar({ [KICK]: [0, 16], [HAT]: [0, 8] }))).toEqual([
      { pitch: HAT, start: 0 },
      { pitch: KICK, start: 0 },
      { pitch: HAT, start: 1 },
      { pitch: KICK, start: 2 },
    ]);
  });

  it('places each drum on the kit staff, cymbals with x noteheads', () => {
    expect(drumPart(KICK)).toMatchObject({ piece: 'kick', abc: 'F', x: false });
    expect(drumPart(SNARE)).toMatchObject({ piece: 'snare', abc: 'c', x: false });
    expect(drumPart(HAT)).toMatchObject({ piece: 'hat', abc: 'g', x: true });
    expect(drumPart(CRASH)).toMatchObject({ piece: 'crash', x: true });
    expect(() => drumPart(99)).toThrow(/99/u);
  });

  it('writes one bar on a percussion staff, chords for hits together, the sticking above', () => {
    const hits = drumHitsOfBar(bar({ [KICK]: [0, 16], [SNARE]: [8, 24], [HAT]: [0, 4, 8, 12, 16, 20, 24, 28] }));
    const abc = drumsToAbc(hits, stickDrums(hits), { bpm: 100, timeSignature: '4/4' });
    expect(abc).toContain('clef=perc');
    expect(abc).toContain('L:1/32');
    expect(abc).toContain('"^R"[!style=x!gF]4');
    expect(abc).toContain('"^R""^L"[!style=x!gc]4');
    // the notes fill the bar exactly: 8 events of 4 32nds
    const body = abc.split('\n').at(-1)!;
    expect([...body.matchAll(/\](\d+)|[a-gA-G](\d+)/gu)].reduce((s, m) => s + Number(m[1] ?? m[2]), 0)).toBe(32);
  });

  it('a waltz bar of kit notation is 3 beats (24 32nds) under M:3/4; a 6/8 bar the same under M:6/8', () => {
    const hits = drumHitsOfBar(bar({ [KICK]: [0], [SNARE]: [8, 16] }));
    const waltz = drumsToAbc(hits, stickDrums(hits), { bpm: 90, timeSignature: '3/4' });
    expect(waltz).toContain('M:3/4');
    expect(waltz.split('\n').at(-1)).toBe('F8 "^R"c8 "^L"c8 |]');
    const jig = drumsToAbc(drumHitsOfBar(bar({ [KICK]: [0, 12] })), ['F', 'F'], { bpm: 120, timeSignature: '6/8' });
    expect(jig).toContain('M:6/8');
    expect(jig).toContain('Q:3/8=80');
    expect(jig.split('\n').at(-1)).toBe('F12 F12 |]');
    expect(() => drumsToAbc([{ pitch: SNARE, start: 3 }], ['L'], { bpm: 90, timeSignature: '3/4' })).toThrow('outside the bar');
  });

  it('a bar that starts late begins with a rest', () => {
    const abc = drumsToAbc([{ pitch: SNARE, start: 1 }], ['L'], { bpm: 100, timeSignature: '4/4' });
    expect(abc.split('\n').at(-1)).toMatch(/^z8 /u);
  });
});

describe('sticking', () => {
  it('a groove: the hi-hat with the right hand, the backbeat with the left, the kick with the foot', () => {
    const hits = drumHitsOfBar(bar({ [KICK]: [0, 16], [SNARE]: [8, 24], [HAT]: [0, 8, 16, 24] }));
    const s = stickDrums(hits);
    hits.forEach((h, i) => expect(s[i], `${h.pitch}@${h.start}`).toBe(h.pitch === HAT ? 'R' : h.pitch === SNARE ? 'L' : 'F'));
  });

  it('a fill without cymbals alternates, the right hand on the beat', () => {
    const hits = drumHitsOfBar(bar({ [SNARE]: [0, 4, 8, 12], [TOM1]: [16, 20, 24, 28] }));
    expect(stickDrums(hits)).toEqual(['R', 'L', 'R', 'L', 'R', 'L', 'R', 'L']);
  });

  it('a cymbal and a drum together: the cymbal right, the drum left', () => {
    const hits = drumHitsOfBar(bar({ [CRASH]: [0], [SNARE]: [0] }));
    expect(Object.fromEntries(hits.map((h, i) => [h.pitch, stickDrums(hits)[i]]))).toEqual({ [CRASH]: 'R', [SNARE]: 'L' });
  });
});

describe('the sticks', () => {
  const timeline = [
    { beat: 0, piece: 'hat' as const },
    { beat: 1, piece: 'hat' as const },
    { beat: 2, piece: 'snare' as const },
  ];
  it('is down on the piece at its hit and highest halfway to the next', () => {
    expect(stickAt(timeline, 1, 4)).toMatchObject({ from: 'hat', to: 'snare', lift: 0 });
    expect(stickAt(timeline, 1.5, 4)!.lift).toBeCloseTo(1, 9);
    expect(stickAt(timeline, 1.5, 4)).toMatchObject({ from: 'hat', to: 'snare' });
  });
  it('loops: after the last hit it heads for the first one of the next bar', () => {
    const s = stickAt(timeline, 3, 4);
    expect(s).toMatchObject({ from: 'snare', to: 'hat' });
    expect(s!.u).toBeCloseTo(0.5, 9);
  });
  it('a hand with no hits rests (no motion)', () => {
    expect(stickAt([], 1, 4)).toBeUndefined();
  });
});
