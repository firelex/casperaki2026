// The cut: from a session's log and the voiced narration, which stretches of the recording go into the episode, at what
// speed, with which narration over them and how loud the page's music plays. Rules (spec, AI producer episodes):
// - each say line plays over the next shown action (several lines one after the other); lines after the last action
//   play after the last one, over its held last frame;
// - when the narration is longer than its action, the action's last frame is held until it ends;
// - a wait becomes 2 s at speed 8 (its first 16 s), music off;
// - a stretch of clicking with no narration longer than 20 s (one tool or several in a row, or what is left of a tool
//   after its lines have been said) shows its first 8 s at real speed (no label, no page sound), then the rest sped up
//   to last about 15 s (at most 16 times; a run too long for that makes the episode longer than its cap and throws),
//   with no page sound (never sped-up music); every sped-up clip shows its speed on screen ("8×"), so nothing is
//   passed off as real time;
// - several lines over one action come one after the other with a 0.5 s breath between them;
// - a refused tool's stretch is cut;
// - a listen keeps at most its first 20 s, and no narration plays over it: lines said before a listen play after the
//   action before it (over its held last frame), or, when that is a listen too or there is none, over the listen's
//   first frame held before it starts (and lines after a final listen over its last frame held after it);
// - the music under narration is ducked by 12 dB;
// - only what the recording's segments cover is shown: the producer's thinking between steps is not in the video.

import type { LogEntry } from './sessionLog.js';

export interface Narration {
  readonly id: string;
  readonly file: string;
  /** When the line starts, in seconds from the clip's start (in the video). */
  readonly atS: number;
}

export interface Clip {
  /** The folder of the recording the stretch is cut from (the segment's `dir`; a resumed session has several). */
  readonly dir: string;
  /** The stretch of the recording (epoch ms on the recording's clock). */
  readonly fromMs: number;
  readonly toMs: number;
  /** Further stretches of the same recording shown right after it, in order (the clips of one sped-up run joined into
   *  one, so a step shorter than a frame at the run's speed does not stand alone); the time between them is left out. */
  readonly joined?: readonly { readonly fromMs: number; readonly toMs: number }[];
  readonly speed: number;
  /** Seconds the stretch's last frame is held after it (so its narration can finish). */
  readonly holdS: number;
  readonly narration?: readonly Narration[];
  readonly music: 'full' | 'ducked' | 'off';
  /** The speed shown on screen while the clip moves, e.g. "8×": every clip faster than real time has one. */
  readonly label?: string;
}

export interface EditPlan {
  readonly clips: readonly Clip[];
  readonly totalS: number;
  /** Where the producer's avatar will sit (recorded only; nothing is drawn yet). */
  readonly avatarBox: { readonly x: 1500; readonly y: 660; readonly w: 380; readonly h: 380 };
}

export const WAIT_SPEED = 8;
export const WAIT_SHOWN_S = 2;
export const LISTEN_MAX_S = 20;
export const DUCK_DB = 12;
/** A stretch of clicking with no narration longer than this is sped up. */
export const SILENT_RUN_S = 20;
/** How long a sped-up stretch should last at most, and the fastest it may go. */
export const FAST_TARGET_S = 15;
export const FAST_MAX_SPEED = 16;
/** The first seconds of a sped-up run, shown at real speed so the viewer sees what the producer does. */
export const REAL_LEAD_S = 8;
/** The pause between one narration line ending and the next starting over the same action. */
export const NARRATION_GAP_S = 0.5;
/** One video frame (30 fps): a stretch shorter than this cannot be shown sped up. */
const FRAME_S = 1 / 30;
/** The speed label shown on a clip faster than real time. */
export const speedLabel = (speed: number) => `${speed}×`;
const DEFAULT_MIN_S = 300;
/** Words a narration line says per second, to estimate the length of lines not yet voiced. */
export const SPEECH_WORDS_PER_S = 3.3;
/** The words of a narration line. */
export const wordsOf = (text: string) => text.split(/\s+/u).filter((w) => w !== '').length;
// The owner lifted the 15-minute cap on 2026-12-15 ("don't worry about the overall duration").
export const DEFAULT_MAX_S = 1800;

/** How much of the recording a clip shows, in ms (its stretch and the ones joined to it). */
export const shownMs = (c: Pick<Clip, 'fromMs' | 'toMs' | 'joined'>) => c.toMs - c.fromMs + (c.joined ?? []).reduce((sum, j) => sum + j.toMs - j.fromMs, 0);
export const clipSeconds = (c: Pick<Clip, 'fromMs' | 'toMs' | 'joined' | 'speed' | 'holdS'>) => shownMs(c) / 1000 / c.speed + c.holdS;

/** A line said after its action (a closing line) starts once the action has been shown. */
type Line = { id: string; file: string; seconds: number; afterAction?: true };
type Shown = { dir: string; fromMs: number; toMs: number; joined?: { fromMs: number; toMs: number }[]; speed: number; music: 'full' | 'off'; lines: Line[]; clicks: boolean; listen?: true };

export function planEdit(
  log: readonly LogEntry[],
  voices: ReadonlyMap<string, { file: string; seconds: number }>,
  opts: { minS?: number; maxS?: number } = {},
): EditPlan {
  const minS = opts.minS ?? DEFAULT_MIN_S;
  const maxS = opts.maxS ?? DEFAULT_MAX_S;
  const segments = log.flatMap((e) => (e.t === 'segment' ? [e] : []));

  // The part of [startMs, endMs] the recording shows: undefined when no segment covers any of it.
  const shownPart = (what: string, startMs: number, endMs: number): { dir: string; fromMs: number; toMs: number } | undefined => {
    if (!(endMs > startMs)) throw new Error(`planEdit: ${what} ends (${endMs}) before it starts (${startMs})`);
    const parts = segments
      .map((s) => ({ dir: s.dir, fromMs: Math.max(s.startMs, startMs), toMs: Math.min(s.endMs, endMs) }))
      .filter((p) => p.toMs > p.fromMs);
    if (parts.length > 1) throw new Error(`planEdit: ${what} (${startMs}–${endMs}) spans ${parts.length} recording segments`);
    return parts[0];
  };

  const shown: Shown[] = [];
  let pending: Shown['lines'] = [];
  for (const e of log) {
    let clip: Omit<Shown, 'lines'> | undefined;
    if (e.t === 'say') {
      const v = voices.get(e.id);
      if (!v) throw new Error(`planEdit: the say line ${e.id} ("${e.text}") has no voiced file`);
      pending.push({ id: e.id, file: v.file, seconds: v.seconds });
      continue;
    } else if (e.t === 'tool') {
      if (e.outcome.kind === 'refused') continue;
      const p = shownPart(`the tool ${e.name}`, e.outcome.startMs, e.outcome.endMs);
      if (p) clip = { ...p, speed: 1, music: 'full', clicks: true };
    } else if (e.t === 'listen') {
      const p = shownPart('a listen', e.startMs, e.endMs);
      if (p) {
        // no narration over the listen's music: the lines before it close the action before it, or play over the
        // listen's first frame held before it starts
        if (pending.length > 0) {
          const prev = shown[shown.length - 1];
          const closing = pending.map((l) => ({ ...l, afterAction: true as const }));
          if (prev !== undefined && prev.listen !== true) prev.lines.push(...closing);
          else shown.push({ dir: p.dir, fromMs: p.fromMs, toMs: p.fromMs + FRAME_S * 1000, speed: 1, music: 'off', clicks: false, lines: closing });
          pending = [];
        }
        clip = { dir: p.dir, fromMs: p.fromMs, toMs: Math.min(p.toMs, p.fromMs + LISTEN_MAX_S * 1000), speed: 1, music: 'full', clicks: false, listen: true };
      }
    } else if (e.t === 'wait') {
      const p = shownPart(`the wait for ${e.what}`, e.startMs, e.endMs);
      if (p) clip = { dir: p.dir, fromMs: p.fromMs, toMs: Math.min(p.toMs, p.fromMs + WAIT_SHOWN_S * WAIT_SPEED * 1000), speed: WAIT_SPEED, music: 'off', clicks: false };
    }
    if (clip) {
      shown.push({ ...clip, lines: pending });
      pending = [];
    }
  }
  if (pending.length > 0) {
    const last = shown[shown.length - 1];
    if (!last) throw new Error(`planEdit: the say lines ${pending.map((l) => l.id).join(', ')} have no shown action to play over`);
    const closing = pending.map((l) => ({ ...l, afterAction: true as const }));
    // after a listen, over its last frame held (the listen's music is never ducked under narration)
    if (last.listen === true) shown.push({ dir: last.dir, fromMs: last.toMs - FRAME_S * 1000, toMs: last.toMs, speed: 1, music: 'off', clicks: false, lines: closing });
    else last.lines.push(...closing);
  }

  const clips: Clip[] = joinRuns(speedUpSilentRuns(splitSilentTails(shown))).map((s) => {
    const shownS = shownMs(s) / 1000 / s.speed;
    let atS = 0;
    let endS = 0;
    const narration = s.lines.map((l) => {
      if (l.afterAction) atS = Math.max(atS, shownS);
      const n = { id: l.id, file: l.file, atS };
      endS = atS + l.seconds;
      atS = endS + NARRATION_GAP_S;
      return n;
    });
    const music = s.music === 'off' ? 'off' : narration.length > 0 ? 'ducked' : 'full';
    if (s.listen === true && narration.length > 0) throw new Error(`planEdit: the narration ${narration.map((n) => n.id).join(', ')} would play over the listen from ${s.fromMs} in ${s.dir}`);
    return {
      dir: s.dir,
      fromMs: s.fromMs,
      toMs: s.toMs,
      ...(s.joined === undefined ? {} : { joined: s.joined }),
      speed: s.speed,
      holdS: Math.max(0, endS - shownS),
      music,
      ...(s.speed === 1 ? {} : { label: speedLabel(s.speed) }),
      ...(narration.length > 0 ? { narration } : {}),
    };
  });
  const totalS = clips.reduce((sum, c) => sum + clipSeconds(c), 0);
  if (totalS < minS || totalS > maxS) {
    let longest = '';
    if (totalS > maxS) {
      const fast = clips.filter((c) => c.speed > 1).sort((x, y) => shownMs(y) - shownMs(x))[0];
      if (fast) longest = `; the longest sped-up stretch starts at ${fast.fromMs} in ${fast.dir} and lasts ${(shownMs(fast) / 1000).toFixed(1)} s of real time`;
    }
    throw new Error(`planEdit: the cut is ${totalS.toFixed(1)} s, outside ${minS}–${maxS} s${longest}`);
  }
  return { clips, totalS, avatarBox: { x: 1500, y: 660, w: 380, h: 380 } };
}

/** The lines said before the action (not the closing lines), and how long they last together with the breaths between them. */
const linesBeforeS = (s: Shown) => {
  const before = s.lines.filter((l) => !l.afterAction);
  return before.length === 0 ? 0 : before.reduce((sum, l) => sum + l.seconds, 0) + NARRATION_GAP_S * (before.length - 1);
};

/**
 * A narrated click clip whose clicks go on more than SILENT_RUN_S after its lines are said is cut in two: the part its
 * lines are said over, at real speed, and the silent rest (which then is sped up with the clicks after it).
 */
function splitSilentTails(shown: readonly Shown[]): Shown[] {
  return shown.flatMap((s) => {
    const saidS = linesBeforeS(s);
    if (!s.clicks || s.speed !== 1 || saidS === 0 || (s.toMs - s.fromMs) / 1000 - saidS <= SILENT_RUN_S) return [s];
    const cutMs = s.fromMs + saidS * 1000;
    return [
      { ...s, toMs: cutMs, lines: s.lines.filter((l) => !l.afterAction) },
      { ...s, fromMs: cutMs, lines: s.lines.filter((l) => l.afterAction) },
    ];
  });
}

/**
 * Runs of click clips with no line before them (closing lines come after the clicks, over the held frame), one after
 * the other, lasting more than SILENT_RUN_S together, show their first REAL_LEAD_S at real speed and the rest sped up to
 * last about FAST_TARGET_S (at most FAST_MAX_SPEED times), all without the page's sound. A sped-up rest shorter than
 * a frame throws. A run too long for the cap makes the episode exceed its maximum, which throws.
 */
function speedUpSilentRuns(shown: readonly Shown[]): Shown[] {
  const out = [...shown];
  const silent = (s: Shown) => s.clicks && s.speed === 1 && linesBeforeS(s) === 0;
  for (let i = 0; i < out.length; ) {
    if (!silent(out[i]!)) {
      i++;
      continue;
    }
    let j = i;
    while (j < out.length && silent(out[j]!)) j++;
    const runS = out.slice(i, j).reduce((sum, s) => sum + (s.toMs - s.fromMs) / 1000, 0);
    if (runS > SILENT_RUN_S) {
      const restS = runS - REAL_LEAD_S;
      const run = out.slice(i, j);
      if (restS < FRAME_S) {
        throw new Error(`planEdit: the sped-up part of the run from ${run[0]!.fromMs} in ${run[0]!.dir} lasts ${restS.toFixed(3)} s, under one frame (${runS.toFixed(1)} s in all, ${REAL_LEAD_S} s of it at real speed)`);
      } else {
        const speed = Math.min(FAST_MAX_SPEED, Math.ceil(restS / FAST_TARGET_S));
        const pieces: Shown[] = [];
        let leftMs = REAL_LEAD_S * 1000;
        for (const c of run) {
          const lenMs = c.toMs - c.fromMs;
          if (leftMs >= lenMs) {
            pieces.push({ ...c, music: 'off', lines: [] });
            leftMs -= lenMs;
          } else if (leftMs <= 0) {
            pieces.push({ ...c, speed, music: 'off' });
          } else {
            const cutMs = c.fromMs + leftMs;
            pieces.push({ ...c, toMs: cutMs, music: 'off', lines: [] }, { ...c, fromMs: cutMs, speed, music: 'off' });
            leftMs = 0;
          }
        }
        // closing lines belong to the run's last clip
        const closing = run[run.length - 1]!.lines;
        pieces[pieces.length - 1] = { ...pieces[pieces.length - 1]!, lines: closing };
        out.splice(i, j - i, ...pieces);
        j = i + pieces.length;
      }
    }
    i = j;
  }
  return out;
}

/**
 * Joins the neighbouring clicks of one sped-up run that come from the same recording into one clip: a step back to back
 * with the one before extends it, a later one is joined after it (the time between is left out). Lines can only close a
 * run (it has none before its clicks), so they stay on its last clip.
 */
function joinRuns(shown: readonly Shown[]): Shown[] {
  const out: Shown[] = [];
  for (const s of shown) {
    const prev = out[out.length - 1];
    const sameRun = prev !== undefined && prev.clicks && s.clicks && prev.speed !== 1 && prev.speed === s.speed && prev.dir === s.dir && prev.lines.length === 0;
    if (!sameRun) {
      out.push(s);
      continue;
    }
    const joined = [...(prev.joined ?? [])];
    const last = joined[joined.length - 1] ?? prev;
    if (s.fromMs < last.toMs) throw new Error(`planEdit: a step from ${s.fromMs} starts before the one before it ends (${last.toMs}) in ${s.dir}`);
    if (s.fromMs === last.toMs) {
      if (joined.length === 0) out[out.length - 1] = { ...prev, toMs: s.toMs, lines: s.lines };
      else out[out.length - 1] = { ...prev, joined: [...joined.slice(0, -1), { fromMs: last.fromMs, toMs: s.toMs }], lines: s.lines };
    } else {
      out[out.length - 1] = { ...prev, joined: [...joined, { fromMs: s.fromMs, toMs: s.toMs }], lines: s.lines };
    }
  }
  return out;
}
/**
 * How long the cut of a session would be from its log so far (planEdit with no length limits), each say line taken to
 * last its words ÷ SPEECH_WORDS_PER_S seconds. Lines said before anything was shown are counted one after the other.
 */
export function projectedCutS(log: readonly LogEntry[]): number {
  const lines = log.flatMap((e) => (e.t === 'say' ? [e] : []));
  const seconds = (text: string) => wordsOf(text) / SPEECH_WORDS_PER_S;
  if (!log.some((e) => e.t === 'segment')) return lines.length === 0 ? 0 : lines.reduce((sum, l) => sum + seconds(l.text), 0) + NARRATION_GAP_S * (lines.length - 1);
  const voices = new Map(lines.map((l) => [l.id, { file: `(not voiced yet: ${l.id})`, seconds: seconds(l.text) }]));
  return planEdit(log, voices, { minS: 0, maxS: Number.POSITIVE_INFINITY }).totalS;
}
