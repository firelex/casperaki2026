// The live casting plays at once (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): a judges-pending
// casting starts on its performance piece; from the performance's end (the judges segment's start) the hold piece plays
// (the applause going on, dying into the verdict music, whose tail loops) until the judges' part arrives.
// - Arrived in time (before the panel's first line would start): the judges' piece plays from the judges segment's
//   start, at its own place (its 0 s at the segment's start), and the hold stops there.
// - Arrived late (delay = the time past the first line plus 1 s): the hold plays on to the shifted first line, and there
//   hands over to the late judges' piece (the brain's: the judges from their first line on, no applause, the verdict
//   music at its level from its first moment). The hold fades out and the late piece fades in over HANDOVER_FADE: both
//   play the verdict music, so the music carries on through the handover. The normal judges' piece is not played: from
//   its first line it still has the applause dying away and the verdict music fading in.
// While the judges are late the picture goes round the deliberating panel as the music loops (pictureTime). An old
// casting has one soundtrack, played from 0 to its end.
// Pure timing: which sources play when, at which offsets, where the seek bar and the show end.

/** The hold piece: its length and where in it the verdict music is alone (looped from there to its end). */
export interface HoldPiece {
  readonly durationSeconds: number;
  readonly loopFromSeconds: number;
}

/** The hold piece's crossfade into the late judges' piece at the first line (both play the verdict music there). */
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
  /** Arrived late: where the late judges' piece's 0 s (the panel's first line) is in the show, the first line shifted by
   *  the delay; the hold hands over to it there. Null when the judges' part arrived in time (or has not arrived). */
  readonly lateFromSeconds: number | null;
  /** The show's end: the soundtrack's, or the shifted final timeline's; null while the judges have not arrived. */
  readonly endSeconds: number | null;
}

export type Piece = 'performance' | 'hold' | 'judges' | 'late';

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
  return { kind: 'single', performanceEndSeconds: durationSeconds, firstLineSeconds: null, pendingEndSeconds: null, hold: null, judgesAtSeconds: null, lateFromSeconds: null, endSeconds: durationSeconds };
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
  return { kind: 'pending', performanceEndSeconds: judgesStartSeconds, firstLineSeconds, pendingEndSeconds, hold, judgesAtSeconds: null, lateFromSeconds: null, endSeconds: null };
}

/** The judges' part's delay: 0 when it arrived before the panel's first line would start, else the time past that
 *  plus 1 s (the first line then starts 1 s after the arrival). */
export function judgesDelay(arrivedAtShowSeconds: number, firstLineSeconds: number): number {
  if (!Number.isFinite(arrivedAtShowSeconds) || arrivedAtShowSeconds < 0) throw new Error(`judgesDelay: the arrival must be a show time, got ${arrivedAtShowSeconds}`);
  if (!Number.isFinite(firstLineSeconds)) throw new Error(`judgesDelay: the first line must be a show time, got ${firstLineSeconds}`);
  return arrivedAtShowSeconds < firstLineSeconds ? 0 : arrivedAtShowSeconds - firstLineSeconds + 1;
}

/** The schedule once the judges' part has arrived at `arrivedAtShowSeconds`: its segment at its start plus the delay,
 *  the show ending at the final timeline's end plus the delay (the timeline shiftJudges gives). Arrived late, the late
 *  judges' piece (from the first line, `lateStartSeconds` in the unshifted final timeline) takes over from the hold at
 *  the shifted first line. */
export function judgesArrived(
  s: ShowSchedule,
  a: { arrivedAtShowSeconds: number; judgesStartSeconds: number; lateStartSeconds: number; finalDurationSeconds: number },
): { schedule: ShowSchedule; delaySeconds: number } {
  if (s.kind !== 'pending' || s.firstLineSeconds === null) throw new Error('The live player: only a judges-pending casting has a judges’ part to arrive.');
  if (s.judgesAtSeconds !== null) throw new Error('The live player: the judges’ part has already arrived.');
  if (Math.abs(a.judgesStartSeconds - s.performanceEndSeconds) > 1e-6) {
    throw new Error(`The live player: the judges’ part starts at ${a.judgesStartSeconds} s, but the judges segment starts at ${s.performanceEndSeconds} s.`);
  }
  if (Math.abs(a.lateStartSeconds - s.firstLineSeconds) > 1e-6) {
    throw new Error(`The live player: the late judges’ piece starts at ${a.lateStartSeconds} s, but the panel’s first line is at ${s.firstLineSeconds} s.`);
  }
  if (!(a.finalDurationSeconds > a.judgesStartSeconds)) throw new Error(`The live player: the final timeline ends (${a.finalDurationSeconds} s) before its judges segment starts.`);
  const delaySeconds = judgesDelay(a.arrivedAtShowSeconds, s.firstLineSeconds);
  return {
    schedule: {
      ...s,
      judgesAtSeconds: a.judgesStartSeconds + delaySeconds,
      lateFromSeconds: delaySeconds > 0 ? s.firstLineSeconds + delaySeconds : null,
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
  // The handover: where the judges' piece (arrived in time) or the late one takes over from the hold (never, while the
  // judges have not arrived). Only the late one is crossfaded into: both it and the hold play the verdict music there.
  const crossfade = s.lateFromSeconds !== null;
  const handover = s.judgesAtSeconds === null ? Infinity : (s.lateFromSeconds ?? s.judgesAtSeconds);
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
    const piece: Piece = crossfade ? 'late' : 'judges';
    if (t < handover) out.push({ piece, inSeconds: handover - t, offsetSeconds: 0, ...(crossfade ? { fadeInSeconds: HANDOVER_FADE } : {}) });
    else out.push({ piece, inSeconds: 0, offsetSeconds: t - handover });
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

/** A show time as the player shows it (m:ss). */
export function clockText(t: number): string {
  if (!(t >= 0) || !Number.isFinite(t)) throw new Error(`clockText: a show time must be 0 s or more, got ${t}`);
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

/** What the player shows for the show's length: its end, or "–:––" while the judges have not arrived (the end is not
 *  known yet; the hold goes on). */
export function totalText(s: ShowSchedule): string {
  return s.endSeconds === null ? '–:––' : clockText(s.endSeconds);
}

/** The scene's props with the final timeline in place of the judges-pending one (the people and packs unchanged, so
 *  the scene keeps its loaded assets). The final timeline must be the same casting's (its script's task id): a judges'
 *  part of another casting of the song is refused. */
export function finalTimelineProps<P extends { input: { timeline: unknown } }>(props: P, part: { timeline: unknown; verdict: { outcome: string; votes: Readonly<Record<string, string>> } }): P {
  const finalTimeline = part.timeline;
  const current = props.input.timeline as { judgesPending?: unknown; scriptTaskId?: unknown };
  if (current.judgesPending !== true) throw new Error('The live player: the scene’s timeline is not judges-pending; there is no judges’ part to swap in.');
  const theirs = (finalTimeline as { scriptTaskId?: unknown }).scriptTaskId;
  if (typeof current.scriptTaskId !== 'string') throw new Error('The live player: the scene’s timeline names no casting script.');
  if (theirs !== current.scriptTaskId) {
    throw new Error(`The live player: the judges’ part is another casting’s (script ${String(theirs)}), not this one’s (script ${current.scriptTaskId}). Open the casting again.`);
  }
  // The verdict comes with the judges' part: the judges-pending scene's was a stand-in (none shown).
  return { ...props, input: { ...props.input, timeline: finalTimeline, outcome: part.verdict.outcome, votes: part.verdict.votes } };
}

/** Whether the show may start its sound by itself: browsers allow it once the viewer has clicked on the page (sticky
 *  user activation). A browser that does not report it is treated as not allowing it: the Play button waits. */
export function canAutoStart(nav: { userActivation?: { hasBeenActive: boolean } } | undefined): boolean {
  return nav?.userActivation?.hasBeenActive === true;
}
