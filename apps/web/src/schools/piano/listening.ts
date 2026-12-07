// Listening to the child play one item (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "Listening and
// tutoring"): each key heard goes to the follower, then to the tutor; a check-up's tasks are ticked as their notes are
// played. Pure: the page keeps the model and acts on what comes back (words, a lit key, a note played).

import type { Exercise, Hand } from './exercise'
import { expectedSteps, follow, START, type Expected, type FollowState } from './follow'
import { START_TUTOR, tutorStep, type TutorAction, type TutorState } from './tutor'

export interface ListenModel {
  readonly exercise: Exercise
  readonly steps: readonly Expected[]
  readonly follow: FollowState
  readonly tutor: TutorState
  /** A check-up's tasks heard so far. */
  readonly ticks: readonly boolean[]
  /** The last step of each check-up task. */
  readonly taskEnds: readonly number[]
}

/** Bars on one line of the score: the end of a line is a moment for praise. */
const BARS_PER_LINE = 4

/** The hand a key belongs to in the item's position, or undefined when both hands have it (middle C) or neither. */
export function handOfIn(e: Exercise, pitch: number): Hand | undefined {
  const r = e.position.right[pitch] !== undefined
  const l = e.position.left[pitch] !== undefined
  return r && !l ? 'right' : l && !r ? 'left' : undefined
}

export function newListen(e: Exercise): ListenModel {
  if (e.notes.length === 0) throw new Error(`newListen: item ${e.number} has nothing to play`)
  const steps = expectedSteps(e.notes, e.meter)
  const taskEnds = (e.tasks ?? []).map((t) => {
    const last = Math.max(...t.notes.map((n) => n.start))
    const i = steps.findIndex((s) => Math.abs(s.start - last) < 1e-6)
    if (i < 0) throw new Error(`newListen: a task of item ${e.number} ("${t.say}") has notes that are not in the item`)
    return i
  })
  return { exercise: e, steps, follow: START, tutor: START_TUTOR, ticks: taskEnds.map(() => false), taskEnds }
}

/** The beat of the next note to play (the score and the hands show it), or undefined once the end is reached. */
export function beatOf(m: ListenModel): number | undefined {
  return m.follow.done ? undefined : m.steps[m.follow.at]!.start
}

/** A key the child played at `time` (ms): the new model, what the tutor says or does, and the check-up task it ticked. */
/** What hearing a key gives: the new model, what the tutor says or does, the check-up task it ticked, and whether the
 *  child is back on track with nothing new to say (the last correction can go). */
export interface Heard {
  readonly model: ListenModel
  readonly action?: TutorAction
  readonly ticked?: number
  readonly settled: boolean
}

export function hear(m: ListenModel, pitch: number, held: ReadonlySet<number>, time: number): Heard {
  const was = m.follow.at
  const f = follow(m.steps, m.follow, pitch, held, time)
  // The note the event is about: the one expected before this key (for a wrong note, the one still expected).
  const about = f.event.kind === 'wrong' ? f.event.step : Math.min(was, m.steps.length - 1)
  const step = m.steps[about]!
  const note = m.exercise.notes.find((n) => Math.abs(n.start - step.start) < 1e-6 && step.pitches.includes(n.pitch))!
  const bar = step.bar
  const lastOfBar = about === m.steps.length - 1 || m.steps[about + 1]!.bar !== bar
  const t = tutorStep(m.tutor, f.event, { pitch: note.pitch, hand: note.hand, finger: note.finger, endsLine: lastOfBar && bar % BARS_PER_LINE === 0 }, (p) => handOfIn(m.exercise, p))

  // A check-up task is ticked when the follower moves past its last note.
  let ticked: number | undefined
  const ticks = [...m.ticks]
  m.taskEnds.forEach((end, i) => {
    if (!ticks[i] && was <= end && (f.state.at > end || f.state.done) && (f.event.kind === 'right' || f.event.kind === 'done' || f.event.kind === 'skip')) {
      ticks[i] = true
      ticked = i
    }
  })
  const model: ListenModel = { ...m, follow: f.state, tutor: t.state, ticks }
  // On a check-up, a tick is praised as a tick (the end of a task is not "the end of a line").
  const action = ticked !== undefined && f.event.kind !== 'done' ? { say: 'checkupTick' as const } : t.action
  const onTrack = f.event.kind === 'right' || f.event.kind === 'skip' || f.event.kind === 'restart'
  return { model, ...(action ? { action } : {}), ...(ticked !== undefined ? { ticked } : {}), settled: onTrack && action === undefined }
}

/** The same item from the start again ("Again"). */
export function again(m: ListenModel): ListenModel {
  return newListen(m.exercise)
}

/** Naming notes (a key played without Start listening, owner 2026-12-07): the beat of the piece's note with that key,
 *  the first after the one lit last (`after`), else the first; undefined when the piece has no such key. */
export function namedBeat(notes: readonly { pitch: number; start: number }[], pitch: number, after: number | undefined): number | undefined {
  const starts = notes
    .filter((n) => n.pitch === pitch)
    .map((n) => n.start)
    .sort((a, b) => a - b)
  if (starts.length === 0) return undefined
  return (after === undefined ? undefined : starts.find((s) => s > after + 1e-6)) ?? starts[0]
}
