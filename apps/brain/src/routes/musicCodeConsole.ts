// Music programs from Casperaki 64's console (docs/music-code-studio.md section 8; casperaki64 docs/music-code.md
// step 6): a program that says music.use("studio") is made into a Casperaki song exactly as "Make song" makes one
// (the same runner, runMusicProgram, and the same song maker, songFromPiece), the song is rendered with the studio's
// instruments, and the console gets the audio. Nothing is saved: the song is not one of anybody's projects.
//
//   POST /api/music-code/console/play   { code, seed, style, key, bars }
//     -> 200 { audio (MP3, base64), seconds, bpm, bars, report: { kept, lost }, output }
//     -> 400 { error: 'program_error', kind, line, message, output }   the program stopped with a mistake
//     -> 400 { error: 'cannot_make_song' | 'too_long', message }        no song (or too long a one) can be made of it
//     -> 504 { error: 'render_timeout', message }                       making the sound took longer than allowed
//
// Who may call it (decision D8): not a browser. Only casperaki code's own server, which forwards a signed-in child's
// request from the console, sending the key both servers keep outside git (X-Casperaki64-Key, the brain's
// BRAIN_CONSOLE_KEY) and the child's login (X-Casperaki64-Login, for the log). The route sits before the session
// check: a console child has no Casperaki account, and the sounds are not private.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Router, type Request } from 'express';
import { z } from 'zod';

import { canonicalStringifySong, SongGenreSchema } from '@casperaki/song-schema';
import { MAX_SONG_BARS, MUSIC_LIMITS, runMusicProgram } from '@casperaki/song-script';

import { MusicSongError, songFromPiece } from '../musicCode/songFromPiece.js';
import { studioLibrary } from '../musicCode/studioSounds.js';
import { RenderStopped } from '../render/renderService.js';

/** The longest song the console may ask for, in seconds of music: rendering takes about a fifth of that (docs/66),
 *  and the child waits for it. */
export const CONSOLE_MAX_SECONDS = 180;

export const CONSOLE_KEY_HEADER = 'x-casperaki64-key';
export const CONSOLE_LOGIN_HEADER = 'x-casperaki64-login';

/** What renders a console song (the RenderService; a stand-in in tests). */
export interface ConsoleSongRenderer {
  renderConsoleSong(dir: string, canonical: string, deadlineMs: number, signal: AbortSignal): Promise<string>;
}

export interface MusicCodeConsoleDeps {
  /** BRAIN_CONSOLE_KEY: the key casperaki code's server sends. Unset: the route answers 503. */
  readonly key: string | undefined;
  /** The renderer, asked for at each request (the router is mounted before the brain makes its render service);
   *  undefined when the brain cannot render (no CASPERAKI_SAMPLE_LIBRARY_ROOT): the route answers 503. */
  readonly renders: () => ConsoleSongRenderer | undefined;
  /** Each console song is made in a folder of its own below this one; it is removed once the audio is sent. */
  readonly scratchDir: string;
  /** BRAIN_CONSOLE_RENDER_TIMEOUT_SEC: how long making the sound may take, waiting for other renders included. */
  readonly timeoutMs: number;
}

const BodySchema = z
  .object({
    /** The program, as the console's editor holds it. */
    code: z.string().min(1).max(200_000),
    /** The random choices' seed until the program calls seed() itself. */
    seed: z.number().int().min(1).max(32767),
    style: SongGenreSchema,
    key: z.string().min(1).max(8),
    /** The song's length when the program has no arrangement. */
    bars: z.number().int().min(1).max(MAX_SONG_BARS),
  })
  .strict();

const digest = (s: string) => createHash('sha256').update(s).digest();

/** The key the request carries is the brain's (compared in constant time). */
function keyMatches(req: Request, key: string): boolean {
  const got = req.headers[CONSOLE_KEY_HEADER];
  return typeof got === 'string' && timingSafeEqual(digest(got), digest(key));
}

/** Removes the sound files of a failed render, keeping its logs (each step's log says why it failed). */
function dropSound(dir: string): void {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) if (f.endsWith('.wav') || f.endsWith('.mp3')) rmSync(join(dir, f));
}

export function createMusicCodeConsoleRouter({ key, renders, scratchDir, timeoutMs }: MusicCodeConsoleDeps): Router {
  if (!(timeoutMs > 0)) throw new Error(`music code console: the render time limit must be above 0 ms, got ${timeoutMs}`);
  const router = Router();

  router.post('/api/music-code/console/play', async (req, res) => {
    if (key === undefined) {
      return res.status(503).json({ error: 'console_not_configured', message: 'The studio is not set up for Casperaki 64 on this server: BRAIN_CONSOLE_KEY is not set.' });
    }
    if (!keyMatches(req, key)) return res.status(401).json({ error: 'not_the_console', message: 'Only casperaki code\'s server may ask for console songs, with its key.' });
    const login = req.headers[CONSOLE_LOGIN_HEADER];
    if (typeof login !== 'string' || !/^[a-z0-9._-]{1,64}$/u.test(login)) {
      return res.status(400).json({ error: 'no_login', message: `The request must name the child's login in ${CONSOLE_LOGIN_HEADER}.` });
    }
    const renderer = renders();
    if (!renderer) {
      return res.status(503).json({ error: 'render_not_configured', message: 'This server cannot make sound with the studio\'s instruments: CASPERAKI_SAMPLE_LIBRARY_ROOT is not set.' });
    }
    const parsed = BodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'invalid_body', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    const { code, seed, style, key: songKey, bars } = parsed.data;

    // 1. The program, run as Make song runs it (here instead of in a page's worker).
    const run = await runMusicProgram({ code, seed, sounds: studioLibrary().sounds, barsWithoutArrangement: bars, limits: MUSIC_LIMITS });
    if (!run.ok) {
      return res.status(400).json({ error: 'program_error', kind: run.error.kind, line: run.error.line, message: run.error.message, output: run.output });
    }
    const seconds = (run.piece.bars * run.piece.beatsPerBar * 60) / run.piece.bpm;
    if (seconds > CONSOLE_MAX_SECONDS) {
      const m = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
      return res.status(400).json({
        error: 'too_long',
        message: `the song is ${m(seconds)} long (${run.piece.bars} bars), and the studio plays songs of up to ${m(CONSOLE_MAX_SECONDS)} from the console: make the arrangement shorter`,
      });
    }

    // 2. Its notes as a song, as Make song makes it.
    let made: ReturnType<typeof songFromPiece>;
    try {
      made = songFromPiece(run.piece, { style, key: songKey, code });
    } catch (err) {
      if (err instanceof MusicSongError) return res.status(400).json({ error: 'cannot_make_song', message: err.message });
      throw err;
    }

    // 3. The song's sound, stopped when it takes too long or when the console stops waiting.
    const dir = join(scratchDir, randomUUID());
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });
    const started = Date.now();
    let mp3: string;
    try {
      mp3 = await renderer.renderConsoleSong(dir, canonicalStringifySong(made.song, 2), timeoutMs, gone.signal);
    } catch (err) {
      dropSound(dir);
      if (err instanceof RenderStopped) {
        console.warn(`[music-code console] ${login}: ${err.message} (${dir})`);
        if (err.why === 'cancelled') return undefined;
        return res.status(504).json({ error: 'render_timeout', message: err.message });
      }
      console.error(`[music-code console] ${login}: the render failed (${dir}): ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
    const audio = readFileSync(mp3).toString('base64');
    rmSync(dir, { recursive: true, force: true });
    console.info(`[music-code console] ${login}: ${run.piece.bars} bars (${Math.round(seconds)} s) made in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    return res.json({ audio, seconds, bpm: run.piece.bpm, bars: run.piece.bars, report: made.report, output: run.output });
  });

  return router;
}
