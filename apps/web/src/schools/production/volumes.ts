import type { SchoolVolume } from '../school';
import type { ProductionLesson } from './lesson';
import { LISTENING_AND_BALANCE } from './volume1';
import { TONE } from './volume2';
import { SPACE } from './volume3';
import { SQUASH_AND_CRUNCH } from './volume4';
import { BUILDING_A_SONG } from './volume5';
import { VOCALS } from './volume6';
import { MASTERING } from './volume7';
import { YOUR_OWN_MIX } from './volume8';

/**
 * The whole production school, in the order of the Learn book "Music Production" (src/pages/make/books/content/
 * music-production): balance (its chapter 3), tone (5), space (6), compression and distortion (7), arranging (1 and 8),
 * the voice (3, 5, 6 and 7 together), mastering (8), then everything at once. Changed from the first plan (2 Space,
 * 3 Tone, 4 Punch) so that the school practises what the book has just explained, in its order and words: the book
 * teaches EQ before reverb, and its space chapter builds on the treble cut. Space is reverb and echo only for now:
 * left, right and centre (the book's chapter 4) waits for panning in the engine. "Punch" became "Squash and Crunch",
 * the book's compression and distortion.
 */
export const PRODUCTION_SCHOOL: readonly SchoolVolume<ProductionLesson>[] = [
  { number: 1, title: 'Listening and Balance', topic: 'What each part of a song does, and how to balance them with the faders.', exercises: LISTENING_AND_BALANCE },
  { number: 2, title: 'Tone', topic: 'EQ: turning each sound’s lows, mids and highs up or down, and cutting what a part does not need.', exercises: TONE },
  { number: 3, title: 'Space', topic: 'Reverb and echo: putting each sound in a room, near or far.', exercises: SPACE },
  { number: 4, title: 'Squash and Crunch', topic: 'Compression and distortion: evening out loud and quiet, and roughening a sound on purpose.', exercises: SQUASH_AND_CRUNCH },
  { number: 5, title: 'Building a Song', topic: 'Arranging the parts: what comes in when, and how sections build and take turns.', exercises: BUILDING_A_SONG },
  { number: 6, title: 'Vocals', topic: 'Mixing a voice so every word is clear and it sits in the song.', exercises: VOCALS },
  { number: 7, title: 'Mastering', topic: 'The last polish: glue and loudness for the whole song, without squashing the life out of it.', exercises: MASTERING },
  { number: 8, title: 'Your Own Mix', topic: 'Everything together: mix a whole song from the first fader to the finished master.', exercises: YOUR_OWN_MIX },
];
