// The cut: from a session's log and the voiced narration, which stretches of the recording go into the episode, at what
// speed, with which narration over them and how loud the page's music plays. Rules (spec, AI producer episodes):
// - each say line plays over the next shown action (several lines one after the other); lines after the last action
//   play after the last one, over its held last frame;
// - when the narration is longer than its action, the action's last frame is held until it ends;
// - a wait becomes 2 s at speed 8 (its first 16 s), music off;
// - a refused tool's stretch is cut;
// - a listen keeps at most its first 20 s;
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
  readonly speed: number;
  /** Seconds the stretch's last frame is held after it (so its narration can finish). */
  readonly holdS: number;
  readonly narration?: readonly Narration[];
  readonly music: 'full' | 'ducked' | 'off';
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
const DEFAULT_MIN_S = 300;
const DEFAULT_MAX_S = 600;

/** How long a clip lasts in the video. */
export const clipSeconds = (c: Pick<Clip, 'fromMs' | 'toMs' | 'speed' | 'holdS'>) => (c.toMs - c.fromMs) / 1000 / c.speed + c.holdS;

/** A line said after its action (a closing line) starts once the action has been shown. */
type Line = { id: string; file: string; seconds: number; afterAction?: true };
type Shown = { dir: string; fromMs: number; toMs: number; speed: number; music: 'full' | 'off'; lines: Line[] };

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
      if (p) clip = { ...p, speed: 1, music: 'full' };
    } else if (e.t === 'listen') {
      const p = shownPart('a listen', e.startMs, e.endMs);
      if (p) clip = { dir: p.dir, fromMs: p.fromMs, toMs: Math.min(p.toMs, p.fromMs + LISTEN_MAX_S * 1000), speed: 1, music: 'full' };
    } else if (e.t === 'wait') {
      const p = shownPart(`the wait for ${e.what}`, e.startMs, e.endMs);
      if (p) clip = { dir: p.dir, fromMs: p.fromMs, toMs: Math.min(p.toMs, p.fromMs + WAIT_SHOWN_S * WAIT_SPEED * 1000), speed: WAIT_SPEED, music: 'off' };
    }
    if (clip) {
      shown.push({ ...clip, lines: pending });
      pending = [];
    }
  }
  if (pending.length > 0) {
    const last = shown[shown.length - 1];
    if (!last) throw new Error(`planEdit: the say lines ${pending.map((l) => l.id).join(', ')} have no shown action to play over`);
    last.lines.push(...pending.map((l) => ({ ...l, afterAction: true as const })));
  }

  const clips: Clip[] = shown.map((s) => {
    const shownS = (s.toMs - s.fromMs) / 1000 / s.speed;
    let atS = 0;
    const narration = s.lines.map((l) => {
      if (l.afterAction) atS = Math.max(atS, shownS);
      const n = { id: l.id, file: l.file, atS };
      atS += l.seconds;
      return n;
    });
    const music = s.music === 'off' ? 'off' : narration.length > 0 ? 'ducked' : 'full';
    return { dir: s.dir, fromMs: s.fromMs, toMs: s.toMs, speed: s.speed, holdS: Math.max(0, atS - shownS), music, ...(narration.length > 0 ? { narration } : {}) };
  });
  const totalS = clips.reduce((sum, c) => sum + clipSeconds(c), 0);
  if (totalS < minS || totalS > maxS) throw new Error(`planEdit: the cut is ${totalS.toFixed(1)} s, outside ${minS}–${maxS} s`);
  return { clips, totalS, avatarBox: { x: 1500, y: 660, w: 380, h: 380 } };
}
