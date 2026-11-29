// A track's audio levelled and stored as a take (uploaded tracks and their cleaned versions;
// docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the integrated loudness brought to `targetLufs`
// and encoded as Ogg Vorbis (q6) at <takes dir>/<sha256>.ogg, the sha256 of the stored file.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { integratedLoudnessOf } from './loudness.js';

/** ffmpeg with these arguments; its error names `what`. */
export function ffmpegRun(bin: string, args: readonly string[], what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new Error(`ffmpeg could not read ${what}: ${stderr.trim().split('\n').slice(-2).join(' ') || err.message}`));
      else resolve();
    });
  });
}

/** Levels the audio at `src` (any format ffmpeg reads) to `targetLufs` and stores it as a take (encoding in
 *  `workDir`): its sha256. Throws for silent audio. */
export async function storeLevelledTake(o: { ffmpegBin: string; src: string; takesDir: string; targetLufs: number; workDir: string }): Promise<string> {
  const lufs = await integratedLoudnessOf(o.ffmpegBin, [o.src], 'the audio');
  const ogg = join(o.workDir, 'levelled.ogg');
  await ffmpegRun(o.ffmpegBin, ['-i', o.src, '-af', `volume=${(o.targetLufs - lufs).toFixed(2)}dB`, '-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', ogg], 'the levelled audio');
  const sha256 = createHash('sha256').update(readFileSync(ogg)).digest('hex');
  mkdirSync(o.takesDir, { recursive: true });
  const dest = join(o.takesDir, `${sha256}.ogg`);
  if (existsSync(dest)) unlinkSync(ogg);
  else renameSync(ogg, dest);
  return sha256;
}
