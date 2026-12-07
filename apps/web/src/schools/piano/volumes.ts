import type { Volume } from './exercise'
import { VOLUME_1 } from './volume1'

/** The whole piano school, built on Ferdinand Beyer's Vorschule im Klavierspiel Op. 101
 *  (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md). Only volume 1 has items yet; volumes 2-8 show
 *  their shape. */
export const PIANO_SCHOOL: readonly Volume[] = [
  VOLUME_1,
  {
    number: 2,
    title: 'The Right Hand',
    topic: "The right hand in C position, C to G: Beyer's exercises for the right hand, his first theme with variations, and folk songs.",
    exercises: [],
  },
  {
    number: 3,
    title: 'The Left Hand',
    topic: "The left hand in C position below middle C, read on the bass staff: Beyer's exercises for the left hand and his second theme.",
    exercises: [],
  },
  {
    number: 4,
    title: 'Both Hands Together',
    topic: "Beyer's exercises for both hands, and the first pieces where both hands play at once.",
    exercises: [],
  },
  {
    number: 5,
    title: 'Further Afield',
    topic: 'Notes beyond the five-finger position: the hands reach up and down the staff.',
    exercises: [],
  },
  {
    number: 6,
    title: 'Quick Notes',
    topic: 'Eighth notes, in exercises and pieces for both hands.',
    exercises: [],
  },
  {
    number: 7,
    title: 'The Bass Clef',
    topic: 'The bass clef in full, and the treble and bass clefs side by side.',
    exercises: [],
  },
  {
    number: 8,
    title: 'First Recital',
    topic: 'Pieces in eighth notes for both hands, ending with a recital.',
    exercises: [],
  },
]
