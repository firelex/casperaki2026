// The piano school's tutor (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "The tutor's steps"): what
// it says or shows after each thing the follower hears. Quiet while the child plays well; when the child stays stuck on
// one note it steps up: say what happened, then show the key, then play it.

import type { Hand } from './exercise'
import type { FollowEvent } from './follow'
import type { Situation } from './lines'
import { noteName } from './lines'

/** The note the event is about: the one expected at that step. */
export interface StepInfo {
  readonly pitch: number
  readonly hand: Hand
  readonly finger: number
  /** The step is the last of a line of the score. */
  readonly endsLine: boolean
}

export interface TutorState {
  /** Right notes in a row since the start (or since the last wrong note). */
  readonly rightRun: number
  /** Still in the first run from the start of the piece, with nothing wrong yet. */
  readonly fromStart: boolean
  readonly saidGoodStart: boolean
  /** Wrong notes at the current step. */
  readonly missesHere: number
  /** The tutor showed or played a note during this playing. */
  readonly helped: boolean
}

export interface TutorAction {
  readonly say: Situation
  readonly slots?: Readonly<Record<string, string>>
  /** Light this key on the keyboard and its note in the score. */
  readonly highlight?: number
  /** Play this key for the child. */
  readonly playPitch?: number
}

export const START_TUTOR: TutorState = { rightRun: 0, fromStart: true, saidGoodStart: false, missesHere: 0, helped: false }

/** Right notes in a row from the start before the tutor says it is a good start. */
const GOOD_START_RUN = 4
const BLACK = new Set([1, 3, 6, 8, 10])
const isBlack = (pitch: number) => BLACK.has(((pitch % 12) + 12) % 12)

export function tutorStep(t: TutorState, ev: FollowEvent, info: StepInfo, handOf: (pitch: number) => Hand | undefined): { state: TutorState; action?: TutorAction } {
  const slots = { note: noteName(info.pitch), finger: String(info.finger), hand: info.hand }
  switch (ev.kind) {
    case 'right': {
      const run = t.rightRun + 1
      const state: TutorState = { ...t, rightRun: run, missesHere: 0 }
      if (t.fromStart && !t.saidGoodStart && run >= GOOD_START_RUN) return { state: { ...state, saidGoodStart: true }, action: { say: 'goodStart' } }
      if (info.endsLine) return { state, action: { say: 'lineDone' } }
      return { state }
    }
    case 'wrong': {
      const misses = t.missesHere + 1
      const state: TutorState = { ...t, rightRun: 0, fromStart: false, missesHere: misses }
      if (misses === 1) {
        const say: Situation =
          handOf(ev.played) !== undefined && handOf(ev.played) !== info.hand
            ? 'wrongHand'
            : isBlack(ev.played) && !isBlack(info.pitch)
              ? 'blackInsteadOfWhite'
              : ev.played > info.pitch
                ? 'wrongHigher'
                : 'wrongLower'
        return { state, action: { say, slots } }
      }
      if (misses === 2) return { state: { ...state, helped: true }, action: { say: 'show', slots, highlight: info.pitch } }
      return { state: { ...state, helped: true }, action: { say: 'playIt', slots, highlight: info.pitch, playPitch: info.pitch } }
    }
    case 'restart':
      return { state: { ...t, rightRun: 1, missesHere: 0 }, action: { say: 'restart' } }
    case 'skip':
      return { state: { ...t, missesHere: 0 } }
    case 'ignored':
      return { state: t }
    case 'done':
      return { state: { ...t, missesHere: 0 }, action: { say: t.helped ? 'pieceDoneWithHelp' : 'pieceDone' } }
  }
}
