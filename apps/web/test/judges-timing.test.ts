// The live casting plays at once (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): the performance
// piece from 0, the hold piece from the performance's end (its tail looped) until the judges' part arrives, then the
// judges' piece at its start plus the delay. Pure timing: which sources start when, at which offsets, and where the
// seek bar ends.
import { describe, expect, it } from 'vitest';

import { canAutoStart, clockText, HANDOVER_FADE, judgesArrived, judgesDelay, holdOffset, pendingSchedule, pictureTime, seekLimit, showEnd, singleSchedule, sourcesAt, totalText } from '../src/talent/judgesTiming';

// A pending casting: the performance ends (the judges segment starts) at 100 s; the panel's first line would start at
// 104 s; the hold piece is 34 s long, the verdict music alone from 6.5 s.
const pending = pendingSchedule({ judgesStartSeconds: 100, firstLineSeconds: 104, hold: { durationSeconds: 34, loopFromSeconds: 6.5 } });

describe('judgesDelay', () => {
  it('is 0 when the judges arrive before the first line would start', () => {
    expect(judgesDelay(0, 104)).toBe(0);
    expect(judgesDelay(103.9, 104)).toBe(0);
  });

  it('is the time past the first line plus 1 s when they arrive later', () => {
    expect(judgesDelay(104, 104)).toBe(1);
    expect(judgesDelay(110.5, 104)).toBe(7.5);
  });

  it('refuses a time that is not a number', () => {
    expect(() => judgesDelay(Number.NaN, 104)).toThrow(/arrival/u);
  });
});

describe('the hold piece', () => {
  it('plays through once, then loops its music-alone tail', () => {
    const hold = { durationSeconds: 34, loopFromSeconds: 6.5 };
    expect(holdOffset(0, hold)).toBe(0);
    expect(holdOffset(20, hold)).toBe(20);
    expect(holdOffset(34, hold)).toBe(6.5);
    expect(holdOffset(34 + 27.5 + 2, hold)).toBeCloseTo(8.5, 9);
  });
});

describe('an old casting (one soundtrack)', () => {
  const old = singleSchedule(180);
  it('plays the one soundtrack from the clock time, and ends at its end', () => {
    expect(sourcesAt(42, old)).toEqual([{ piece: 'performance', inSeconds: 0, offsetSeconds: 42 }]);
    expect(seekLimit(old)).toBe(180);
    expect(showEnd(old)).toBe(180);
  });
});

describe('before the judges arrive', () => {
  it('plays the performance now and schedules the hold at the performance end', () => {
    expect(sourcesAt(30, pending)).toEqual([
      { piece: 'performance', inSeconds: 0, offsetSeconds: 30 },
      { piece: 'hold', inSeconds: 70, offsetSeconds: 0, loop: { startSeconds: 6.5, endSeconds: 34 } },
    ]);
  });

  it('in the hold, plays the hold piece at its place (looping after its end)', () => {
    expect(sourcesAt(110, pending)).toEqual([{ piece: 'hold', inSeconds: 0, offsetSeconds: 10, loop: { startSeconds: 6.5, endSeconds: 34 } }]);
    expect(sourcesAt(140, pending)[0]!.offsetSeconds).toBeCloseTo(6.5 + 6, 9);
  });

  it('the seek bar ends at the performance end, and the show has no end yet', () => {
    expect(seekLimit(pending)).toBe(100);
    expect(showEnd(pending)).toBe(Infinity);
  });
});

describe('when the judges arrive', () => {
  // The final timeline's judges segment starts at 100 s; its first line (the late piece's start) at 104 s.
  const judges = { judgesStartSeconds: 100, lateStartSeconds: 104, finalDurationSeconds: 160 };

  it('early (before the first line would start): no delay, the judges piece at the judges start, no hold after it', () => {
    const { schedule, delaySeconds } = judgesArrived(pending, { arrivedAtShowSeconds: 60, ...judges });
    expect(delaySeconds).toBe(0);
    expect(sourcesAt(60, schedule)).toEqual([
      { piece: 'performance', inSeconds: 0, offsetSeconds: 60 },
      { piece: 'judges', inSeconds: 40, offsetSeconds: 0 },
    ]);
    expect(seekLimit(schedule)).toBe(160);
    expect(showEnd(schedule)).toBe(160);
    // A seek into the judges' part.
    expect(sourcesAt(120, schedule)).toEqual([{ piece: 'judges', inSeconds: 0, offsetSeconds: 20 }]);
  });

  it('during the fly-in (before the first line): no delay, the judges piece at its place now, the hold stopped', () => {
    const { schedule, delaySeconds } = judgesArrived(pending, { arrivedAtShowSeconds: 102, ...judges });
    expect(delaySeconds).toBe(0);
    expect(sourcesAt(102, schedule)).toEqual([{ piece: 'judges', inSeconds: 0, offsetSeconds: 2 }]);
  });

  it('late: the hold plays on to the first line (1 s after arrival), where it hands over to the late judges’ piece', () => {
    const { schedule, delaySeconds } = judgesArrived(pending, { arrivedAtShowSeconds: 120, ...judges });
    expect(delaySeconds).toBe(17);
    expect(showEnd(schedule)).toBe(177);
    expect(seekLimit(schedule)).toBe(177);
    // At arrival: the hold fades out from the first line (121 s) as the late piece (no applause, the verdict music at
    // its level) fades in there from its start: music into music. The normal judges' piece is not played.
    const hold = { piece: 'hold', loop: { startSeconds: 6.5, endSeconds: 34 } } as const;
    expect(sourcesAt(120, schedule)).toEqual([
      { ...hold, inSeconds: 0, offsetSeconds: 20, fadeOutInSeconds: 1, stopInSeconds: 1 + HANDOVER_FADE },
      { piece: 'late', inSeconds: 1, offsetSeconds: 0, fadeInSeconds: HANDOVER_FADE },
    ]);
    // A seek back into the hold: the hold, then the same handover to the late piece.
    expect(sourcesAt(105, schedule)).toEqual([
      { ...hold, inSeconds: 0, offsetSeconds: 5, fadeOutInSeconds: 16, stopInSeconds: 16 + HANDOVER_FADE },
      { piece: 'late', inSeconds: 16, offsetSeconds: 0, fadeInSeconds: HANDOVER_FADE },
    ]);
    // A seek back into the performance: all three in turn.
    expect(sourcesAt(90, schedule)).toEqual([
      { piece: 'performance', inSeconds: 0, offsetSeconds: 90 },
      { ...hold, inSeconds: 10, offsetSeconds: 0, fadeOutInSeconds: 31, stopInSeconds: 31 + HANDOVER_FADE },
      { piece: 'late', inSeconds: 31, offsetSeconds: 0, fadeInSeconds: HANDOVER_FADE },
    ]);
    // A seek past the handover: the late piece at its place (its 0 s at the shifted first line, 121 s).
    expect(sourcesAt(130, schedule)).toEqual([{ piece: 'late', inSeconds: 0, offsetSeconds: 9 }]);
    expect(sourcesAt(121, schedule)).toEqual([{ piece: 'late', inSeconds: 0, offsetSeconds: 0 }]);
    expect(sourcesAt(130, schedule).some((x) => x.piece === 'judges')).toBe(false);
  });

  it('in time, never plays the late piece', () => {
    const { schedule } = judgesArrived(pending, { arrivedAtShowSeconds: 103.9, ...judges });
    for (const t of [10, 100, 103.9, 104, 130]) expect(sourcesAt(t, schedule).some((x) => x.piece === 'late')).toBe(false);
  });

  it('refuses a late piece that does not start at the panel’s first line', () => {
    expect(() => judgesArrived(pending, { arrivedAtShowSeconds: 120, ...judges, lateStartSeconds: 105 })).toThrow(
      'The live player: the late judges’ piece starts at 105 s, but the panel’s first line is at 104 s.',
    );
  });

  it('refuses a judges start that is not the pending timeline’s, and a second arrival', () => {
    expect(() => judgesArrived(pending, { arrivedAtShowSeconds: 10, judgesStartSeconds: 99, lateStartSeconds: 104, finalDurationSeconds: 160 })).toThrow(/judges segment/u);
    const { schedule } = judgesArrived(pending, { arrivedAtShowSeconds: 10, ...judges });
    expect(() => judgesArrived(schedule, { arrivedAtShowSeconds: 10, ...judges })).toThrow(/already/u);
    expect(() => judgesArrived(singleSchedule(180), { arrivedAtShowSeconds: 10, ...judges })).toThrow(/judges-pending/u);
  });
});

describe('the picture while the judges are late', () => {
  it('goes round the deliberating panel (from the first line to the pending end) after the pending timeline ends', () => {
    expect(pictureTime(50, pending)).toBe(50);
    expect(pictureTime(133, pending)).toBe(133);
    expect(pictureTime(134, pending)).toBe(104);
    expect(pictureTime(134 + 15, pending)).toBe(119);
    expect(pictureTime(134 + 30, pending)).toBe(104);
  });

  it('follows the show once the judges are there, and for an old casting', () => {
    const { schedule } = judgesArrived(pending, { arrivedAtShowSeconds: 150, judgesStartSeconds: 100, lateStartSeconds: 104, finalDurationSeconds: 160 });
    expect(pictureTime(150, schedule)).toBe(150);
    expect(pictureTime(170, singleSchedule(180))).toBe(170);
  });
});

describe('the time shown beside the seek bar', () => {
  it('while the judges have not arrived, the show’s length is not known: never a total smaller than the time played', () => {
    // 1:29 into the hold (the performance ended at 1:40 here: 100 s): the total is unknown, not the performance's end.
    expect(totalText(pending)).toBe('–:––');
    expect(clockText(89)).toBe('1:29');
  });

  it('shows the show’s end once the judges are there (moved later when they came late), and an old casting’s length', () => {
    expect(totalText(judgesArrived(pending, { arrivedAtShowSeconds: 120, judgesStartSeconds: 100, lateStartSeconds: 104, finalDurationSeconds: 160 }).schedule)).toBe('2:57');
    expect(totalText(judgesArrived(pending, { arrivedAtShowSeconds: 60, judgesStartSeconds: 100, lateStartSeconds: 104, finalDurationSeconds: 160 }).schedule)).toBe('2:40');
    expect(totalText(singleSchedule(180))).toBe('3:00');
  });
});

describe('auto-start', () => {
  it('starts by itself only once the viewer has clicked on the site', () => {
    expect(canAutoStart({ userActivation: { hasBeenActive: true } })).toBe(true);
    expect(canAutoStart({ userActivation: { hasBeenActive: false } })).toBe(false);
    expect(canAutoStart({})).toBe(false);
    expect(canAutoStart(undefined)).toBe(false);
  });
});
