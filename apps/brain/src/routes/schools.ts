// The schools (piano, drums): an exercise's notes as a song the playback engine can play.
//
//   POST /api/schools/piano-exercise  { bpm, meter (3 | 4), notes: [{ pitch, start, length, dynamic? }] }
//     -> { song, pianoName }   one track, the concert grand, p/f as note velocity
//   POST /api/schools/drum-exercise   { bpm, bars, hits: [{ pitch, start }] }
//     -> { song }               one track, an acoustic drum kit
//   GET  /api/schools/production/songs/:id
//     -> { song }               a lesson song of the Music Production school (data/school-songs)

import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { drumExerciseSong, MAX_DRUM_EXERCISE_BARS, MAX_EXERCISE_BEATS, pianoExerciseSong, TrackEditError } from '@casperaki/arrangement';

import { lessonSong, lessonSongIds } from '../schools/lessonSongs.js';

const PianoExerciseBody = z
  .object({
    bpm: z.number(),
    meter: z.union([z.literal(3), z.literal(4)]),
    notes: z.array(
      z
        .object({
          pitch: z.number().int(),
          start: z.number().max(MAX_EXERCISE_BEATS, `an exercise is at most ${MAX_EXERCISE_BEATS / 4} bars`),
          length: z.number().max(MAX_EXERCISE_BEATS, `an exercise is at most ${MAX_EXERCISE_BEATS / 4} bars`),
          dynamic: z.enum(['p', 'f']).optional(),
        })
        .strict(),
    ),
  })
  .strict();

const DrumExerciseBody = z
  .object({
    bpm: z.number(),
    bars: z.number().int().min(1).max(MAX_DRUM_EXERCISE_BARS),
    hits: z.array(z.object({ pitch: z.number().int(), start: z.number().min(0) }).strict()),
  })
  .strict();

/** Answers with what `make` makes of the request's body; a body that is wrong or cannot be played is refused, named. */
function exerciseRoute<T>(schema: z.ZodType<T>, make: (body: T) => object): RequestHandler {
  return (req, res) => {
    const body = schema.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    try {
      return res.json(make(body.data));
    } catch (err) {
      if (err instanceof TrackEditError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  };
}

export function createSchoolsRouter(dataDir: string): Router {
  const router = Router();
  router.post('/api/schools/piano-exercise', exerciseRoute(PianoExerciseBody, pianoExerciseSong));
  router.post('/api/schools/drum-exercise', exerciseRoute(DrumExerciseBody, (body) => ({ song: drumExerciseSong(body) })));
  // The lesson songs of the Music Production school (the /api session gate applies).
  router.get('/api/schools/production/songs/:id', (req, res) => {
    const id = req.params.id!;
    if (!lessonSongIds(dataDir).includes(id)) return res.status(404).json({ error: 'unknown_song', message: `unknown lesson song "${id}"` });
    return res.json({ song: lessonSong(dataDir, id) });
  });
  return router;
}
