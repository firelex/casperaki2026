import type { Volume } from './exercise'
import { VOLUME_1 } from './volume1'

/** The whole piano school. Only volume 1 has exercises yet; volumes 2-8 show their shape. */
export const PIANO_SCHOOL: readonly Volume[] = [
  VOLUME_1,
  {
    number: 2,
    title: 'Hands Together',
    topic: 'Both hands play at once around middle C: one hand holds long notes while the other plays the tune.',
    exercises: [],
  },
  {
    number: 3,
    title: 'The C Position',
    topic: 'The left hand moves down to the C below: both hands in C position, and tunes passed between them.',
    exercises: [],
  },
  {
    number: 4,
    title: 'Quick Notes',
    topic: 'Eighth notes in pairs, the upbeat, and the first tied notes.',
    exercises: [],
  },
  {
    number: 5,
    title: 'The G Position',
    topic: 'The hands move to new homes on G: new keys, the first hand moves, and songs that end on G.',
    exercises: [],
  },
  {
    number: 6,
    title: 'The First Black Key',
    topic: 'F sharp in the G position, then B flat: sharps, flats and naturals.',
    exercises: [],
  },
  {
    number: 7,
    title: 'Smooth and Short',
    topic: 'Legato and staccato, slurs, getting louder and softer, and stretching out of the five-finger position.',
    exercises: [],
  },
  {
    number: 8,
    title: 'The Little Minuet',
    topic: 'Phrasing in 3/4 with both hands together, ending with a simple two-hand minuet.',
    exercises: [],
  },
]
