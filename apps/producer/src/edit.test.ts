import { describe, expect, it } from 'vitest';

import { planEdit } from './edit.js';
import type { LogEntry } from './sessionLog.js';

// One continuous recording from 0 to 1000 s (times in ms); actions sit inside it.
const SEG: LogEntry = { t: 'segment', dir: '/rec', startMs: 0, endMs: 1_000_000 };
const done = (name: string, startMs: number, endMs: number): LogEntry => ({ t: 'tool', name, args: {}, outcome: { kind: 'done', summary: name, startMs, endMs } });
const voices = new Map([
  ['short', { file: '/v/short.wav', seconds: 3 }],
  ['long', { file: '/v/long.wav', seconds: 12 }],
]);
const NO_MIN = { minS: 0 };

describe('planEdit', () => {
  it('a say line sits over the next action', () => {
    const plan = planEdit([SEG, done('a', 1000, 6000), { t: 'say', atMs: 7000, id: 'short', text: 'Now the bass.' }, done('b', 8000, 18_000)], voices, NO_MIN);
    expect(plan.clips).toHaveLength(2);
    expect(plan.clips[0]!.narration).toBeUndefined();
    expect(plan.clips[1]).toMatchObject({ fromMs: 8000, toMs: 18_000, speed: 1, holdS: 0, narration: [{ id: 'short', file: '/v/short.wav', atS: 0 }] });
    expect(plan.totalS).toBeCloseTo(15);
    expect(plan.avatarBox).toEqual({ x: 1500, y: 660, w: 380, h: 380 });
  });

  it("a long line holds the action's last frame", () => {
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'long', text: 'A long thought.' }, done('a', 1000, 6000)], voices, NO_MIN);
    expect(plan.clips[0]).toMatchObject({ fromMs: 1000, toMs: 6000, holdS: 7 });
    expect(plan.totalS).toBeCloseTo(12);
  });

  it('a wait becomes two seconds at speed 8 without music', () => {
    const plan = planEdit([SEG, { t: 'wait', startMs: 10_000, endMs: 70_000, what: 'render' }], voices, NO_MIN);
    expect(plan.clips).toEqual([{ dir: '/rec', fromMs: 10_000, toMs: 26_000, speed: 8, holdS: 0, music: 'off' }]);
    expect(plan.totalS).toBeCloseTo(2);
  });

  it('a refused tool is cut', () => {
    const refused: LogEntry = { t: 'tool', name: 'x', args: {}, outcome: { kind: 'refused', error: 'no', startMs: 6000, endMs: 9000 } };
    const plan = planEdit([SEG, done('a', 1000, 6000), refused, done('b', 9000, 12_000)], voices, NO_MIN);
    expect(plan.clips.map((c) => [c.fromMs, c.toMs])).toEqual([[1000, 6000], [9000, 12_000]]);
  });

  it('a listen keeps at most 20 seconds', () => {
    const plan = planEdit([SEG, { t: 'listen', startMs: 5000, endMs: 50_000, question: 'q', answer: 'a' }], voices, NO_MIN);
    expect(plan.clips).toEqual([{ dir: '/rec', fromMs: 5000, toMs: 25_000, speed: 1, holdS: 0, music: 'full' }]);
  });

  it('music is ducked under narration', () => {
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'Listen.' }, { t: 'listen', startMs: 1000, endMs: 11_000, question: 'q', answer: 'a' }, done('b', 11_000, 15_000)], voices, NO_MIN);
    expect(plan.clips.map((c) => c.music)).toEqual(['ducked', 'full']);
  });

  it('throws when the cut is shorter than 5 minutes', () => {
    expect(() => planEdit([SEG, done('a', 1000, 61_000)], voices)).toThrow(/60\.0 s/);
    expect(() => planEdit([SEG, done('a', 0, 700_000)], voices)).toThrow(/700\.0 s/);
  });

  it('thinking time outside the recording is not in the video, and a say line with no voice throws by id', () => {
    const plan = planEdit([{ t: 'segment', dir: '/rec', startMs: 0, endMs: 10_000 }, done('a', 8000, 14_000), done('offscreen', 20_000, 22_000)], voices, NO_MIN);
    expect(plan.clips.map((c) => [c.fromMs, c.toMs])).toEqual([[8000, 10_000]]);
    expect(() => planEdit([SEG, { t: 'say', atMs: 0, id: 'missing', text: 'x' }, done('a', 0, 1000)], voices, NO_MIN)).toThrow(/missing/);
  });

  it('two lines before one action play one after the other; a closing line holds the last frame', () => {
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'a' }, { t: 'say', atMs: 1, id: 'long', text: 'b' }, done('a', 1000, 21_000), { t: 'say', atMs: 30_000, id: 'short', text: 'bye' }], voices, NO_MIN);
    expect(plan.clips[0]!.narration).toEqual([{ id: 'short', file: '/v/short.wav', atS: 0 }, { id: 'long', file: '/v/long.wav', atS: 3 }, { id: 'short', file: '/v/short.wav', atS: 20 }]);
    expect(plan.clips[0]!.holdS).toBeCloseTo(3);
    expect(plan.totalS).toBeCloseTo(23);
  });

  it('each clip names the recording it is cut from (a resumed session has several)', () => {
    const log: LogEntry[] = [
      { t: 'segment', dir: '/ep/recording-1', startMs: 1000, endMs: 6000 },
      done('a', 1000, 6000),
      { t: 'segment', dir: '/ep/recording-2', startMs: 90_000, endMs: 95_000 },
      done('b', 90_000, 95_000),
    ];
    expect(planEdit(log, voices, NO_MIN).clips.map((c) => c.dir)).toEqual(['/ep/recording-1', '/ep/recording-2']);
  });
});
