// Write melody with the AI on a song that exists (docs/superpowers/specs/2026-12-19-write-melody-three-ways-design.md):
// a background task on the song (`aiMelody`). Its steps, shown in the editor's progress window:
//   1. Writing lyrics: only when a chosen kind has a section without words (Write lyrics' writer, for those kinds).
//   2. AI is writing the melody and chords: ACE Music Flash writes a score to the song's words, in its form, key and tempo.
//   3. Reading the score.
//   4. Fitting it to the song: the AI's first section of each chosen kind (its chords and vocal line).
// The result goes into the song when applied (applyAiMelody in @casperaki/arrangement): the song keeps its form, the
// chosen kinds take the AI's chords and melody, fitted to their lengths, the words recut onto the AI's rhythm.

import { applyLyricsFirst, generatorParams, segmentType, vocalMelodyShown, writeMelody, writtenLyricsOf, type AiMelodyResult, type LyricsByType } from '@casperaki/arrangement';
import { aiSongOffered, genreLabel, timeSignatureOf, type Song } from '@casperaki/song-schema';
import { z } from 'zod';

import type { TaskStep } from '../store.js';
import { parseAceScore } from './aceScore.js';
import type { AceMusicClient } from './aceMusicClient.js';
import { aceLyricSheet } from './aiSongBuild.js';
import { aceCaption, aceSeed, formSeconds, keyscaleOf, stepsOf } from './aiSongTask.js';

export const AiMelodyOptionsSchema = z.object({ types: z.array(z.string().min(1)).min(1) }).strict();
export type AiMelodyOptions = z.infer<typeof AiMelodyOptionsSchema>;

export interface AiMelodyDeps {
  readonly aceMusic: AceMusicClient;
  /** Write lyrics' writer for these kinds of the song (the others keep their words): the words of each part. */
  readonly writeLyrics: (song: Song, types: readonly string[]) => Promise<LyricsByType>;
}

export const AI_MELODY_STEPS = [
  { id: 'lyrics', label: 'Writing lyrics' },
  { id: 'score', label: 'AI is writing the melody and chords' },
  { id: 'read', label: 'Reading the score' },
  { id: 'fit', label: 'Fitting it to the song' },
] as const;
type StepId = (typeof AI_MELODY_STEPS)[number]['id'];

/** The task's result: the words written first (when any were), and what the AI wrote for each chosen kind. */
export interface AiMelodyTaskResult {
  readonly lyricsFirst?: LyricsByType;
  readonly ai: AiMelodyResult;
}

/** The song's key (a song without one cannot be given to the AI). */
function keyOf(song: Song): string {
  if (song.key === undefined) throw new Error('the song has no key for the AI to write in');
  return song.key;
}

/** The chosen kinds that have a section without words. */
export function kindsWithoutWords(song: Song, types: readonly string[]): string[] {
  const written = writtenLyricsOf(generatorParams(song).params);
  return types.filter((t) => song.songStructure.some((s) => segmentType(s.name) === t && (written[s.name]?.length ?? 0) === 0));
}

export async function runAiMelody(deps: AiMelodyDeps, given: Song, options: AiMelodyOptions, setSteps: (steps: readonly TaskStep[]) => void, signal: AbortSignal, clock: () => string): Promise<AiMelodyTaskResult> {
  // A song whose Vocal track is still empty sings nothing yet: its melody is shown first, so its sung sections are known
  // (the words go to them; applying the result shows it the same way, applyLyricsFirst).
  const input = vocalMelodyShown(given) ? given : writeMelody(given);
  const genre = input.genre;
  if (genre === undefined) throw new Error('the song has no genre for the AI to write in');
  if (!aiSongOffered(genre)) throw new Error(`the AI cannot write the melody of a ${genreLabel(genre)} song`);
  for (const t of options.types) if (!input.songStructure.some((s) => segmentType(s.name) === t)) throw new Error(`the song has no ${t} section`);
  const needWords = kindsWithoutWords(input, options.types);
  const step = stepsOf<StepId>(needWords.length > 0 ? AI_MELODY_STEPS : AI_MELODY_STEPS.filter((s) => s.id !== 'lyrics'), setSteps, signal, clock);

  let lyricsFirst: LyricsByType | undefined;
  let worded = input;
  if (needWords.length > 0) {
    lyricsFirst = await step('lyrics', () => deps.writeLyrics(input, needWords), (l) => `${Object.values(l).reduce((n, lines) => n + lines.length, 0)} lines`);
    worded = applyLyricsFirst(input, lyricsFirst);
  }

  const words = writtenLyricsOf(generatorParams(worded).params);
  const ts = timeSignatureOf(input);
  const abc = await step('score', () =>
    deps.aceMusic.writeScore(
      {
        caption: aceCaption(genre, input.bpm),
        lyrics: aceLyricSheet(worded.songStructure, words),
        bpm: input.bpm,
        keyscale: keyscaleOf(keyOf(input)),
        duration: formSeconds(ts, worded.songStructure.reduce((n, s) => n + s.bars.length, 0), input.bpm),
        seed: aceSeed(`${String(generatorParams(input).seed)}/aiMelody/${options.types.join(',')}`),
        timeSignature: ts,
      },
      signal,
    ),
  );

  const score = await step('read', async () => parseAceScore(abc, ts), (s) => `${s.sections.map((x) => `${x.name} (${x.chords.length} bars)`).join(', ')}; ${s.key}`);

  const ai = await step(
    'fit',
    async (): Promise<AiMelodyResult> => {
      const key = keyOf(input);
      if (score.key !== key) throw new Error(`the AI wrote in ${score.key}, but the song is in ${key}`);
      const sections = Object.fromEntries(
        options.types.map((t) => {
          const s = score.sections.find((x) => x.type === t && x.vocal.length > 0);
          if (!s) throw new Error(`the AI wrote no sung ${t}`);
          return [t, { chords: s.chords.map((b) => [...b]), vocal: s.vocal.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })) }];
        }),
      );
      return { types: [...options.types], sections };
    },
    (r) => r.types.map((t) => `${t}: ${r.sections[t]!.chords.length} bars`).join(', '),
  );
  return { ...(lyricsFirst ? { lyricsFirst } : {}), ai };
}
