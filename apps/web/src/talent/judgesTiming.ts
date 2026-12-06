// The live casting plays at once (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): a judges-pending
// casting starts on its performance piece; from the performance's end (the judges segment's start) the hold piece plays
// (the applause going on, dying into the verdict music, whose tail loops) until the judges' part arrives; then the
// judges' piece plays from the judges segment's start plus the delay (0 when the judges arrived before the panel's
// first line would start, else the time past it plus 1 s). An old casting has one soundtrack, played from 0 to its end.
// Pure timing: which sources play when, at which offsets, where the seek bar and the show end.

/** The hold piece: its length and where in it the verdict music is alone (looped from there to its end). */
export interface HoldPiece {
  readonly durationSeconds: number;
  readonly loopFromSeconds: number;
}

export interface ShowSchedule {
  /** A judges-pending casting (performance, hold, judges pieces) or an old one (one soundtrack). */
  readonly kind: 'pending' | 'single';
  /** Where the performance piece (or the one soundtrack) ends: the judges segment's start, or the show's end. */
  readonly performanceEndSeconds: number;
  /** The panel's first line on the pending timeline (the judges segment's start plus the panel's entry). */
  readonly firstLineSeconds: number | null;
  readonly hold: HoldPiece | null;
  /** Where the judges' piece starts in the show (its start plus the delay), once it has arrived. */
  readonly judgesAtSeconds: number | null;
  /** The show's end: the soundtrack's, or the shifted final timeline's; null while the judges have not arrived. */
  readonly endSeconds: number | null;
}

export type Piece = 'performance' | 'hold' | 'judges';

/** One source to start: `inSeconds` from now, `offsetSeconds` into its piece, looped and stopped as given. */
export interface SourceStart {
  readonly piece: Piece;
  readonly inSeconds: number;
  readonly offsetSeconds: number;
  readonly loop?: { readonly startSeconds: number; readonly endSeconds: number };
  readonly stopInSeconds?: number;
}

/** An old casting: one soundtrack of `durationSeconds`. */
export function singleSchedule(durationSeconds: number): ShowSchedule {
  if (!(durationSeconds > 0)) throw new Error(`The live player: the soundtrack must have a length, got ${durationSeconds} s.`);
  return { kind: 'single', performanceEndSeconds: durationSeconds, firstLineSeconds: null, hold: null, judgesAtSeconds: null, endSeconds: durationSeconds };
}

/** A judges-pending casting before its judges arrive. */
export function pendingSchedule(a: { judgesStartSeconds: number; firstLineSeconds: number; hold: HoldPiece }): ShowSchedule {
  const { judgesStartSeconds, firstLineSeconds, hold } = a;
  if (!(judgesStartSeconds > 0)) throw new Error(`The live player: the judges segment must start after the performance, got ${judgesStartSeconds} s.`);
  if (!(firstLineSeconds >= judgesStartSeconds)) throw new Error(`The live player: the panel's first line (${firstLineSeconds} s) comes before the judges segment (${judgesStartSeconds} s).`);
  if (!(hold.loopFromSeconds >= 0 && hold.loopFromSeconds < hold.durationSeconds)) {
    throw new Error(`The live player: the hold piece loops from ${hold.loopFromSeconds} s, outside its ${hold.durationSeconds} s.`);
  }
  return { kind: 'pending', performanceEndSeconds: judgesStartSeconds, firstLineSeconds, hold, judgesAtSeconds: null, endSeconds: null };
}

/** The judges' part's delay: 0 when it arrived before the panel's first line would start, else the time past that
 *  plus 1 s (the first line then starts 1 s after the arrival). */
export function judgesDelay(arrivedAtShowSeconds: number, firstLineSeconds: number): number {
  if (!Number.isFinite(arrivedAtShowSeconds) || arrivedAtShowSeconds < 0) throw new Error(`judgesDelay: the arrival must be a show time, got ${arrivedAtShowSeconds}`);
  if (!Number.isFinite(firstLineSeconds)) throw new Error(`judgesDelay: the first line must be a show time, got ${firstLineSeconds}`);
  return arrivedAtShowSeconds < firstLineSeconds ? 0 : arrivedAtShowSeconds - firstLineSeconds + 1;
}

/** The schedule once the judges' part has arrived at `arrivedAtShowSeconds`: its piece at its start plus the delay, the
 *  show ending at the final timeline's end plus the delay (the timeline shiftJudges gives). */
export function judgesArrived(
  s: ShowSchedule,
  a: { arrivedAtShowSeconds: number; judgesStartSeconds: number; finalDurationSeconds: number },
): { schedule: ShowSchedule; delaySeconds: number } {
  if (s.kind !== 'pending' || s.firstLineSeconds === null) throw new Error('The live player: only a judges-pending casting has a judges’ part to arrive.');
  if (s.judgesAtSeconds !== null) throw new Error('The live player: the judges’ part has already arrived.');
  if (Math.abs(a.judgesStartSeconds - s.performanceEndSeconds) > 1e-6) {
    throw new Error(`The live player: the judges’ part starts at ${a.judgesStartSeconds} s, but the judges segment starts at ${s.performanceEndSeconds} s.`);
  }
  if (!(a.finalDurationSeconds > a.judgesStartSeconds)) throw new Error(`The live player: the final timeline ends (${a.finalDurationSeconds} s) before its judges segment starts.`);
  const delaySeconds = judgesDelay(a.arrivedAtShowSeconds, s.firstLineSeconds);
  return {
    schedule: { ...s, judgesAtSeconds: a.judgesStartSeconds + delaySeconds, endSeconds: a.finalDurationSeconds + delaySeconds },
    delaySeconds,
  };
}

/** Where in the hold piece `u` seconds after its start is: through once, then its tail looped. */
export function holdOffset(u: number, hold: HoldPiece): number {
  if (u < hold.durationSeconds) return u;
  const loop = hold.durationSeconds - hold.loopFromSeconds;
  return hold.loopFromSeconds + ((u - hold.durationSeconds) % loop);
}

/** The sources to start at show time `t`, each from now. */
export function sourcesAt(t: number, s: ShowSchedule): SourceStart[] {
  if (!(t >= 0)) throw new Error(`sourcesAt: the show time must be 0 s or more, got ${t}`);
  const out: SourceStart[] = [];
  if (t < s.performanceEndSeconds) out.push({ piece: 'performance', inSeconds: 0, offsetSeconds: t });
  if (s.kind === 'single') return out;
  if (!s.hold) throw new Error('sourcesAt: a judges-pending schedule without its hold piece');
  const holdEnd = s.judgesAtSeconds ?? Infinity;
  if (t < holdEnd && s.performanceEndSeconds < holdEnd) {
    const startIn = Math.max(0, s.performanceEndSeconds - t);
    const stop = holdEnd === Infinity ? {} : { stopInSeconds: holdEnd - t };
    out.push({
      piece: 'hold',
      inSeconds: startIn,
      offsetSeconds: holdOffset(Math.max(0, t - s.performanceEndSeconds), s.hold),
      loop: { startSeconds: s.hold.loopFromSeconds, endSeconds: s.hold.durationSeconds },
      ...stop,
    });
  }
  if (s.judgesAtSeconds !== null) out.push({ piece: 'judges', inSeconds: Math.max(0, s.judgesAtSeconds - t), offsetSeconds: Math.max(0, t - s.judgesAtSeconds) });
  return out;
}

/** Where the seek bar ends: the show's end, or the performance's end while the judges have not arrived. */
export function seekLimit(s: ShowSchedule): number {
  return s.endSeconds ?? s.performanceEndSeconds;
}

/** Where the show ends (Infinity while the judges have not arrived: the hold goes on). */
export function showEnd(s: ShowSchedule): number {
  return s.endSeconds ?? Infinity;
}

/** The scene's props with the final timeline in place of the judges-pending one (the people and packs unchanged, so
 *  the scene keeps its loaded assets). */
export function finalTimelineProps<P extends { input: { timeline: unknown } }>(props: P, finalTimeline: unknown): P {
  const current = props.input.timeline as { judgesPending?: unknown };
  if (current.judgesPending !== true) throw new Error('The live player: the scene’s timeline is not judges-pending; there is no judges’ part to swap in.');
  return { ...props, input: { ...props.input, timeline: finalTimeline } };
}
