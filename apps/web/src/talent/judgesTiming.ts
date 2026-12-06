// The live casting plays at once (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): a judges-pending
// casting starts on its performance piece; from the performance's end (the judges segment's start) the hold piece plays
// (the applause going on, dying into the verdict music, whose tail loops) until the judges' part arrives; then the
// judges' piece plays from the judges segment's start plus the delay (0 when the judges arrived before the panel's
// first line would start, else the time past it plus 1 s). A late judges' part takes over from the hold at its first
// line, past its own applause, so the applause (already died into the verdict music in the hold) is not heard twice:
// the hold fades out and the judges' piece fades in there (HANDOVER_FADE), both playing the verdict music. While the
// judges are late the picture goes round the deliberating panel as the music loops (pictureTime). An old casting has
// one soundtrack, played from 0 to its end.
// Pure timing: which sources play when, at which offsets, where the seek bar and the show end.

/** The hold piece: its length and where in it the verdict music is alone (looped from there to its end). */
export interface HoldPiece {
  readonly durationSeconds: number;
  readonly loopFromSeconds: number;
}

/** The hold piece's fade into the late judges' piece at the first line (both play the verdict music there). */
export const HANDOVER_FADE = 0.3;

export interface ShowSchedule {
  /** A judges-pending casting (performance, hold, judges pieces) or an old one (one soundtrack). */
  readonly kind: 'pending' | 'single';
  /** Where the performance piece (or the one soundtrack) ends: the judges segment's start, or the show's end. */
  readonly performanceEndSeconds: number;
  /** The panel's first line on the pending timeline (the judges segment's start plus the panel's entry). */
  readonly firstLineSeconds: number | null;
  /** The judges-pending timeline's end (the scene has no picture after it). */
  readonly pendingEndSeconds: number | null;
  readonly hold: HoldPiece | null;
  /** Where the judges' segment starts in the show (its start plus the delay), once the judges' part has arrived: the
   *  judges' piece's 0 s is there. */
  readonly judgesAtSeconds: number | null;
  /** Where in the judges' piece it starts playing: 0, or (arrived late) the panel's entry, its first line. */
  readonly judgesFromOffsetSeconds: number;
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
  /** Faded in over this long from its start (the handover). */
  readonly fadeInSeconds?: number;
  /** Faded out from `fadeOutInSeconds` from now to `stopInSeconds`, where it stops. */
  readonly fadeOutInSeconds?: number;
  readonly stopInSeconds?: number;
}

/** An old casting: one soundtrack of `durationSeconds`. */
export function singleSchedule(durationSeconds: number): ShowSchedule {
  if (!(durationSeconds > 0)) throw new Error(`The live player: the soundtrack must have a length, got ${durationSeconds} s.`);
  return { kind: 'single', performanceEndSeconds: durationSeconds, firstLineSeconds: null, pendingEndSeconds: null, hold: null, judgesAtSeconds: null, judgesFromOffsetSeconds: 0, endSeconds: durationSeconds };
}

/** A judges-pending casting before its judges arrive. */
export function pendingSchedule(a: { judgesStartSeconds: number; firstLineSeconds: number; hold: HoldPiece }): ShowSchedule {
  const { judgesStartSeconds, firstLineSeconds, hold } = a;
  const pendingEndSeconds = judgesStartSeconds + hold.durationSeconds;
  if (!(pendingEndSeconds > firstLineSeconds)) throw new Error(`The live player: the hold piece (${hold.durationSeconds} s) ends before the panel's first line (${firstLineSeconds} s).`);
  if (!(judgesStartSeconds > 0)) throw new Error(`The live player: the judges segment must start after the performance, got ${judgesStartSeconds} s.`);
  if (!(firstLineSeconds >= judgesStartSeconds)) throw new Error(`The live player: the panel's first line (${firstLineSeconds} s) comes before the judges segment (${judgesStartSeconds} s).`);
  if (!(hold.loopFromSeconds >= 0 && hold.loopFromSeconds < hold.durationSeconds)) {
    throw new Error(`The live player: the hold piece loops from ${hold.loopFromSeconds} s, outside its ${hold.durationSeconds} s.`);
  }
  return { kind: 'pending', performanceEndSeconds: judgesStartSeconds, firstLineSeconds, pendingEndSeconds, hold, judgesAtSeconds: null, judgesFromOffsetSeconds: 0, endSeconds: null };
}

/** The judges' part's delay: 0 when it arrived before the panel's first line would start, else the time past that
 *  plus 1 s (the first line then starts 1 s after the arrival). */
export function judgesDelay(arrivedAtShowSeconds: number, firstLineSeconds: number): number {
  if (!Number.isFinite(arrivedAtShowSeconds) || arrivedAtShowSeconds < 0) throw new Error(`judgesDelay: the arrival must be a show time, got ${arrivedAtShowSeconds}`);
  if (!Number.isFinite(firstLineSeconds)) throw new Error(`judgesDelay: the first line must be a show time, got ${firstLineSeconds}`);
  return arrivedAtShowSeconds < firstLineSeconds ? 0 : arrivedAtShowSeconds - firstLineSeconds + 1;
}

/** The schedule once the judges' part has arrived at `arrivedAtShowSeconds`: its segment at its start plus the delay,
 *  the show ending at the final timeline's end plus the delay (the timeline shiftJudges gives). Arrived late, its piece
 *  plays from its first line on (the hold has played the applause and the music up to there). */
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
    schedule: {
      ...s,
      judgesAtSeconds: a.judgesStartSeconds + delaySeconds,
      judgesFromOffsetSeconds: delaySeconds > 0 ? s.firstLineSeconds - s.performanceEndSeconds : 0,
      endSeconds: a.finalDurationSeconds + delaySeconds,
    },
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
  // The handover: where the judges' piece takes over from the hold (never, while the judges have not arrived).
  const handover = s.judgesAtSeconds === null ? Infinity : s.judgesAtSeconds + s.judgesFromOffsetSeconds;
  const crossfade = s.judgesFromOffsetSeconds > 0;
  if (t < handover && s.performanceEndSeconds < handover) {
    const ends = handover === Infinity ? {} : crossfade ? { fadeOutInSeconds: handover - t, stopInSeconds: handover - t + HANDOVER_FADE } : { stopInSeconds: handover - t };
    out.push({
      piece: 'hold',
      inSeconds: Math.max(0, s.performanceEndSeconds - t),
      offsetSeconds: holdOffset(Math.max(0, t - s.performanceEndSeconds), s.hold),
      loop: { startSeconds: s.hold.loopFromSeconds, endSeconds: s.hold.durationSeconds },
      ...ends,
    });
  }
  if (s.judgesAtSeconds !== null) {
    if (t < handover) out.push({ piece: 'judges', inSeconds: handover - t, offsetSeconds: s.judgesFromOffsetSeconds, ...(crossfade ? { fadeInSeconds: HANDOVER_FADE } : {}) });
    else out.push({ piece: 'judges', inSeconds: 0, offsetSeconds: t - s.judgesAtSeconds });
  }
  return out;
}

/** The scene's time for show time `t`: past a judges-pending timeline's end (the judges still not there) it goes round
 *  from the panel's first line (the windows long landed, the judges deliberating) to that end, as the hold's music
 *  loops; otherwise `t`. */
export function pictureTime(t: number, s: ShowSchedule): number {
  if (s.kind !== 'pending' || s.judgesAtSeconds !== null || t < s.pendingEndSeconds!) return t;
  const from = s.firstLineSeconds!;
  const end = s.pendingEndSeconds!;
  return from + ((t - end) % (end - from));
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
