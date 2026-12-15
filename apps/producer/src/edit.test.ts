import { describe, expect, it } from 'vitest';

import { DEFAULT_MAX_S, planEdit, projectedCutS } from './edit.js';
import type { LogEntry } from './sessionLog.js';

// One continuous recording from 0 to 1000 s (times in ms); actions sit inside it.
const SEG: LogEntry = { t: 'segment', dir: '/rec', startMs: 0, endMs: 1_000_000 };
const done = (name: string, startMs: number, endMs: number): LogEntry => ({ t: 'tool', name, args: {}, outcome: { kind: 'done', summary: name, startMs, endMs } });
const voices = new Map([
  ['short', { file: '/v/short.wav', seconds: 3 }],
  ['long', { file: '/v/long.wav', seconds: 12 }],
  ['ep1750', { file: '/v/ep1750.wav', seconds: 1750 }],
  ['ep1801', { file: '/v/ep1801.wav', seconds: 1801 }],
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
    expect(plan.clips).toEqual([{ dir: '/rec', fromMs: 10_000, toMs: 26_000, speed: 8, holdS: 0, music: 'off', label: '8×' }]);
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
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'Now the bass.' }, done('a', 1000, 6000), done('b', 11_000, 15_000)], voices, NO_MIN);
    expect(plan.clips.map((c) => c.music)).toEqual(['ducked', 'full']);
  });

  it('no narration plays over a listen: lines before it close the action before it', () => {
    const plan = planEdit([SEG, done('a', 1000, 6000), { t: 'say', atMs: 7000, id: 'short', text: 'Let us hear it.' }, { t: 'listen', startMs: 8000, endMs: 18_000, question: 'q', answer: 'a' }], voices, NO_MIN);
    expect(plan.clips).toEqual([
      { dir: '/rec', fromMs: 1000, toMs: 6000, speed: 1, holdS: 3, music: 'ducked', narration: [{ id: 'short', file: '/v/short.wav', atS: 5 }] },
      { dir: '/rec', fromMs: 8000, toMs: 18_000, speed: 1, holdS: 0, music: 'full' },
    ]);
  });

  it('no narration plays over a listen: with no action before it (or a listen), over its first frame held before it', () => {
    const listen = (startMs: number): LogEntry => ({ t: 'listen', startMs, endMs: startMs + 10_000, question: 'q', answer: 'a' });
    const first = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'Listen.' }, listen(1000)], voices, NO_MIN);
    expect(first.clips.map((c) => [c.fromMs, c.music, c.narration?.map((n) => n.id) ?? []])).toEqual([[1000, 'off', ['short']], [1000, 'full', []]]);
    expect(first.clips[0]!.toMs - first.clips[0]!.fromMs).toBeCloseTo(1000 / 30);
    expect(first.totalS).toBeCloseTo(1 / 30 + 3 + 10);
    const twice = planEdit([SEG, listen(1000), { t: 'say', atMs: 12_000, id: 'short', text: 'Again.' }, listen(13_000)], voices, NO_MIN);
    expect(twice.clips.map((c) => [c.fromMs, c.narration?.length ?? 0])).toEqual([[1000, 0], [13_000, 1], [13_000, 0]]);
    // a closing line after a final listen plays over its last frame held after it
    const closing = planEdit([SEG, listen(1000), { t: 'say', atMs: 12_000, id: 'short', text: 'Nice.' }], voices, NO_MIN);
    expect(closing.clips.map((c) => [c.toMs, c.music, c.narration?.length ?? 0])).toEqual([[11_000, 'full', 0], [11_000, 'off', 1]]);
  });

  it('the breath between lines counts in how long the lines before an action last (a silent tail is cut only past 20 s)', () => {
    // 3 s + 0.5 s + 12 s = 15.5 s of lines over a 35.3 s action: 19.8 s left, not cut (without the breath it would be 20.3 s)
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'a' }, { t: 'say', atMs: 1, id: 'long', text: 'b' }, done('a', 1000, 36_300)], voices, NO_MIN);
    expect(plan.clips.map((c) => [c.fromMs, c.toMs, c.speed])).toEqual([[1000, 36_300, 1]]);
    // a longer action is cut right after the lines and their breath
    const cut = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'a' }, { t: 'say', atMs: 1, id: 'long', text: 'b' }, done('a', 1000, 60_000)], voices, NO_MIN);
    expect(cut.clips[0]).toMatchObject({ fromMs: 1000, toMs: 16_500, speed: 1 });
  });

  it('throws when the cut is shorter than 5 minutes', () => {
    expect(() => planEdit([SEG, done('a', 1000, 16_000)], voices)).toThrow(/15\.0 s/);
    // (a long silent clip is sped up: a line held over the action makes the cut long)
    const huge = new Map([...voices, ['huge', { file: '/v/huge.wav', seconds: 1805 }]]);
    expect(() => planEdit([SEG, { t: 'say', atMs: 0, id: 'huge', text: 'x' }, done('a', 0, 5000)], huge)).toThrow(/1805\.0 s/);
  });

  it('thinking time outside the recording is not in the video, and a say line with no voice throws by id', () => {
    const plan = planEdit([{ t: 'segment', dir: '/rec', startMs: 0, endMs: 10_000 }, done('a', 8000, 14_000), done('offscreen', 20_000, 22_000)], voices, NO_MIN);
    expect(plan.clips.map((c) => [c.fromMs, c.toMs])).toEqual([[8000, 10_000]]);
    expect(() => planEdit([SEG, { t: 'say', atMs: 0, id: 'missing', text: 'x' }, done('a', 0, 1000)], voices, NO_MIN)).toThrow(/missing/);
  });

  it('two lines before one action play one after the other; a closing line holds the last frame', () => {
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'a' }, { t: 'say', atMs: 1, id: 'long', text: 'b' }, done('a', 1000, 21_000), { t: 'say', atMs: 30_000, id: 'short', text: 'bye' }], voices, NO_MIN);
    expect(plan.clips[0]!.narration).toEqual([{ id: 'short', file: '/v/short.wav', atS: 0 }, { id: 'long', file: '/v/long.wav', atS: 3.5 }, { id: 'short', file: '/v/short.wav', atS: 20 }]);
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

  it('a long silent run shows its first 8 s at real speed, then the rest sped up', () => {
    const plan = planEdit([SEG, done('draw', 0, 200_000)], voices, NO_MIN);
    expect(plan.clips).toEqual([
      { dir: '/rec', fromMs: 0, toMs: 8000, speed: 1, holdS: 0, music: 'off' },
      { dir: '/rec', fromMs: 8000, toMs: 200_000, speed: 13, holdS: 0, music: 'off', label: '13×' },
    ]);
    expect(plan.totalS).toBeCloseTo(8 + 192 / 13);
  });

  it('the speed is capped at 16x and a longer run is allowed', () => {
    const plan = planEdit([SEG, done('draw', 0, 774_000)], voices, NO_MIN);
    expect(plan.clips[1]).toMatchObject({ speed: 16, label: '16×', music: 'off' });
    expect(plan.totalS).toBeCloseTo(8 + (774 - 8) / 16);
  });

  it('a silent run just over 20 s still gets its real-speed lead', () => {
    const plan = planEdit([SEG, done('draw', 0, 25_000)], voices, NO_MIN);
    expect(plan.clips).toEqual([
      { dir: '/rec', fromMs: 0, toMs: 8000, speed: 1, holdS: 0, music: 'off' },
      { dir: '/rec', fromMs: 8000, toMs: 25_000, speed: 2, holdS: 0, music: 'off', label: '2×' },
    ]);
    expect(plan.totalS).toBeCloseTo(8 + 17 / 2);
  });

  it('narration lines get a breath: the next line starts 0.5 s after the previous one ends', () => {
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'a' }, { t: 'say', atMs: 1, id: 'short', text: 'b' }, done('a', 1000, 6000)], voices, NO_MIN);
    expect(plan.clips[0]!.narration!.map((n) => n.atS)).toEqual([0, 3.5]);
    expect(plan.clips[0]!.holdS).toBeCloseTo(1.5);
  });

  it('a cut over the cap names its longest sped-up run', () => {
    // 16x of 28,800 s of clicking is 1800 s on its own
    const seg: LogEntry = { t: 'segment', dir: '/rec', startMs: 0, endMs: 40_000_000 };
    expect(() => planEdit([seg, done('draw', 5000, 30_005_000)], voices, NO_MIN)).toThrow(/starts at 13000 in \/rec and lasts 29992\.0 s/);
  });

  it('an episode over 1800 s throws (the owner lifted the 15-minute cap) and one at 1750 s passes', () => {
    expect(DEFAULT_MAX_S).toBe(1800);
    expect(planEdit([SEG, { t: 'say', atMs: 0, id: 'ep1750', text: 'x' }, done('a', 0, 5000)], voices, NO_MIN).totalS).toBeCloseTo(1750);
    expect(() => planEdit([SEG, { t: 'say', atMs: 0, id: 'ep1801', text: 'x' }, done('a', 0, 5000)], voices, NO_MIN)).toThrow(/1801\.0 s/);
  });

  it('a click run of 20 s or less plays at real speed', () => {
    const plan = planEdit([SEG, done('draw', 0, 20_000)], voices, NO_MIN);
    expect(plan.clips).toEqual([{ dir: '/rec', fromMs: 0, toMs: 20_000, speed: 1, holdS: 0, music: 'full' }]);
  });

  it('silent clicks one after the other make one run; a line breaks the run', () => {
    const three = planEdit([SEG, done('a', 0, 10_000), done('b', 10_000, 20_000), done('c', 20_000, 30_000)], voices, NO_MIN);
    // one run from one recording, back to back: one clip
    expect(three.clips).toEqual([
      { dir: '/rec', fromMs: 0, toMs: 8000, speed: 1, holdS: 0, music: 'off' },
      { dir: '/rec', fromMs: 8000, toMs: 30_000, speed: 2, holdS: 0, music: 'off', label: '2×' },
    ]);
    expect(three.totalS).toBeCloseTo(19);
    // The line before c starts a new stretch: a (10 s) and b (10 s) run 20 s, not longer than 20 s.
    const broken = planEdit([SEG, done('a', 0, 10_000), done('b', 10_000, 20_000), { t: 'say', atMs: 20_000, id: 'short', text: 'x' }, done('c', 20_000, 23_000)], voices, NO_MIN);
    expect(broken.clips.map((c) => c.speed)).toEqual([1, 1, 1]);
  });

  it('a narrated click clip plays at real speed while its lines last, then its silent rest is sped up', () => {
    const plan = planEdit([SEG, { t: 'say', atMs: 0, id: 'short', text: 'Now the keys.' }, done('draw', 1000, 64_000)], voices, NO_MIN);
    expect(plan.clips).toEqual([
      { dir: '/rec', fromMs: 1000, toMs: 4000, speed: 1, holdS: 0, music: 'ducked', narration: [{ id: 'short', file: '/v/short.wav', atS: 0 }] },
      { dir: '/rec', fromMs: 4000, toMs: 12_000, speed: 1, holdS: 0, music: 'off' },
      { dir: '/rec', fromMs: 12_000, toMs: 64_000, speed: 4, holdS: 0, music: 'off', label: '4×' },
    ]);
    expect(plan.totalS).toBeCloseTo(24);
  });

  it('a closing line after a sped-up run holds its last frame', () => {
    const plan = planEdit([SEG, done('draw', 0, 60_000), { t: 'say', atMs: 61_000, id: 'short', text: 'Done.' }], voices, NO_MIN);
    expect(plan.clips).toEqual([
      { dir: '/rec', fromMs: 0, toMs: 8000, speed: 1, holdS: 0, music: 'off' },
      { dir: '/rec', fromMs: 8000, toMs: 60_000, speed: 4, holdS: 3, music: 'off', label: '4×', narration: [{ id: 'short', file: '/v/short.wav', atS: 13 }] },
    ]);
  });

  it('the clips of one sped-up run from one recording are joined into one clip (the thinking between them stays out), so a tiny step is not a clip of its own', () => {
    const log: LogEntry[] = [SEG, done('draw', 0, 900_000), done('pro_mode', 905_000, 906_000), done('save', 910_000, 910_200), { t: 'say', atMs: 911_000, id: 'short', text: 'Done.' }];
    const plan = planEdit(log, voices, NO_MIN);
    expect(plan.clips).toEqual([
      { dir: '/rec', fromMs: 0, toMs: 8000, speed: 1, holdS: 0, music: 'off' },
      {
        dir: '/rec',
        fromMs: 8000,
        toMs: 900_000,
        joined: [
          { fromMs: 905_000, toMs: 906_000 },
          { fromMs: 910_000, toMs: 910_200 },
        ],
        speed: 16,
        holdS: 3,
        music: 'off',
        label: '16×',
        narration: [{ id: 'short', file: '/v/short.wav', atS: 893.2 / 16 }],
      },
    ]);
    expect(plan.totalS).toBeCloseTo(8 + 893.2 / 16 + 3);
  });

  it('a run is not joined across recordings, nor a clip of another speed', () => {
    const log: LogEntry[] = [
      { t: 'segment', dir: '/r1', startMs: 0, endMs: 40_000 },
      done('a', 0, 40_000),
      { t: 'segment', dir: '/r2', startMs: 50_000, endMs: 60_000 },
      done('b', 50_000, 60_000),
      { t: 'segment', dir: '/r2', startMs: 60_000, endMs: 200_000 },
      { t: 'wait', startMs: 60_000, endMs: 200_000, what: 'render' },
    ];
    expect(planEdit(log, voices, NO_MIN).clips.map((c) => [c.dir, c.speed, c.joined])).toEqual([
      ['/r1', 1, undefined],
      ['/r1', 3, undefined],
      ['/r2', 3, undefined],
      ['/r2', 8, undefined],
    ]);
  });
});

describe('projectedCutS (the cut so far, while the session runs)', () => {
  it('estimates each line at its words ÷ 3.3 s, with no minimum length', () => {
    // 33 words: 10 s
    const text = Array.from({ length: 33 }, () => 'word').join(' ');
    expect(projectedCutS([])).toBe(0);
    expect(projectedCutS([{ t: 'say', atMs: 0, id: 'line-1', text }])).toBeCloseTo(10);
    expect(projectedCutS([{ t: 'say', atMs: 0, id: 'line-1', text }, { t: 'say', atMs: 0, id: 'line-2', text }])).toBeCloseTo(20.5);
    // the line plays over the 4 s action and holds its last frame 6 s more
    expect(projectedCutS([SEG, { t: 'say', atMs: 0, id: 'line-1', text }, done('a', 1000, 5000)])).toBeCloseTo(10);
    // lines said after the last action close it
    expect(projectedCutS([SEG, done('a', 1000, 5000), { t: 'say', atMs: 6000, id: 'line-1', text }])).toBeCloseTo(14);
  });
});
