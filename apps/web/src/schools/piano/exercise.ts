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
}

export interface Exercise extends SchoolExercise {
  notes: readonly SchoolNote[]
  allowed: Allowed
  newThing: string
}

export type Volume = SchoolVolume<Exercise>
