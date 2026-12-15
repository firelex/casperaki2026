// Deejay One's face: the narration as one audio track at the episode's times (narrationTrack), and FlashHead's talking
// video made from it (renderFace, scripts/flashhead.sh). FlashHead keeps every frame it makes in memory until the end,
// so a whole episode's track (about 14 minutes) would need far more memory than the machine has: the track is rendered
// in windows of at most FACE_WINDOW_MAX_S, each boundary in a silence (no line is cut), and the windows are joined.
// face.json beside the face records the line times it was made from, so a reused face (--face-file) must match its cut.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { clipFrameCounts, FPS, mediaSeconds } from './render.js';
import type { EditPlan } from './edit.js';

/** FlashHead's audio rate. */
export const FACE_RATE = 16_000;
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'flashhead.sh');
/** The longest stretch of the track FlashHead renders in one run (its memory grows with the frames it makes). */
export const FACE_WINDOW_MAX_S = 60;

/** A narration line's place in the episode, in seconds from its start. */
export interface LineTime {
  readonly id: string;
  readonly startS: number;
  readonly endS: number;
}

/** Each narration line's start and end in the episode (its clip's start plus its atS; its voice file's length). */
export function narrationLineTimes(plan: EditPlan): LineTime[] {
  const counts = clipFrameCounts(plan.clips);
  const out: LineTime[] = [];
  let startFrames = 0;
  plan.clips.forEach((clip, i) => {
    for (const n of clip.narration ?? []) {
      if (!existsSync(n.file)) throw new Error(`narrationLineTimes: the voice file ${n.file} of line ${n.id} is missing`);
      const startS = startFrames / FPS + n.atS;
      out.push({ id: n.id, startS, endS: startS + mediaSeconds(n.file) });
    }
    startFrames += counts[i]!;
  });
  return out;
}

/** The episode's length in whole frames, in seconds (the narration track's length). */
export const trackSeconds = (plan: EditPlan) => clipFrameCounts(plan.clips).reduce((a, b) => a + b, 0) / FPS;

/**
 * Splits a track of `totalS` into windows of at most `maxS`, on whole frames, each boundary in a silence: no line runs
 * across it. Each boundary is the middle of the silence that holds the latest frame at or before the `maxS` mark.
 * Throws, naming the lines, when no silence falls in a window's `maxS` (a line longer than that cannot be split).
 */
export function faceWindows(lines: readonly LineTime[], totalS: number, maxS = FACE_WINDOW_MAX_S): { fromS: number; toS: number }[] {
  const totalF = Math.round(totalS * FPS);
  const maxF = Math.floor(maxS * FPS);
  if (maxF < 1) throw new Error(`faceWindows: a window of ${maxS} s is under one frame`);
  const eps = 1e-6;
  const crossing = (f: number) => lines.filter((l) => l.startS * FPS < f - eps && f < l.endS * FPS - eps);
  const out: { fromS: number; toS: number }[] = [];
  let startF = 0;
  while (totalF - startF > maxF) {
    let b = startF + maxF;
    while (b > startF && crossing(b).length > 0) b--;
    if (b === startF) {
      const through = lines.filter((l) => l.startS * FPS < startF + maxF && l.endS * FPS > startF).map((l) => `${l.id} (${l.startS.toFixed(2)}–${l.endS.toFixed(2)} s)`);
      throw new Error(`faceWindows: no silence in the ${maxS} s after ${(startF / FPS).toFixed(2)} s to end a face window: the narration line(s) ${through.join(', ')} run through it; a line longer than ${maxS} s cannot be rendered in one window`);
    }
    let s0 = b;
    while (s0 - 1 > startF && crossing(s0 - 1).length === 0) s0--;
    const boundary = Math.floor((s0 + b) / 2);
    out.push({ fromS: startF / FPS, toS: boundary / FPS });
    startF = boundary;
  }
  out.push({ fromS: startF / FPS, toS: totalF / FPS });
  return out;
}

/** What face.json records beside a face video: the line times and the track length it was made from. */
export interface FaceRecord {
  readonly totalS: number;
  readonly lines: readonly LineTime[];
}
/** The record beside a face video: face.mp4 → face.json. */
export const faceRecordFile = (face: string) => join(dirname(face), `${basename(face).replace(/\.[^.]*$/u, '')}.json`);

/**
 * Throws unless the face video was made from this plan's narration: its face.json is there and names the same lines
 * at the same times (within a millisecond) and the same track length.
 */
export function checkFaceRecord(face: string, plan: EditPlan): void {
  const file = faceRecordFile(face);
  if (!existsSync(file)) throw new Error(`The face ${face} has no record of the narration it was made from (${file}); make the face again with --face`);
  const rec = JSON.parse(readFileSync(file, 'utf8')) as FaceRecord;
  const lines = narrationLineTimes(plan);
  const totalS = trackSeconds(plan);
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  if (!close(rec.totalS, totalS)) throw new Error(`The face ${face} was made from a track of ${rec.totalS.toFixed(3)} s, but this cut's track is ${totalS.toFixed(3)} s; make the face again with --face`);
  if (rec.lines.length !== lines.length) throw new Error(`The face ${face} was made from ${rec.lines.length} narration lines, but this cut has ${lines.length}; make the face again with --face`);
  lines.forEach((l, i) => {
    const r = rec.lines[i]!;
    if (r.id !== l.id || !close(r.startS, l.startS) || !close(r.endS, l.endS)) {
      throw new Error(`The face ${face} has line ${i + 1} as ${r.id} at ${r.startS.toFixed(3)}–${r.endS.toFixed(3)} s, but this cut has ${l.id} at ${l.startS.toFixed(3)}–${l.endS.toFixed(3)} s; make the face again with --face`);
    }
  });
}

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

function run(cmd: string, args: readonly string[], what: string): void {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.error) throw new Error(`${what}: ${cmd} could not run: ${r.error.message}`, { cause: r.error });
  if (r.status !== 0) throw new Error(`${what}: ${cmd} failed (${String(r.status)}): ${r.stderr}`);
}

/**
 * Makes the talking face video from the narration track (FlashHead Pro, on the GPU; about 25 min for a 15 min track):
 * the track is cut into windows (faceWindows), FlashHead renders each window on its own, each window's video is made
 * exactly its window's frames long (at the episode's frame rate), and the windows are joined into `out`, as long as
 * the track. face.json beside `out` records the line times. A window that fails throws, naming it.
 */
export async function renderFace(plan: EditPlan, track: string, out: string): Promise<void> {
  const totalS = trackSeconds(plan);
  const trackS = mediaSeconds(track);
  if (Math.abs(trackS - totalS) > 1 / FPS) throw new Error(`renderFace: the narration track ${track} is ${trackS.toFixed(3)} s, but the plan's episode is ${totalS.toFixed(3)} s`);
  const lines = narrationLineTimes(plan);
  const windows = faceWindows(lines, totalS);
  const work = join(dirname(resolve(out)), 'face-windows');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const parts: string[] = [];
  windows.forEach((w, i) => {
    const what = `renderFace: window ${i + 1} of ${windows.length} (${w.fromS.toFixed(2)}–${w.toS.toFixed(2)} s)`;
    const wav = join(work, `window-${i + 1}.wav`);
    const raw = join(work, `window-${i + 1}-flashhead.mp4`);
    const part = join(work, `window-${i + 1}.mp4`);
    const frames = Math.round((w.toS - w.fromS) * FPS);
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', track, '-af', `atrim=start_sample=${Math.round(w.fromS * FACE_RATE)}:end_sample=${Math.round(w.toS * FACE_RATE)},asetpts=PTS-STARTPTS`, '-ar', String(FACE_RATE), '-ac', '1', '-c:a', 'pcm_s16le', wav], what);
    const r = spawnSync(SCRIPT, ['pro', wav, raw], { stdio: 'inherit' });
    if (r.error) throw new Error(`${what}: ${SCRIPT} could not run: ${r.error.message}`, { cause: r.error });
    if (r.status !== 0) throw new Error(`${what}: ${SCRIPT} exited with ${String(r.status)}`);
    if (!existsSync(raw)) throw new Error(`${what}: FlashHead wrote no file at ${raw}`);
    // exactly the window's frames: its last frame held if FlashHead's video is short, the rest cut if it is long
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-an', '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=2`, '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', part], what);
    const partS = mediaSeconds(part);
    if (Math.abs(partS - frames / FPS) > 0.5 / FPS) throw new Error(`${what}: its video is ${partS.toFixed(3)} s, not the window's ${(frames / FPS).toFixed(3)} s (FlashHead's video ${raw} is more than 2 s short?)`);
    parts.push(part);
  });
  const list = join(work, 'windows.txt');
  writeFileSync(list, parts.map((p) => `file '${p.replace(/'/gu, "'\\''")}'`).join('\n') + '\n');
  mkdirSync(dirname(resolve(out)), { recursive: true });
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], 'renderFace: joining the windows');
  if (!existsSync(out)) throw new Error(`renderFace: no face video at ${out} after joining the windows`);
  const record: FaceRecord = { totalS, lines };
  writeFileSync(faceRecordFile(out), JSON.stringify(record, null, 2));
}
