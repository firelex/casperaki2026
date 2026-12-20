// The metre of a new song (docs/superpowers/plans/2026-12-19-three-four-six-eight): what the New song dialog offers and
// sends, and how a song card names a song's metre. The genres' metres come from the brain (GET /api/genres); a genre
// listing only 4/4 shows no picker, so the dialog looks as it always did. A metre is sent only when the user picked
// one: absent, the genre draws it (generate, AI song) or the song is 4/4 (empty song).

import { TIME_SIGNATURES, timeSignatureOf, type TimeSignature } from '@casperaki/song-schema/time-signature';

import type { GenreInfo } from '../api/songs';

/** How the new song is made: the genre's generator (Casperaki), the AI, an empty song, or a hum. */
export type NewSongWay = 'generate' | 'ai' | 'empty' | 'hum';

/** The genre's metres from the brain's list; a genre missing from the list is an error. */
export function metresOfGenre(genres: readonly GenreInfo[], genre: string): readonly TimeSignature[] {
  const found = genres.find((g) => g.genre === genre);
  if (!found) throw new Error(`GET /api/genres does not list the genre "${genre}"`);
  if (found.metres.length === 0) throw new Error(`GET /api/genres lists no metres for the genre "${genre}"`);
  return found.metres;
}

/** The metres the dialog offers (undefined: no picker). The genre's when it has more than 4/4 (generate, AI song); all
 *  three for an empty song (any style can be any metre); none for a hum (a hummed song is 4/4). */
export function metreChoices(genres: readonly GenreInfo[], genre: string, way: NewSongWay): readonly TimeSignature[] | undefined {
  if (way === 'hum') return undefined;
  if (way === 'empty') return TIME_SIGNATURES;
  const metres = metresOfGenre(genres, genre);
  return metres.length > 1 ? metres : undefined;
}

/** The line under Hum for a genre that has other metres: hummed songs are 4/4 (the hum tracker cannot tell metres). */
export function humMetreNote(genres: readonly GenreInfo[], genre: string): string | undefined {
  return metresOfGenre(genres, genre).length > 1 ? 'A hummed song is in 4/4.' : undefined;
}

/** The request's metre field: only when the user picked one. */
export function metreRequest(picked: TimeSignature | undefined): { timeSignature?: TimeSignature } {
  return picked === undefined ? {} : { timeSignature: picked };
}

/** How a song card names the song's metre: "3/4 waltz", "6/8"; nothing for 4/4. */
export function songMetreLabel(song: { readonly timeSignature?: '3/4' | '6/8' }): string | undefined {
  const ts = timeSignatureOf(song);
  if (ts === '3/4') return '3/4 waltz';
  if (ts === '6/8') return '6/8';
  return undefined;
}

/** The picker's option for a metre. */
export function metreOptionLabel(ts: TimeSignature): string {
  if (ts === '4/4') return '4/4';
  if (ts === '3/4') return '3/4 (waltz, three beats a bar)';
  return '6/8 (two beats a bar, each of three eighths)';
}
