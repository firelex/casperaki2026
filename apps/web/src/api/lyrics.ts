// The Lyrics window (apps/brain/src/routes/lyrics.ts; owner 2026-12-05): the song's words by part, and the lyrics
// chat (POST /api/lyrics/chat, streamed to @teamsuzie/ui's ChatThread).
import type { Song } from '@casperaki/song-schema';

import { defaultBrainClient } from './client';

export interface LyricPart {
  /** "verse1", "verse2", "chorus". */
  readonly part: string;
  readonly type: string;
  /** As the writer names it: "Verse 1", "Chorus". */
  readonly label: string;
  /** The section its words are read from and set in (a chorus's words go into every chorus). */
  readonly section: string;
  /** Its words, one per line ("" for a line with no words yet). */
  readonly lines: readonly string[];
}

export const LYRICS_CHAT_ENDPOINT = '/api/lyrics/chat';

export const lyricsApi = {
  parts: (song: Song) => defaultBrainClient.post<{ parts: LyricPart[] }>('/api/lyrics/parts', { song }),
  /** The lyric writer's reasoning in the song's last Write lyrics, one per answer (empty when it kept none). */
  reasoning: (songId: string) => defaultBrainClient.get<{ reasoning: string[] }>(`/api/songs/${encodeURIComponent(songId)}/lyrics-reasoning`),
};
