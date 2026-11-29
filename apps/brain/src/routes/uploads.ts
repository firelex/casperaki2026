// Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the audio.
//
//   POST /api/uploads/track?group=<group>   body: the audio file (any format ffmpeg reads; at most 100 MB, 10 minutes)
//     -> { sha256, durationSeconds, lufs }: the audio levelled to the library's -24 LUFS (the Vocals group: -16.8 LUFS,
//        as lead takes are) and stored as Ogg Vorbis (q6) at <takes dir>/<sha256>.ogg, the sha of the stored file.
//        The web then adds the track to the song (edit op addUserAudio).
//   400 for an unknown group, a file ffmpeg cannot read or one longer than 10 minutes; 413 above the size limit;
//   503 when the brain has no takes directory (BRAIN_VOCAL_TAKES_DIR).

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';

import { USER_AUDIO_GROUPS } from '@casperaki/song-schema';

import { ACE_LAYER_LUFS } from '../ace/aceLayerTask.js';
import { integratedLoudnessOf } from '../audio/loudness.js';
import { LEAD_TAKE_LUFS } from '../sing/singTask.js';

export const MAX_TRACK_UPLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_TRACK_SECONDS = 600;
const RATE = 44100;

export interface UploadsRouterDeps {
  /** The takes directory (BRAIN_VOCAL_TAKES_DIR); unset: uploads answer 503. */
  readonly takesDir: string | undefined;
  readonly ffmpegBin: string;
  readonly maxBytes?: number;
}

const Query = z.object({ group: z.enum(USER_AUDIO_GROUPS) }).strict();

class UploadError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const ffmpeg = (bin: string, args: string[], what: string) =>
  new Promise<void>((resolve, reject) => {
    execFile(bin, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new UploadError(400, `ffmpeg could not read ${what}: ${stderr.trim().split('\n').slice(-2).join(' ') || err.message}`));
      else resolve();
    });
  });

export function createUploadsRouter(deps: UploadsRouterDeps): Router {
  const router = Router();
  const limit = deps.maxBytes ?? MAX_TRACK_UPLOAD_BYTES;

  router.post('/api/uploads/track', express.raw({ type: () => true, limit }), async (req, res) => {
    const q = Query.safeParse(req.query);
    if (!q.success) return res.status(400).json({ error: 'invalid_query', message: `group: one of ${USER_AUDIO_GROUPS.join(', ')}` });
    if (!deps.takesDir) return res.status(503).json({ error: 'no_takes_dir', message: 'Uploads need the brain to have a takes directory (BRAIN_VOCAL_TAKES_DIR).' });
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: 'no_audio', message: 'Send the audio file as the request body.' });
    const work = mkdtempSync(join(tmpdir(), 'casperaki-upload-'));
    try {
      const src = join(work, 'upload');
      writeFileSync(src, body);
      // Decoded once to 16-bit stereo PCM: its length gives the duration; the loudness is measured on it.
      const wav = join(work, 'decoded.wav');
      await ffmpeg(deps.ffmpegBin, ['-i', src, '-vn', '-ac', '2', '-ar', String(RATE), '-c:a', 'pcm_s16le', wav], 'the uploaded file');
      const seconds = (statSync(wav).size - 44) / (RATE * 4);
      if (seconds > MAX_TRACK_SECONDS) throw new UploadError(400, `The audio is ${Math.round(seconds)} s long: uploads can be at most 10 minutes.`);
      const target = q.data.group === 'vocals' ? LEAD_TAKE_LUFS : ACE_LAYER_LUFS;
      const lufs = await integratedLoudnessOf(deps.ffmpegBin, [wav], 'the uploaded audio').catch((err: unknown) => {
        throw new UploadError(400, err instanceof Error ? err.message : String(err));
      });
      const ogg = join(work, 'levelled.ogg');
      await ffmpeg(deps.ffmpegBin, ['-i', wav, '-af', `volume=${(target - lufs).toFixed(2)}dB`, '-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', ogg], 'the levelled audio');
      const data = readFileSync(ogg);
      const sha256 = createHash('sha256').update(data).digest('hex');
      mkdirSync(deps.takesDir, { recursive: true });
      const dest = join(deps.takesDir, `${sha256}.ogg`);
      if (existsSync(dest)) unlinkSync(ogg);
      else renameSync(ogg, dest);
      return res.json({ sha256, durationSeconds: Math.round(seconds * 1e6) / 1e6, lufs: target });
    } catch (err) {
      if (err instanceof UploadError) return res.status(err.status).json({ error: 'bad_audio', message: err.message });
      return res.status(500).json({ error: 'upload_failed', message: err instanceof Error ? err.message : String(err) });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  // The body parser's own errors (too large) as JSON.
  router.use('/api/uploads', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (status === 413) return res.status(413).json({ error: 'too_large', message: `Uploads can be at most ${Math.round(limit / (1024 * 1024))} MB.` });
    return next(err);
  });

  return router;
}
