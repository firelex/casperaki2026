// Deejay One's face: the narration as one audio track at the episode's times (narrationTrack), and FlashHead's talking
// video made from it (renderFace, scripts/flashhead.sh).

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { clipFrameCounts, FPS, mediaSeconds } from './render.js';
import type { EditPlan } from './edit.js';

/** FlashHead's audio rate. */
export const FACE_RATE = 16_000;
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'flashhead.sh');

/**
 * Writes `out` as a 16 kHz mono WAV as long as the episode (the plan's clips, in whole frames), with each narration
 * line (found in `voiceDir` by its file's name) at its clip's start in the video plus its `atS`, and silence between.
 */
export async function narrationTrack(plan: EditPlan, voiceDir: string, out: string): Promise<void> {
  const counts = clipFrameCounts(plan.clips);
  const totalSamples = Math.round((counts.reduce((a, b) => a + b, 0) / FPS) * FACE_RATE);
  const inputs: string[] = [];
  const chains: string[] = [];
  let startFrames = 0;
  plan.clips.forEach((clip, i) => {
    for (const n of clip.narration ?? []) {
      const file = n.file;
      if (relative(resolve(voiceDir), resolve(file)).startsWith('..')) throw new Error(`narrationTrack: the voice file ${file} of line ${n.id} is not in the voice folder ${voiceDir}`);
      if (!existsSync(file)) throw new Error(`narrationTrack: the voice file ${file} of line ${n.id} is missing`);
      const lineS = mediaSeconds(file);
      const clipS = counts[i]! / FPS;
      if (n.atS + lineS > clipS + 1 / FPS + 1e-9) throw new Error(`narrationTrack: the line ${n.id} (${lineS.toFixed(2)} s from ${n.atS.toFixed(2)} s) runs past the end of its clip (${clipS.toFixed(2)} s)`);
      const delay = Math.round(((startFrames / FPS) + n.atS) * FACE_RATE);
      const k = inputs.length / 2;
      inputs.push('-i', file);
      chains.push(`[${k}:a]aresample=${FACE_RATE},aformat=channel_layouts=mono,adelay=${delay}S:all=1[n${k}]`);
    }
    startFrames += counts[i]!;
  });
  if (inputs.length === 0) throw new Error('narrationTrack: the plan has no narration lines');
  const mix = chains.length === 1 ? '[n0]anull' : `${chains.map((_, k) => `[n${k}]`).join('')}amix=inputs=${chains.length}:normalize=0:duration=longest`;
  const graph = `${chains.join(';')};${mix},apad,atrim=end_sample=${totalSamples}[out]`;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', graph, '-map', '[out]', '-ar', String(FACE_RATE), '-ac', '1', '-c:a', 'pcm_s16le', out], { encoding: 'utf8' });
  if (r.error) throw new Error(`narrationTrack: ffmpeg could not run: ${r.error.message}`, { cause: r.error });
  if (r.status !== 0) throw new Error(`narrationTrack: ffmpeg failed (${String(r.status)}): ${r.stderr}`);
}

/** Makes the talking face video from the narration track (FlashHead Pro; about 25 min for a 15 min track, on the GPU). */
export async function renderFace(wav: string, out: string): Promise<void> {
  const r = spawnSync(SCRIPT, ['pro', wav, out], { stdio: 'inherit' });
  if (r.error) throw new Error(`renderFace: ${SCRIPT} could not run: ${r.error.message}`, { cause: r.error });
  if (r.status !== 0) throw new Error(`renderFace: ${SCRIPT} exited with ${String(r.status)}`);
  if (!existsSync(out)) throw new Error(`renderFace: FlashHead wrote no file at ${out}`);
}
