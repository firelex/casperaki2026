import type { SchoolExercise, SchoolVolume } from '../school'

export type Hand = 'right' | 'left'

export interface SchoolNote {
  hand: Hand
  pitch: number
  /** Start, in beats from the beginning of the exercise. */
  start: number
  /** Length in beats. */
  length: number
  finger: 1 | 2 | 3 | 4 | 5
  syllable?: string
  /** A dynamic on a note applies from it onward. */
  dynamic?: 'p' | 'f'
}

export type Finger = SchoolNote['finger']

/** Where the hands sit: for each hand, the keys it may play and the finger on each. */
export interface Position {
  readonly right: Readonly<Record<number, Finger>>
  readonly left: Readonly<Record<number, Finger>>
}

/** Both thumbs share middle C: right hand C D E F G = fingers 1-5, left hand C B A G F = fingers 1-5. */
export const MIDDLE_C_POSITION: Position = {
  right: { 60: 1, 62: 2, 64: 3, 65: 4, 67: 5 },
  left: { 60: 1, 59: 2, 57: 3, 55: 4, 53: 5 },
}

/** What a volume's item is: a piece to play, a page that explains (Learn), a check-up, or a recital piece. */
export type ItemKind = 'piece' | 'learn' | 'checkup' | 'recital'

/** One task of a check-up: what is asked, and the notes that, heard from the keyboard, tick it. */
export interface CheckupTask {
  readonly say: string
  readonly notes: readonly SchoolNote[]
}

export interface Allowed {
  right: readonly number[]
  left: readonly number[]
  /** Allowed note lengths, in beats. */
  lengths: readonly number[]
  rests: boolean
  /** The time signatures learned so far (beats per bar); the exercise's meter must be one of them. */
  meters: readonly (3 | 4)[]
  dynamics: boolean
  leaps: boolean
  /** Black keys may be played (the pre-reading black-key tunes). */
  blackKeys: boolean
}

export interface Exercise extends SchoolExercise {
  notes: readonly SchoolNote[]
  allowed: Allowed
  newThing: string
  kind: ItemKind
  position: Position
  /** How the notes are shown: finger numbers over coloured keys (before staff reading), or the grand staff. */
  notation: 'fingers' | 'staff'
  /** What the parent reads out or shows, 1-3 short sentences. */
  parentNote: string
  /** What Casperaki says to the child, 1-2 short sentences. */
  childLine: string
  /** The drawing's file in /schools/piano/drawings/, set only once the owner approved it. */
  drawing?: string
  /** A Learn item's explanation, short paragraphs. */
  paragraphs?: readonly string[]
  /** A Learn item's keys lit on the keyboard. */
  keys?: readonly number[]
  /** A check-up's tasks. */
  tasks?: readonly CheckupTask[]
}

export type Volume = SchoolVolume<Exercise>
