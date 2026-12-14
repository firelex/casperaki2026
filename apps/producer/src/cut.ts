// What the cut reads from an episode folder (cutCli.ts): the recordings its log cuts from, and the narration to voice.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';

import { z } from 'zod';

import type { VoiceLine } from './brainClient.js';
import { RECORDING_FILE } from './desk.js';
import type { SegmentFiles } from './recorder.js';
import type { LogEntry } from './sessionLog.js';

const Timed = z.object({ file: z.string(), atMs: z.number() }).strict();
const Recording = z.object({ frames: z.array(Timed), audio: z.array(Timed.extend({ stream: z.number().int().min(1) })), endMs: z.number() }).strict();

/**
 * Every recording the log's segments are cut from (one per desk run: a resumed session has several), read from its
 * recording.json, by folder, in the order the log first names them. Throws naming a folder without the file (a desk that
 * died before finish: `desk resume` rebuilds it) or with a file of the wrong shape.
 */
export function readRecordings(log: readonly LogEntry[]): Map<string, SegmentFiles> {
  const dirs = [...new Set(log.flatMap((e) => (e.t === 'segment' ? [e.dir] : [])))];
  if (dirs.length === 0) throw new Error('The session log has no recorded segment: there is nothing to cut');
  const out = new Map<string, SegmentFiles>();
  for (const dir of dirs) {
    const file = join(dir, RECORDING_FILE);
    if (!existsSync(file)) throw new Error(`${file} is missing: the desk that recorded ${dir} stopped before finish (desk resume <episodeDir> rebuilds it from the recording's index)`);
    const r = Recording.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    if (!r.success) throw new Error(`${file} is not a recording's frame and audio times: ${r.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ')}`);
    out.set(dir, r.data);
  }
  return out;
}

/** The say lines to voice, in order. */
export function narrationLines(log: readonly LogEntry[]): VoiceLine[] {
  return log.flatMap((e) => (e.t === 'say' ? [{ id: e.id, text: e.text, ...(e.direction === undefined ? {} : { direction: e.direction }) }] : []));
}

/** The narration's words in all. */
export const narrationWords = (log: readonly LogEntry[]) => narrationLines(log).reduce((n, l) => n + l.text.split(/\s+/u).filter((w) => w !== '').length, 0);

/** The line the owner runs on the Mac to fetch the episode's videos (owner's rule: a * glob, never {a,b}). */
export function scpLine(episodeDir: string): string {
  const rel = relative(homedir(), episodeDir);
  if (rel.startsWith('..') || rel === '' || rel.startsWith(sep)) throw new Error(`The episode folder ${episodeDir} is not in the home folder ${homedir()}`);
  return `scp 'roli79@datigator:~/${rel.split(sep).join('/')}/*.mp4' .`;
}
