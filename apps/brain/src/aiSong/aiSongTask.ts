// The AI songwriting journey as a background task on no song (it makes the song; docs/superpowers/specs/
// 2026-12-18-ai-songwriting-design.md). Its steps, shown in the New song progress window:
//   1. Naming the song: the title model names it (the lyric writer builds the chorus on the title), unless given one.
//   2. Writing lyrics: for the genre's usual form (the sections the generator draws for these params).
//   3. AI is writing the melody and chords: ACE Music Flash writes a score to those lyrics.
//   4. Reading the score: its sections, chords and vocal line.
//   5. Building the backing: the genre's generator around them, the words fitted onto the notes, saved as a project.

import { createHash } from 'node:crypto';

import { freshGenerateParams, generatedSections, lyricsFirstParts, orchestrate, type GenerateParams, type LyricsByType } from '@casperaki/arrangement';
import { aiSongOffered, genreLabel, isBpmInGenreTempoRange, formatGenreTempoRange, beatsPerBar, SongGenreSchema, timeSignatureOf, type Song, type TimeSignature } from '@casperaki/song-schema';
import { z } from 'zod';

import { drawInspiration } from '../lyrics/inspiration.js';
import { TYPE_LABELS, type LyricsFirstRequest } from '../lyrics/lyricsFirst.js';
import { lyricsStyleOf } from '../lyrics/lyricsStyle.js';
import type { TaskStep } from '../store.js';
import { parseAceScore } from './aceScore.js';
import type { AceMusicClient } from './aceMusicClient.js';
import { aceLyricSheet, aiSongFromScore } from './aiSongBuild.js';
import { checkRequestMetre, RequestTimeSignatureSchema } from '../songMetre.js';

export const AiSongOptionsSchema = z
  .object({
    genre: SongGenreSchema,
    key: z.string().min(1),
    bpm: z.number().int().positive(),
    seed: z.union([z.string().min(1), z.number().int()]),
    title: z.string().trim().min(1).max(120).optional(),
    // The song's metre, one of the genre's (as POST /api/songs/generate); absent: the genre's recipe draws it.
    timeSignature: RequestTimeSignatureSchema,
  })
  .strict()
  .superRefine((o, ctx) => {
    checkRequestMetre(o.genre, o.timeSignature, ctx);
    if (!aiSongOffered(o.genre)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['genre'], message: `an AI song cannot be ${genreLabel(o.genre)}: its words are written to a tune that Casperaki writes first, so choose Casperaki as the creativity` });
      return;
    }
    if (!isBpmInGenreTempoRange(o.genre, o.bpm)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['bpm'], message: `bpm must be in the ${genreLabel(o.genre)} tempo range (${formatGenreTempoRange(o.genre)})` });
  });
export type AiSongOptions = z.infer<typeof AiSongOptionsSchema>;

export interface AiSongDeps {
  readonly aceMusic: AceMusicClient;
  /** The lyric writer (lyrics/lyricsFirst.ts writeLyricsFirst on the language model): the words of each part. */
  readonly writeLyrics: (request: LyricsFirstRequest) => Promise<LyricsByType>;
  /** A title for a song not saved yet (the title model). */
  readonly titleFor: (ownerId: string, song: Song) => Promise<string>;
  /** First lines of the owner's recent songs (the new song must not start like them). */
  readonly recentOpenings: (ownerId: string) => readonly string[];
  /** Saves the song as one of the owner's projects; its id. */
  readonly save: (ownerId: string, song: Song, title: string) => Promise<string>;
}

export const AI_SONG_STEPS = [
  { id: 'title', label: 'Naming the song' },
  { id: 'lyrics', label: 'Writing lyrics' },
  { id: 'score', label: 'AI is writing the melody and chords' },
  { id: 'read', label: 'Reading the score' },
  { id: 'build', label: 'Building the backing' },
] as const;
type StepId = (typeof AI_SONG_STEPS)[number]['id'];

/** "Eb" → "E♭ major", "F#m" → "F# minor": the key as the AI's service reads it. */
export function keyscaleOf(key: string): string {
  const m = /^([A-G])([#b]?)(m?)$/u.exec(key);
  if (!m) throw new Error(`the key "${key}" is not a key like C, Eb or F#m`);
  return `${m[1]!}${m[2] === 'b' ? '♭' : m[2]!} ${m[3] ? 'minor' : 'major'}`;
}

/** A whole number seed for the AI from the song's seed. */
export const aceSeed = (seed: string | number): number => createHash('sha256').update(String(seed)).digest().readUInt32BE(0) & 0x7fffffff;

/** The lyric parts' names for the lyric writer: "Verse 1", "Verse 2" (one verse: "Verse"), "Chorus". */
function labelled(parts: readonly { part: string; type: string; lines: number }[]): { type: string; label: string; lines: number }[] {
  return parts.map(({ part, type, lines }) => {
    const base = TYPE_LABELS[type];
    if (!base) throw new Error(`no name for the section type "${type}" to give the lyric writer`);
    const same = parts.filter((p) => p.type === type);
    return { type: part, label: same.length > 1 ? `${base} ${same.findIndex((p) => p.part === part) + 1}` : base, lines };
  });
}

/** The seconds a form of `bars` bars of the metre `ts` lasts at `bpm`, as the AI's service takes a song's length: 10 to 600. */
export const formSeconds = (ts: TimeSignature, bars: number, bpm: number): number => Math.min(600, Math.max(10, Math.round((bars * beatsPerBar(ts) * 60) / bpm)));

/** The AI's description of the song it writes. */
export const aceCaption = (genre: NonNullable<Song['genre']>, bpm: number): string => `${genreLabel(genre)} song, catchy lead vocal, ${bpm} BPM`;

/** A task's steps, shown as they go: `step(id, work, text?)` runs one (running, then done with its text, or failed
 *  with the reason, which is thrown on). */
export function stepsOf<Id extends string>(defs: readonly { readonly id: Id; readonly label: string }[], setSteps: (steps: readonly TaskStep[]) => void, signal: AbortSignal, clock: () => string) {
  const steps: TaskStep[] = defs.map((s) => ({ id: s.id, label: s.label, state: 'waiting' }));
  const update = (id: Id, change: Partial<TaskStep>) => {
    const i = steps.findIndex((s) => s.id === id);
    steps[i] = { ...steps[i]!, ...change };
    setSteps([...steps]);
  };
  setSteps([...steps]);
  return async <T>(id: Id, work: () => Promise<T>, text?: (result: T) => string): Promise<T> => {
    signal.throwIfAborted();
    update(id, { state: 'running', startedAt: clock() });
    try {
      const result = await work();
      update(id, { state: 'done', finishedAt: clock(), ...(text ? { text: text(result) } : {}) });
      return result;
    } catch (err) {
      update(id, { state: 'failed', finishedAt: clock(), text: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  };
}

export async function runAiSong(
  deps: AiSongDeps,
  ownerId: string,
  options: AiSongOptions,
  setSteps: (steps: readonly TaskStep[]) => void,
  signal: AbortSignal,
  clock: () => string,
): Promise<{ songId: string }> {
  const step = stepsOf<StepId>(AI_SONG_STEPS, setSteps, signal, clock);

  const fresh: GenerateParams = freshGenerateParams({ genre: options.genre, key: options.key, bpm: options.bpm, seed: options.seed, ...(options.timeSignature === undefined ? {} : { timeSignature: options.timeSignature }) });
  const title = await step('title', async () => options.title ?? (await deps.titleFor(ownerId, orchestrate(fresh))), (t) => t);

  const form = generatedSections(fresh);
  const lyrics = await step(
    'lyrics',
    async (): Promise<LyricsByType> => {
      const types = labelled(lyricsFirstParts(fresh));
      if (types.length === 0) throw new Error(`the ${genreLabel(options.genre)} form has no sung section to write lyrics for`);
      return await deps.writeLyrics({
        types,
        title,
        genre: fresh.genre,
        recentOpenings: deps.recentOpenings(ownerId),
        inspiration: drawInspiration(Math.random),
        ...lyricsStyleOf(fresh, types.map((t) => t.type)),
      });
    },
    (l) => `${Object.values(l).reduce((n, lines) => n + lines.length, 0)} lines`,
  );

  // The genre draws the song's metre (its recipe's metres): the AI writes in it.
  const ts = timeSignatureOf(fresh);
  const seconds = formSeconds(ts, form.reduce((n, s) => n + s.bars, 0), options.bpm);
  const abc = await step(
    'score',
    () =>
      deps.aceMusic.writeScore(
        {
          caption: aceCaption(options.genre, options.bpm),
          lyrics: aceLyricSheet(form, lyrics),
          bpm: options.bpm,
          keyscale: keyscaleOf(options.key),
          duration: seconds,
          seed: aceSeed(options.seed),
          timeSignature: ts,
        },
        signal,
      ),
  );

  const score = await step(
    'read',
    async () => parseAceScore(abc, ts),
    (s) => `${s.sections.map((x) => `${x.name} (${x.chords.length} bars)`).join(', ')}; ${s.key}`,
  );

  const songId = await step('build', async () => deps.save(ownerId, aiSongFromScore(fresh, score, lyrics), title));
  return { songId };
}
