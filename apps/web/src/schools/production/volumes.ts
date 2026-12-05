import type { SchoolVolume } from '../school';
import type { ProductionLesson } from './lesson';
import { LISTENING_AND_BALANCE } from './volume1';

/** The whole production school. Volumes without lessons show as "Coming soon". */
export const PRODUCTION_SCHOOL: readonly SchoolVolume<ProductionLesson>[] = [
  { number: 1, title: 'Listening and Balance', topic: 'What each part of a song does, and how to balance them with the faders.', exercises: LISTENING_AND_BALANCE },
  { number: 2, title: 'Space', topic: 'Panning and reverb: where each sound sits, near or far, left or right.', exercises: [] },
  { number: 3, title: 'Tone', topic: 'Equalising: making room for each sound by turning its low, middle and high up or down.', exercises: [] },
  { number: 4, title: 'Punch', topic: 'Compression: keeping loud and quiet parts even, and making drums hit.', exercises: [] },
  { number: 5, title: 'Building a Song', topic: 'Arranging the parts: what comes in when, and how sections build and release.', exercises: [] },
  { number: 6, title: 'Vocals', topic: 'Mixing a voice so every word is clear and it sits in the song.', exercises: [] },
  { number: 7, title: 'Mastering', topic: 'The last polish: overall loudness and tone so the song sounds right everywhere.', exercises: [] },
  { number: 8, title: 'Your Own Mix', topic: 'Everything together: mix a whole song from the first fader to the finished master.', exercises: [] },
];
