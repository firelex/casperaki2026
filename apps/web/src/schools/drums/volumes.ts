import type { SchoolVolume } from '../school'
import type { DrumExercise } from './exercise'
import { VOLUME_1 } from './volume1'

/** The whole drum school. Only volume 1 has exercises yet; volumes 2-8 show their shape. */
export const DRUM_SCHOOL: readonly SchoolVolume<DrumExercise>[] = [
  VOLUME_1,
  { number: 2, title: 'Busy Feet', topic: 'The kick drum between the beats: new beats from the same hands.', exercises: [] },
  { number: 3, title: 'Open and Closed', topic: 'The left foot joins in: the hi-hat pedal and the open hi-hat.', exercises: [] },
  { number: 4, title: 'Quick Hands', topic: 'Sixteenth notes, single and double strokes, and the paradiddle.', exercises: [] },
  { number: 5, title: 'Fills', topic: 'Short and long ways round the kit, and landing back on the beat.', exercises: [] },
  { number: 6, title: 'Loud and Soft', topic: 'Accents, ghost notes and the side of the snare.', exercises: [] },
  { number: 7, title: 'Counting in Threes', topic: 'Triplets, the shuffle and the waltz.', exercises: [] },
  { number: 8, title: 'Round the World', topic: 'Funk, disco, reggae and samba, ending with a drum solo of your own.', exercises: [] },
]
