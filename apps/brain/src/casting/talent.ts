// 1 in 360's castings (docs/superpowers/specs/2026-12-05-talent-submit-design.md, "The brain's API for 1 in 360"): the
// verdict the show draws when a casting is submitted, and each of the user's castings as it stands (its script being
// written, its soundtrack being voiced, ready, or failed), from the tasks behind it.

import type { TaskRow, TaskStep } from '../store.js';
import { CASTING_SOUNDTRACK_NOT_STARTED, castingOptionsOf, soundtrackScriptId } from '../tasks/tasks.js';
import { scriptScenes, storedCastingScript } from './writer.js';

export type Verdict = 'fourYes' | 'threeOne' | 'notThisTime';

/** The verdict weights: most acts get through (the design's call; the owner may correct it). */
export const VERDICT_WEIGHTS: readonly (readonly [Verdict, number])[] = [
  ['fourYes', 0.3],
  ['threeOne', 0.4],
  ['notThisTime', 0.3],
];

/** The random source the brain draws verdicts with (tests pass a seeded one). */
export const verdictRandom = (): number => Math.random();

/** The show's verdict, drawn with `random` (a number in [0, 1), as Math.random gives). */
export function drawVerdict(random: () => number): Verdict {
  const u = random();
  if (!(u >= 0 && u < 1)) throw new Error(`drawing the verdict: the random source gave ${u}, not a number from 0 up to 1`);
  let edge = 0;
  for (const [verdict, weight] of VERDICT_WEIGHTS) {
    edge += weight;
    if (u < edge) return verdict;
  }
  return VERDICT_WEIGHTS.at(-1)![0];
}

export type CastingState = 'writing' | 'voicing' | 'ready' | 'failed';

export interface TalentCasting {
  readonly songId: string;
  readonly title: string;
  readonly singerName: string;
  /** The singer's avatar, and the rapper's (null when the performance has no rap, or the casting was not submitted
   *  from 1 in 360): the live player is asked for them. */
  readonly avatarId: string;
  readonly rapperId: string | null;
  readonly state: CastingState;
  /** What is being done now (writing, voicing). */
  readonly step?: string;
  /** How far the script (writing) or the soundtrack (voicing) is, 0 to 100. */
  readonly percent?: number;
  /** Why it failed. */
  readonly message?: string;
  /** The live player can start the show: the performance is made (a casting submitted since the performance is made
   *  at submit: its castingPerformance task is done, whatever the judges' part is doing), or, for an older casting, its
   *  soundtrack is ready. */
  readonly playable: boolean;
  readonly updatedAt: string;
}

const latestOf = (a: string, b: string) => (a > b ? a : b);
const stamp = (t: TaskRow) => latestOf(t.startedAt, t.finishedAt ?? '');

/** The script's progress: its steps done. A stage casting has the single 'judges' step (the whole script is one call); an
 *  old show casting has the plan, backstage, then each moment the plan names. */
function writing(script: TaskRow): { step?: string; percent: number } {
  const steps = script.steps;
  if (steps.length === 0) return { percent: 0 };
  const done = steps.filter((s) => s.state === 'done').length;
  const now = steps.find((s) => s.state === 'running') ?? steps.find((s) => s.state !== 'done');
  return { ...(now ? { step: now.label } : {}), percent: Math.round((100 * done) / steps.length) };
}

/** The soundtrack's progress: each of the script's lines spoken, then the song's export and the mix. */
function voicing(script: TaskRow, soundtrack: TaskRow): { step: string; percent: number } {
  const lines = scriptScenes(storedCastingScript(script.result)).reduce((n, s) => n + s.lines.length, 0);
  const own = (id: string): TaskStep | undefined => soundtrack.steps.find((s) => s.id === id);
  const spoken = Math.min(lines, soundtrack.steps.filter((s) => s.id !== 'export' && s.id !== 'mix' && s.state === 'done').length);
  const exp = own('export');
  const mix = own('mix');
  const done = spoken + (exp?.state === 'done' ? 1 : 0) + (mix?.state === 'done' ? 1 : 0);
  const step = mix?.state === 'running' ? mix.label : exp?.state === 'running' ? exp.label : `Speaking line ${Math.min(lines, spoken + 1)} of ${lines}`;
  return { step, percent: Math.round((100 * done) / (lines + 2)) };
}

/**
 * The owner's castings, newest first, one per song: the song's latest casting script and the soundtrack made from it.
 * `tasks` are the owner's tasks (store.listTasks), each with its project's title.
 */
export function talentCastings(tasks: readonly (TaskRow & { readonly title: string })[]): TalentCasting[] {
  const byNewest = [...tasks].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const soundtracks = byNewest.filter((t) => t.kind === 'castingSoundtrack');
  const performances = new Map(byNewest.filter((t) => t.kind === 'castingPerformance').map((t) => [t.id, t]));
  const seen = new Set<string>();
  const out: TalentCasting[] = [];
  for (const script of byNewest) {
    if (script.kind !== 'castingScript' || script.songId === null || seen.has(script.songId)) continue;
    const songId = script.songId;
    seen.add(songId);
    const o = castingOptionsOf(script);
    const base = { songId, title: script.title, singerName: o.singerName, avatarId: o.avatarId, rapperId: o.rapperId ?? null };
    const soundtrack = soundtracks.find((t) => soundtrackScriptId(t) === script.id);
    const updatedAt = soundtrack ? latestOf(stamp(script), stamp(soundtrack)) : stamp(script);
    const performance = o.performanceTaskId === undefined ? undefined : performances.get(o.performanceTaskId);
    if (o.performanceTaskId !== undefined && !performance) throw new Error(`casting script ${script.id} names the performance task ${o.performanceTaskId}, which is gone`);
    if (performance && performance.state !== 'running' && performance.state !== 'done' && performance.state !== 'failed') {
      throw new Error(`casting performance ${performance.id} is ${performance.state}, which a casting performance never is`);
    }
    const playable = performance ? performance.state === 'done' : soundtrack?.state === 'done';
    if (performance?.state === 'failed' && script.state !== 'failed') {
      out.push({ ...base, state: 'failed', message: performance.message ?? 'The casting performance failed without saying why.', playable: false, updatedAt: latestOf(updatedAt, stamp(performance)) });
      continue;
    }
    if (script.state === 'running') {
      out.push({ ...base, state: 'writing', ...writing(script), playable, updatedAt });
    } else if (script.state === 'failed') {
      out.push({ ...base, state: 'failed', message: script.message ?? 'The casting script failed without saying why.', playable: false, updatedAt });
    } else if (script.state !== 'done') {
      throw new Error(`casting script ${script.id} is ${script.state}, which a casting script never is`);
    } else if (soundtrack?.state === 'running') {
      out.push({ ...base, state: 'voicing', ...voicing(script, soundtrack), playable, updatedAt });
    } else if (soundtrack?.state === 'done') {
      out.push({ ...base, state: 'ready', playable, updatedAt });
    } else if (soundtrack?.state === 'failed') {
      out.push({ ...base, state: 'failed', message: soundtrack.message ?? 'The casting soundtrack failed without saying why.', playable: false, updatedAt });
    } else if (soundtrack) {
      throw new Error(`casting soundtrack ${soundtrack.id} is ${soundtrack.state}, which a casting soundtrack never is`);
    } else if (script.message?.startsWith(CASTING_SOUNDTRACK_NOT_STARTED)) {
      out.push({ ...base, state: 'failed', message: script.message, playable: false, updatedAt });
    } else if (o.thenSoundtrack) {
      throw new Error(`casting script ${script.id} is written and its soundtrack should have started, but there is none`);
    } else {
      // A script an admin wrote without its soundtrack (yet): the song's casting is its latest finished soundtrack's.
      const ready = soundtracks.find((t) => t.songId === songId && t.state === 'done');
      if (!ready) continue;
      const made = byNewest.find((t) => t.id === soundtrackScriptId(ready));
      if (!made) throw new Error(`casting soundtrack ${ready.id} was made from a script that is gone`);
      const mo = castingOptionsOf(made);
      out.push({ ...base, singerName: mo.singerName, avatarId: mo.avatarId, rapperId: mo.rapperId ?? null, state: 'ready', playable: true, updatedAt: stamp(ready) });
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
