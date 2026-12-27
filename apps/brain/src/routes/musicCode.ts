// Music programs (docs/music-code-studio.md): songs made from a Lua program in the music library's language.
//
//   GET  /api/music-code/sounds  -> { instruments, kits, common }
//     the studio's sounds a program can name: library sounds ("studio.<name>"), drum kits ("studio.kit.<name>")
//     and the library sound behind each common name (bass, keys, ...).
//   POST /api/music-code/songs   { piece, style, key, code, title? } -> 201 { id, song, hash, project, report }
//     the notes a program made (run in the page's Web Worker) as a new song, saved as one of the user's projects;
//     report: { kept, lost }, what the song holds of the program and what it could not keep. 400 with a message for
//     a piece no song can be made from (two drum kits, a metre songs do not have, ...).
import { Router } from 'express';
import { z } from 'zod';

import { SongGenreSchema } from '@casperaki/song-schema';
import { MAX_PIECE_NOTES, MAX_SONG_BARS, MUSIC_DRUMS, type MusicPiece } from '@casperaki/song-script';

import { MusicSongError, songFromPiece } from '../musicCode/songFromPiece.js';
import { studioLibrary } from '../musicCode/studioSounds.js';
import type { SongsRouterDeps } from './songs.js';
import { generateProject, ownerOf, projectJsonOf } from './songs.js';

const Num = z.number().finite();
const OptNum = Num.nullable();

const PieceSchema = z
  .object({
    bpm: Num.min(20).max(300),
    tempoUnset: z.boolean(),
    beatsPerBar: z.number().int().min(1).max(8),
    bars: z.number().int().min(1).max(MAX_SONG_BARS),
    arrangement: z
      .object({ repeat: z.boolean(), sections: z.array(z.object({ name: z.string(), bars: z.number().int().min(1) }).strict()).min(1) })
      .strict()
      .nullable(),
    loops: z.array(z.string().min(1)),
    notes: z
      .array(
        z
          .object({
            loop: z.string().min(1),
            bar: z.number().int().min(1),
            tick: z.number().int().min(0),
            length: z.number().int().min(1),
            kind: z.enum(['note', 'drum']),
            asked: z.string().min(1),
            sound: z.string().min(1),
            pitch: z.number().int().min(0).max(127).nullable(),
            kit: z.string().min(1).nullable(),
            volume: Num.min(0).max(2),
            settings: z.number().int().min(0),
          })
          .strict()
          .refine((n) => (n.kind === 'note') === (n.pitch !== null), 'a note has a pitch and a drum has none')
          .refine((n) => n.kind === 'note' || (MUSIC_DRUMS as readonly string[]).includes(n.sound), 'a drum is one of the music library\'s drums'),
      )
      .max(MAX_PIECE_NOTES),
    settings: z.array(
      z.object({ attack: OptNum, release: OptNum, pan: OptNum, cutoff: OptNum, reverb: OptNum, echo: OptNum, chorus: OptNum, echoTime: OptNum }).strict(),
    ),
    reports: z.array(z.string()),
    seed: z.number().int().min(0).max(32767),
    drawsPictures: z.boolean(),
  })
  .strict();

const MakeBodySchema = z
  .object({
    piece: PieceSchema,
    style: SongGenreSchema,
    key: z.string().min(1).max(8),
    /** The program's text (kept in the song so it can be made again). */
    code: z.string().min(1).max(200_000),
    title: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export function createMusicCodeRouter({ store, renders, now, onPlaceholderTitle, artwork }: SongsRouterDeps): Router {
  const router = Router();
  const clock = now ?? (() => new Date().toISOString());

  router.get('/api/music-code/sounds', (_req, res) => {
    res.json(studioLibrary().sounds);
  });

  router.post('/api/music-code/songs', async (req, res) => {
    const parsed = MakeBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid_body', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    const { piece, style, key, code, title } = parsed.data;
    let made: ReturnType<typeof songFromPiece>;
    try {
      made = songFromPiece(piece as MusicPiece, { style, key, code });
    } catch (err) {
      if (err instanceof MusicSongError) return res.status(400).json({ error: 'cannot_make_song', message: err.message });
      throw err;
    }
    const owner = ownerOf(req);
    const project = await generateProject(
      { store, clock, ...(onPlaceholderTitle ? { onPlaceholderTitle } : {}), ...(artwork ? { artwork } : {}) },
      owner,
      { genre: style, key, bpm: made.song.bpm, seed: piece.seed },
      title,
      made.song,
    );
    return res.status(201).json({ id: project.id, song: project.song, hash: project.hash, project: projectJsonOf(store, owner, project.id, renders), report: made.report });
  });

  return router;
}
