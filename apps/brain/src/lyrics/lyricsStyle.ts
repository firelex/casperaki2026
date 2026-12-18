// How a song's lyrics are to be written, from its generator params: the line lengths its genre's real songs have, the
// genre's lyric habits and its chorus form (for songs with the catchy melodies). Shared by Write lyrics
// (tasks/tasks.ts) and the AI songwriting journey (aiSong/aiSongTask.ts), which writes the words before there is a song.

import { generatorContext, isCatchy, isChildren, melodyStyleOf, profileLineSyllables, profileOf, type GenerateParams } from '@casperaki/arrangement';

import { chorusFormOf, lyricHabits } from './genreHabits.js';
import type { LyricsFirstRequest } from './lyricsFirst.js';

/** `parts`: the lyric parts in song order ("verse1", "chorus"). */
export function lyricsStyleOf(params: GenerateParams, parts: readonly string[]): Pick<LyricsFirstRequest, 'lineSyllables' | 'habits' | 'chorusForm' | 'melodyStyle'> {
  // A children's song is written to its tune's syllables, with its own brief (lyricsFirst.ts childrenBrief), not the pop
  // songs' line lengths, habits and chorus forms.
  if (isChildren(params.genre)) return {};
  const ctx = generatorContext(params);
  const melodyStyle = melodyStyleOf(ctx);
  const profile = profileOf(ctx);
  return {
    // A genre with a melody profile: each song's lines have their own length, as its real songs do (owner 2026-12-08).
    ...(profile ? { lineSyllables: profileLineSyllables(profile, params.seed, parts) } : {}),
    ...(isCatchy(ctx) ? { habits: lyricHabits(params.genre, melodyStyle), chorusForm: chorusFormOf(params.seed, melodyStyle), ...(melodyStyle ? { melodyStyle } : {}) } : {}),
  };
}
