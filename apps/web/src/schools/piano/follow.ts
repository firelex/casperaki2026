// Following a child at the keyboard (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "Following
// along"): the score does not run on a clock; the place moves on when the expected key is played, at the child's pace.
// Robust to small children: a restarted bar is followed back, a key struck again or a key pressed along with the right
// one is ignored, a skipped note is let go when the child plays on, and a wrong note keeps the place.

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
  /** The key of the step played last (struck again straight after, it is ignored). */
  readonly lastPitch?: number
  /** A chord step's keys heard so far. */
  readonly partial: readonly number[]
}

export type FollowEvent =
  | { kind: 'right'; step: number }
  | { kind: 'wrong'; step: number; played: number }
  | { kind: 'restart'; to: number }
  | { kind: 'skip'; from: number; to: number }
  | { kind: 'ignored' }
  | { kind: 'done' }

export const START: FollowState = { at: 0, done: false, missesHere: 0, partial: [] }

/** How many steps ahead a played key may be and still count as the child having skipped the ones between. */
const LOOK_AHEAD = 2
const EPS = 1e-6

export function expectedSteps(notes: readonly SchoolNote[], meter: 3 | 4): Expected[] {
  const byStart = new Map<number, number[]>()
  for (const n of notes) {
    const key = Math.round(n.start / EPS) * EPS
    const list = byStart.get(key) ?? []
    if (!byStart.has(key)) byStart.set(key, list)
    if (!list.includes(n.pitch)) list.push(n.pitch)
  }
  return [...byStart.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, pitches], index) => ({ index, pitches, start, bar: Math.floor(start / meter + EPS) + 1 }))
}

/** The state after `to` (a step whose first key was just played) has been reached. */
function reach(steps: readonly Expected[], to: number, played: number, held: ReadonlySet<number>): { state: FollowState; complete: boolean } {
  const step = steps[to]!
  const heard = step.pitches.filter((p) => p === played || held.has(p))
  if (heard.length < step.pitches.length) return { state: { at: to, done: false, missesHere: 0, partial: heard }, complete: false }
  const at = to + 1
  return { state: { at, done: at >= steps.length, missesHere: 0, lastPitch: played, partial: [] }, complete: true }
}

/** The steps a child may go back to: the start of the current bar, of the bar before, and of the piece, nearest first. */
function restartPoints(steps: readonly Expected[], at: number): number[] {
  const bar = steps[Math.min(at, steps.length - 1)]!.bar
  const firstOf = (b: number) => steps.findIndex((s) => s.bar === b)
  const points = [firstOf(bar), firstOf(bar - 1), 0].filter((i) => i >= 0 && i < at)
  return [...new Set(points)]
}

export function follow(steps: readonly Expected[], s: FollowState, played: number, held: ReadonlySet<number>): { state: FollowState; event: FollowEvent } {
  if (steps.length === 0) throw new Error('follow: the score has no notes to follow')

  // After the end, only going back to the start counts (the child plays it again).
  if (s.done) {
    if (steps[0]!.pitches.includes(played)) {
      const r = reach(steps, 0, played, held)
      return { state: r.state, event: { kind: 'restart', to: 0 } }
    }
    return { state: s, event: { kind: 'ignored' } }
  }

  const cur = steps[s.at]!
  if (cur.pitches.includes(played)) {
    const r = reach(steps, s.at, played, new Set([...held, ...s.partial]))
    if (!r.complete) return { state: r.state, event: { kind: 'ignored' } }
    return { state: r.state, event: r.state.done ? { kind: 'done' } : { kind: 'right', step: s.at } }
  }

  // The key just played, struck again; or a key pressed along with the right one, which is held down (a small hand's
  // cluster). (Holding the previous key while striking a wrong one is still a wrong note: children who play legato
  // hold the previous key.)
  if (played === s.lastPitch) return { state: s, event: { kind: 'ignored' } }
  if (cur.pitches.some((p) => held.has(p))) return { state: s, event: { kind: 'ignored' } }

  // Back to the start of this bar, the bar before, or the piece.
  for (const to of restartPoints(steps, s.at)) {
    if (steps[to]!.pitches.includes(played)) {
      const r = reach(steps, to, played, held)
      return { state: r.state, event: { kind: 'restart', to } }
    }
  }

  // A note or two skipped: let them go.
  for (let k = 1; k <= LOOK_AHEAD && s.at + k < steps.length; k++) {
    const ahead = steps[s.at + k]!
    if (ahead.pitches.length === 1 && ahead.pitches[0] === played) {
      const r = reach(steps, s.at + k, played, held)
      return { state: r.state, event: r.state.done ? { kind: 'done' } : { kind: 'skip', from: s.at, to: s.at + k + 1 } }
    }
  }

  return { state: { ...s, missesHere: s.missesHere + 1 }, event: { kind: 'wrong', step: s.at, played } }
}
