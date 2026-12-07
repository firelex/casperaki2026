// Following a child at the keyboard (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "Following
// along"): the score does not run on a clock; the place moves on when the expected key is played, at the child's pace.
// Robust to small children:
// - a key bounced (struck again within a moment) or pressed in the same instant as another (a small hand's cluster) is
//   ignored;
// - going back to the start of the piece or of an earlier bar, or skipping a note or two, is recognised once the next
//   note confirms it (one note alone is held back, neither followed nor corrected);
// - anything else is a wrong note, and the place stays.

import type { SchoolNote } from './exercise'

/** One step of the score: the notes that start together (one key, or a chord across the hands). */
export interface Expected {
  readonly index: number
  readonly pitches: readonly number[]
  /** The bar it is in, from 1. */
  readonly bar: number
  /** Its start in beats. */
  readonly start: number
}

export interface FollowState {
  /** The next step to play. */
  readonly at: number
  readonly done: boolean
  /** Wrong notes at this step so far. */
  readonly missesHere: number
  /** The key of the step played last. */
  readonly lastPitch?: number
  /** When the last key was struck (ms). */
  readonly lastOnAt: number
  /** A chord step's keys heard so far. */
  readonly partial: readonly number[]
  /** A key that may begin a restart or a skip, waiting for the next key to confirm it. */
  readonly pending?: number
  /** A key whose restart or skip was not confirmed: it is not held back again until the child plays a right note. */
  readonly refused?: number
}

export type FollowEvent =
  | { kind: 'right'; step: number }
  | { kind: 'wrong'; step: number; played: number }
  | { kind: 'restart'; to: number }
  | { kind: 'skip'; from: number; to: number }
  | { kind: 'ignored' }
  | { kind: 'done' }

export const START: FollowState = { at: 0, done: false, missesHere: 0, lastOnAt: -Infinity, partial: [] }

/** Keys struck closer together than this are one cluster (ms). */
export const CLUSTER_MS = 50
/** The same key struck again within this is a bounce (ms). */
export const BOUNCE_MS = 300
/** How many steps ahead a key may be and still count as the child having skipped the ones between. */
const LOOK_AHEAD = 2
const EPS = 1e-6

export function expectedSteps(notes: readonly SchoolNote[], meter: 3 | 4): Expected[] {
  const byStart = new Map<number, number[]>()
  for (const n of notes) {
    const key = Math.round(n.start / EPS) * EPS
    let list = byStart.get(key)
    if (!list) byStart.set(key, (list = []))
    if (!list.includes(n.pitch)) list.push(n.pitch)
  }
  return [...byStart.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, pitches], index) => ({ index, pitches, start, bar: Math.floor(start / meter + EPS) + 1 }))
}

/** Where a child may jump to, best first: the start of the piece, a note or two ahead, then earlier bar starts, nearest
 *  first. Never the step just played (playing it again is not a restart). */
function jumpPoints(steps: readonly Expected[], at: number): number[] {
  const barStarts = steps.filter((s, i) => i === 0 || steps[i - 1]!.bar !== s.bar).map((s) => s.index)
  const behind = barStarts.filter((i) => i <= at - 2).reverse()
  const ahead = Array.from({ length: LOOK_AHEAD }, (_, k) => at + 1 + k).filter((i) => i < steps.length)
  return [...new Set([...(at >= 2 ? [0] : []), ...ahead, ...behind])]
}

/** The event for a jump confirmed at step `c` (and the one after it): back is a restart, ahead is a skip. */
function jumped(steps: readonly Expected[], at: number, c: number, played: number, time: number): { state: FollowState; event: FollowEvent } {
  const to = c + 2
  const state: FollowState = { at: to, done: to >= steps.length, missesHere: 0, lastPitch: played, lastOnAt: time, partial: [] }
  return { state, event: state.done ? { kind: 'done' } : c < at ? { kind: 'restart', to: c } : { kind: 'skip', from: at, to } }
}

const single = (s: Expected | undefined, pitch: number | undefined) => s !== undefined && s.pitches.length === 1 && s.pitches[0] === pitch

export function follow(steps: readonly Expected[], s: FollowState, played: number, held: ReadonlySet<number>, time: number): { state: FollowState; event: FollowEvent } {
  if (steps.length === 0) throw new Error('follow: the score has no notes to follow')
  const struck = { ...s, lastOnAt: time }

  // After the end, only going back to the start counts (the child plays it again).
  if (s.done) {
    if (!steps[0]!.pitches.includes(played)) return { state: struck, event: { kind: 'ignored' } }
    return { state: follow(steps, START, played, held, time).state, event: { kind: 'restart', to: 0 } }
  }

  // The key expected (or one key of the chord expected).
  const cur = steps[s.at]!
  if (cur.pitches.includes(played)) {
    const heard = cur.pitches.filter((p) => p === played || held.has(p) || s.partial.includes(p))
    if (heard.length < cur.pitches.length) return { state: { ...struck, partial: heard, pending: undefined }, event: { kind: 'ignored' } }
    const at = s.at + 1
    const state: FollowState = { at, done: at >= steps.length, missesHere: 0, lastPitch: played, lastOnAt: time, partial: [] }
    return { state, event: state.done ? { kind: 'done' } : { kind: 'right', step: s.at } }
  }

  // A cluster (struck in the same instant as the key before), or a bounce on the key just played.
  if (time - s.lastOnAt < CLUSTER_MS) return { state: struck, event: { kind: 'ignored' } }
  if (played === s.lastPitch && time - s.lastOnAt < BOUNCE_MS) return { state: struck, event: { kind: 'ignored' } }

  // A key held back as a possible restart or skip: confirmed when this key follows it in the score.
  if (s.pending !== undefined) {
    for (const c of jumpPoints(steps, s.at)) {
      if (single(steps[c], s.pending) && single(steps[c + 1], played)) return jumped(steps, s.at, c, played, time)
    }
    // Not confirmed: the held-back key was a wrong note; this one is judged afresh (and is not held back again if it is
    // the same key).
    const base: FollowState = { ...struck, pending: undefined, refused: s.pending, missesHere: s.missesHere + 1 }
    const fresh = follow(steps, { ...base, lastOnAt: -Infinity }, played, held, time)
    const state = { ...fresh.state, lastOnAt: time }
    if (fresh.event.kind === 'ignored') return { state, event: { kind: 'wrong', step: s.at, played: s.pending } }
    return { state, event: fresh.event }
  }

  // A restart whose first key happened to be the right one: the key just played and this one begin the piece or an
  // earlier bar.
  if (s.lastPitch !== undefined && s.pending === undefined) {
    for (const c of jumpPoints(steps, s.at - 1)) {
      if (c < s.at - 1 && single(steps[c], s.lastPitch) && single(steps[c + 1], played)) return jumped(steps, s.at, c, played, time)
    }
  }

  // A key that may begin a restart or a skip is held back for the next key (not the key just played, which is a child
  // stuck on it, and not a key already refused).
  if (played !== s.lastPitch && played !== s.refused && jumpPoints(steps, s.at).some((c) => single(steps[c], played))) {
    return { state: { ...struck, pending: played }, event: { kind: 'ignored' } }
  }

  return { state: { ...struck, missesHere: s.missesHere + 1 }, event: { kind: 'wrong', step: s.at, played } }
}
