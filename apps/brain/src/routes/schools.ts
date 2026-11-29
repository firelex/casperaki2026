// The schools (piano school): an exercise's notes as a song the playback engine can play.
//
//   POST /api/schools/piano-exercise  { bpm, meter (3 | 4), notes: [{ pitch, start, length, dynamic? }] }
//     -> { song, pianoName }   one track, the concert grand, p/f as note velocity

import { Router } from 'express';
import { z } from 'zod';

import { MAX_EXERCISE_BEATS, pianoExerciseSong, TrackEditError } from '@casperaki/arrangement';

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

export function createSchoolsRouter(): Router {
  const router = Router();
  router.post('/api/schools/piano-exercise', (req, res) => {
    const body = PianoExerciseBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    try {
      const out = pianoExerciseSong(body.data);
      return res.json({ song: out.song, pianoName: out.pianoName });
    } catch (err) {
      if (err instanceof TrackEditError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });
  return router;
}
