// The cut from the command line:
//
//   PRODUCER_BRAIN_URL=… PRODUCER_CHROME=… PRODUCER_OUT_DIR=… pnpm -C apps/producer cut -- <episodeDir>
//
// Voices every say line of the finished session in one call to the brain (into <episodeDir>/voice), plans the cut from
// the log (edit.ts), reads each recording's recording.json (a resumed session has several) and renders
// <episodeDir>/episode.mp4 (with edit.json beside it). Prints the episode's length, the narration's words, the sped-up
// stretches and the scp line for the Mac.

import { join } from 'node:path';

import { brainClient, demoCookie } from './brainClient.js';
import { loadConfig } from './config.js';
import { narrationLines, narrationWords, readRecordings, scpLine } from './cut.js';
import { clipSeconds, planEdit } from './edit.js';
import { renderEpisode, voiceNarration } from './render.js';
import { readLog } from './sessionLog.js';

async function main(argv: readonly string[]): Promise<void> {
  if (argv.length !== 1) throw new Error('usage: pnpm -C apps/producer cut -- <episodeDir>');
  const episodeDir = argv[0]!;
  const cfg = loadConfig();
  const log = readLog(episodeDir);
  if (!log.some((e) => e.t === 'tool' && e.name === 'finish' && e.outcome.kind === 'done')) throw new Error(`The session in ${episodeDir} has not finished (the producer calls finish at the desk)`);
  const recordings = readRecordings(log);
  const cookie = await demoCookie(cfg.brainUrl);
  const voices = await voiceNarration(brainClient(cfg, cookie), cfg, cookie, narrationLines(log), join(episodeDir, 'voice'));
  const plan = planEdit(log, voices);
  const out = join(episodeDir, 'episode.mp4');
  renderEpisode(plan, recordings, out);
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
