// Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the audio.
//
//   POST /api/uploads/track?group=<group>   body: the audio file (any format ffmpeg reads; at most 100 MB, 10 minutes)
//     -> { sha256, durationSeconds, lufs }: the audio levelled to the library's -24 LUFS (the Vocals group: -16.8 LUFS,
//        as lead takes are) and stored as Ogg Vorbis (q6) at <takes dir>/<sha256>.ogg, the sha of the stored file.
//        The web then adds the track to the song (edit op addUserAudio).
//   400 for an unknown group, a file ffmpeg cannot read or one longer than 10 minutes; 413 above the size limit;
//   503 when the brain has no takes directory (BRAIN_VOCAL_TAKES_DIR).
//
//   POST /api/uploads/section-chops/syllables   body: { song, section }
//     -> { syllables: [{ word, line, beats }], presets: { line: number[], pair: number[] } }: the section's held
//        syllables (the ones vocal chops can sing), in sung order, and the two ready-made picks of them.
//   POST /api/uploads/section-chops   body: { song, section, options: ChopOptions (sing/dropChops.ts) }
//     -> { sha256, durationSeconds, lufs, startSec }: the section's vocal chops (Turn into vocal chops, owner 2026-12-13),
//        cut from its own sung take (sing/dropChops.ts makeSectionChops) and stored like an upload. The web then adds
//        them to the song (edit op addSectionChops), which silences the section's singing.
//   400 for an invalid song, an unknown section, or a section that cannot be chopped (not sung, nothing held: the
//   message says which); 503 as above.

import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';

import { parseSong, USER_AUDIO_GROUPS, type Song } from '@casperaki/song-schema';

import { ACE_LAYER_LUFS } from '../ace/aceLayerTask.js';
import { storeLevelledTake } from '../audio/levelledTake.js';
import { chopPreset, ChopOptionsSchema, heldSyllables, makeSectionChops } from '../sing/dropChops.js';
import { decodeMonoWav, encodePatch, LEAD_TAKE_LUFS } from '../sing/singTask.js';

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
const ChopsBody = z.object({ song: z.unknown(), section: z.string().min(1), options: ChopOptionsSchema }).strict();
const SyllablesBody = z.object({ song: z.unknown(), section: z.string().min(1) }).strict();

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
      const sha256 = await storeLevelledTake({ ffmpegBin: deps.ffmpegBin, src: wav, takesDir: deps.takesDir, targetLufs: target, workDir: work }).catch((err: unknown) => {
        throw new UploadError(400, err instanceof Error ? err.message : String(err));
      });
      return res.json({ sha256, durationSeconds: Math.round(seconds * 1e6) / 1e6, lufs: target });
    } catch (err) {
      if (err instanceof UploadError) return res.status(err.status).json({ error: 'bad_audio', message: err.message });
      return res.status(500).json({ error: 'upload_failed', message: err instanceof Error ? err.message : String(err) });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  router.post('/api/uploads/section-chops/syllables', (req, res) => {
    const body = SyllablesBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message ?? 'invalid body' });
    let song: Song;
    try {
      song = parseSong(body.data.song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    }
    if (!song.songStructure.some((s) => s.name === body.data.section)) return res.status(400).json({ error: 'unknown_section', message: `The song has no section ${body.data.section}.` });
    const held = heldSyllables(song, body.data.section);
    if (held.length === 0) return res.status(400).json({ error: 'cannot_chop', message: `${body.data.section} has no held syllable to chop (is it sung?).` });
    return res.json({
      syllables: held.map(({ word, line, beats }) => ({ word, line, beats })),
      presets: { line: chopPreset(song, held, 'line'), pair: chopPreset(song, held, 'pair') },
    });
  });

  router.post('/api/uploads/section-chops', async (req, res) => {
    const body = ChopsBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message ?? 'invalid body' });
    if (!deps.takesDir) return res.status(503).json({ error: 'no_takes_dir', message: 'Vocal chops need the brain to have a takes directory (BRAIN_VOCAL_TAKES_DIR).' });
    let song: Song;
    try {
      song = parseSong(body.data.song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    }
    if (!song.songStructure.some((s) => s.name === body.data.section)) return res.status(400).json({ error: 'unknown_section', message: `The song has no section ${body.data.section}.` });
    const work = mkdtempSync(join(tmpdir(), 'casperaki-chops-'));
    try {
      const bin = deps.ffmpegBin;
      const made = await makeSectionChops(
        { ffmpegBin: bin, takesDir: deps.takesDir, filesDir: work, encode: (src, dest) => encodePatch(bin, src, dest), decodeMono: (src, dest) => decodeMonoWav(bin, src, dest) },
        song,
        body.data.section,
        body.data.options,
      );
      if (typeof made === 'string') return res.status(400).json({ error: 'cannot_chop', message: `${body.data.section} cannot be turned into vocal chops: ${made}.` });
      return res.json(made);
    } catch (err) {
      return res.status(500).json({ error: 'chops_failed', message: err instanceof Error ? err.message : String(err) });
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
