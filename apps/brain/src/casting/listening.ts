// What a music-listening model heard in a song, for the casting judges (owner 2026-12-07: "give some short structured
// metadata from the song and then Flamingo output"; docs/superpowers/specs/2026-12-07-judges-personalities-and-music-
// design.md). Music Flamingo (NVIDIA, on the head Spark: apps/models/services/music-flamingo, POST /describe) listens to
// the exported song and answers four questions. Its answers are impressions: it is good on the voice, the words, the
// mood and the overall shape, unreliable on genre labels and numbers (lengths, times), so the writer is told the song
// file's facts win. Answers are kept per song version (<cacheDir>/<version>.json): only a song's first casting waits.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { z } from 'zod';

import { CancelledError } from '../sing/singTask.js';

/** The questions, in the order they are asked. Only the description is told the song file's tempo, key and length (so
 *  it does not invent them): given facts, the listener reasons from them instead of listening (2026-12-07 test: it
 *  called a 3:06 song too short), so the judgement questions are asked by ear alone. */
export const LISTENING_QUESTIONS = {
  description:
    'Describe this song as a music producer would: genre, instruments and sounds, the arrangement and how it changes from verse to chorus, the production, the vocals, the hook, and anything original or unusual.',
  best: 'From a commercial perspective, what are the best points of this song? List the three strongest.',
  holdsBack: 'From a commercial perspective, what is the one thing in this song that most holds it back?',
  rating: "Overall, how would you rate this song's commercial potential on a scale from 1 to 10, and why?",
} as const;

const NotesSchema = z.object({ description: z.string().min(1), best: z.string().min(1), holdsBack: z.string().min(1), rating: z.string().min(1) }).strict();
export type ListeningNotes = z.infer<typeof NotesSchema>;

/** A music-listening model: answers `prompt` about the audio file at `audioPath`. */
export interface MusicListener {
  describe(audioPath: string, prompt: string, signal?: AbortSignal): Promise<string>;
}

/** Music Flamingo's service (POST <url>/describe, multipart: audio, prompt → {text, seconds}). */
export class MusicFlamingoListener implements MusicListener {
  constructor(private readonly url: string) {}

  async describe(audioPath: string, prompt: string, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.append('audio', new Blob([await readFile(audioPath)]), basename(audioPath));
    form.append('prompt', prompt);
    const res = await fetch(`${this.url.replace(/\/$/u, '')}/describe`, { method: 'POST', body: form, ...(signal ? { signal } : {}) });
    const body = await res.text();
    if (!res.ok) throw new Error(`Music Flamingo (${this.url}) answered ${res.status}: ${body.slice(0, 300)}`);
    const parsed = z.object({ text: z.string().min(1) }).safeParse(JSON.parse(body));
    if (!parsed.success) throw new Error(`Music Flamingo (${this.url}) answered without a text: ${body.slice(0, 300)}`);
    return parsed.data.text.trim();
  }
}

/**
 * The listening notes for one version of a song (`version`: the song's hash): read from the cache, or the song is
 * exported (`exportSong` gives the audio file's path) and the four questions asked one after another.
 */
export async function listeningNotes(
  deps: { readonly listener: MusicListener; readonly cacheDir: string; readonly exportSong: () => Promise<{ path: string; seconds: number }> },
  version: string,
  song: { readonly bpm: number; readonly key: string },
  signal: AbortSignal,
): Promise<ListeningNotes> {
  if (!/^[0-9a-z]+$/iu.test(version)) throw new Error(`listening: "${version}" is not a song version`);
  const file = join(deps.cacheDir, `${version}.json`);
  if (existsSync(file)) return NotesSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const exported = await deps.exportSong();
  const total = Math.round(exported.seconds);
  const facts = `Facts about this song (exact, from its project file): tempo ${song.bpm} BPM, key ${song.key}, length ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}.`;
  const answers: Partial<Record<keyof ListeningNotes, string>> = {};
  for (const [key, question] of Object.entries(LISTENING_QUESTIONS) as [keyof ListeningNotes, string][]) {
    if (signal.aborted) throw new CancelledError();
    answers[key] = await deps.listener.describe(exported.path, key === 'description' ? `${facts} ${question}` : question, signal);
  }
  const notes = NotesSchema.parse(answers);
  mkdirSync(deps.cacheDir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(notes, null, 1)}\n`);
  return notes;
}

/** The rating out of 10 in the listener's answer to the rating question ("… as a 7 out of 10", "8.5/10"). */
export function ratingOutOf10(answer: string): number {
  const m = /(\d+(?:\.\d+)?)\s*(?:out of|\/)\s*10\b/iu.exec(answer);
  if (!m) throw new Error(`listening: the listener's rating answer has no rating out of 10: "${answer.slice(0, 200)}"`);
  const n = Number.parseFloat(m[1]!);
  if (!(n >= 0 && n <= 10)) throw new Error(`listening: the listener's rating ${n} is not out of 10`);
  return n;
}
