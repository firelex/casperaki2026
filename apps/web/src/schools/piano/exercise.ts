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

export interface Exercise {
  number: number
  title: string
  teaches: string
  meter: 3 | 4
  bpm: number
  bars: number
  notes: readonly SchoolNote[]
  allowed: Allowed
  newThing: string
  /** Credit for a public-domain melody the exercise uses on purpose, e.g. "Traditional (France)". */
  source?: string
}

export interface Volume {
  number: number
  title: string
  topic: string
  exercises: readonly Exercise[]
}
