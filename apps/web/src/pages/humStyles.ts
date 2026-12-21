import { genreTempoRange, humSongOffered, type SongGenre } from "@casperaki/song-schema/genres";

import { GENRE_LABELS } from "../types/genres";

/** The styles Hum a song offers: every genre Hum is offered for (humSongOffered, as in the New song dialog: not
 *  children's songs), the recipe genres (Casperaki styles) included; its tempo range, and
 *  whether the hummed tempo (`bpm`; undefined before anything is hummed) fits it. */
export function humStyles(bpm: number | undefined): { genre: SongGenre; label: string; ok: boolean; range: string }[] {
  return (Object.keys(GENRE_LABELS) as SongGenre[]).filter(humSongOffered).map((g) => {
    const r = genreTempoRange(g);
    return { genre: g, label: GENRE_LABELS[g], ok: bpm !== undefined && bpm >= r.min && bpm <= r.max, range: `${r.min}–${r.max}` };
  });
}
