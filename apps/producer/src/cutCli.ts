// The cut from the command line:
//
//   PRODUCER_BRAIN_URL=… PRODUCER_CHROME=… PRODUCER_OUT_DIR=… pnpm -C apps/producer cut -- [--face | --face-file <face.mp4>] <episodeDir>
//
// With --face, also makes the narration track and Deejay One's talking face from it (FlashHead, GPU, ~25 min, in windows
// of at most a minute) and puts it in the corner box, with face.json beside it recording the line times it was made
// from. --face-file reuses an existing face video instead of making one; its face.json must match this cut's lines.
// Voices every say line of the finished session in one call to the brain (into <episodeDir>/voice), plans the cut from
// the log (edit.ts), reads each recording's recording.json (a resumed session has several) and renders
// <episodeDir>/episode.mp4 (with edit.json beside it). Prints the episode's length, the narration's words, the sped-up
// stretches and the scp line for the Mac.

import { join } from 'node:path';

import { brainClient, demoCookie } from './brainClient.js';
import { loadConfig } from './config.js';
import { narrationLines, narrationWords, readRecordings, scpLine } from './cut.js';
import { checkFaceRecord, narrationTrack, renderFace } from './face.js';
import { clipSeconds, planEdit } from './edit.js';
import { checkFaceLength, renderEpisode, validatePlan, voiceNarration } from './render.js';
import { readLog } from './sessionLog.js';

async function main(argv: readonly string[]): Promise<void> {
  const usage = 'usage: pnpm -C apps/producer cut -- [--face | --face-file <face.mp4>] <episodeDir>';
  const args = [...argv];
  let withFace = false;
  let faceFile: string | undefined;
  const fileAt = args.indexOf('--face-file');
  if (fileAt >= 0) {
    faceFile = args[fileAt + 1];
    if (faceFile === undefined) throw new Error(usage);
    args.splice(fileAt, 2);
  }
  const faceAt = args.indexOf('--face');
  if (faceAt >= 0) {
    withFace = true;
    args.splice(faceAt, 1);
  }
  if (withFace && faceFile !== undefined) throw new Error(`--face and --face-file cannot be used together. ${usage}`);
  if (args.length !== 1) throw new Error(usage);
  const episodeDir = args[0]!;
  const cfg = loadConfig();
  const log = readLog(episodeDir);
  if (!log.some((e) => e.t === 'tool' && e.name === 'finish' && e.outcome.kind === 'done')) throw new Error(`The session in ${episodeDir} has not finished (the producer calls finish at the desk)`);
  const recordings = readRecordings(log);
  const cookie = await demoCookie(cfg.brainUrl);
  const voices = await voiceNarration(brainClient(cfg, cookie), cfg, cookie, narrationLines(log), join(episodeDir, 'voice'));
  const plan = planEdit(log, voices);
  const out = join(episodeDir, 'episode.mp4');
  // Everything renderEpisode checks, before the GPU run (a face takes ~25 min): a bad plan must not lose it.
  validatePlan(plan, recordings);
  let face = faceFile;
  if (face !== undefined) {
    checkFaceRecord(face, plan);
    checkFaceLength(face, plan.totalS);
  }
  if (withFace) {
    const track = join(episodeDir, 'narration-16k.wav');
    face = join(episodeDir, 'face.mp4');
    await narrationTrack(plan, join(episodeDir, 'voice'), track);
    await renderFace(plan, track, face);
    checkFaceLength(face, plan.totalS);
  }
  renderEpisode(plan, recordings, out, face);
  const fast = plan.clips.filter((c) => c.label !== undefined);
  console.log(`episode: ${out}`);
  console.log(`length: ${plan.totalS.toFixed(1)} s in ${plan.clips.length} clips; narration: ${narrationWords(log)} words`);
  console.log(`sped up: ${fast.length} clips (${fast.map((c) => `${c.label} for ${clipSeconds(c).toFixed(1)} s`).join(', ') || 'none'})`);
  console.log(scpLine(episodeDir));
}

// `pnpm cut -- <dir>` hands the script a literal "--".
main(process.argv.slice(2).filter((a) => a !== '--')).catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
