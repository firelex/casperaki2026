// What the casting writer knows about the song and the singer: plain facts it grounds the talk in.

import { GENRE_LABELS, SongGenreSchema, type Song } from '@casperaki/song-schema';

import { lyricLines, lyricLinesWithWords, songTiming } from '../video/videoInput.js';
import type { ListeningNotes } from './listening.js';
import { musicFacts, plainSound } from './musicFacts.js';
import { cutLyrics, cutSections, performanceCut } from './performanceCut.js';
import { rappedSections } from './video.js';

export interface CastingFacts {
  readonly title: string;
  /** The genre's name; null when the song has none. */
  readonly genre: string | null;
  readonly bpm: number;
  /** The song's key, as the song has it (e.g. "C major"). */
  readonly key: string;
  /** The instruments of the arrangement, by name, each once. */
  readonly instruments: readonly string[];
  /** The sections the casting's performance sings (the recut song, performanceCut.ts), in order. */
  readonly performedSections: readonly string[];
  /** Every lyric line the performance sings, in order; none for a song without words. */
  readonly performedLyrics: readonly string[];
  readonly tempoWord: 'slow' | 'mid-tempo' | 'fast';
  /** The song's sections in order, by name. */
  readonly sections: readonly string[];
  /** Up to four lyric lines: the first chorus's (else the song's first lines); none for a song without words. */
  readonly quotes: readonly string[];
  readonly singerName: string;
  /** What the person who added the singer wrote about the voice; null when nothing was written. */
  readonly singerDescription: string | null;
  /** The name of the avatar that performs (the singer's look). */
  readonly avatarName: string;
  /** The singer's back story as the user wrote it (who they are, who created them, where from), or null. */
  readonly backstory: string | null;
  /** Facts about the music, from the song file (musicFacts.ts): sounds, what the chorus adds, melody, hook, build. */
  readonly music: readonly string[];
  /** How to refer to the singer, from the avatar's body (avatars/pronouns.ts). */
  readonly pronouns: string;
  /** What a music-listening model heard in the song (listening.ts): impressions, beside the exact facts above. */
  readonly listening: ListeningNotes;
}

/** `title`: the project's title (songs keep theirs with the project). */
/** Whether a section (by its display name) is a chorus: "Chorus", "Chorus 2" — not "Pre-chorus" or "Post-chorus". */
export function isChorus(name: string): boolean {
  return /^chorus\b/iu.test(name.trim());
}

/** Up to four lyric lines: the first chorus's, else the song's first lines; none for a song without words. */
export function pickQuotes(lines: readonly { text: string; startSeconds: number }[], sections: readonly { name: string; startSeconds: number; endSeconds: number }[]): string[] {
  const chorus = sections.find((s) => isChorus(s.name));
  const inChorus = chorus ? lines.filter((l) => l.startSeconds >= chorus.startSeconds && l.startSeconds < chorus.endSeconds) : [];
  return (inChorus.length > 0 ? inChorus : lines).slice(0, 4).map((l) => l.text);
}

export function castingFacts(song: Song, title: string, singer: { name: string; description: string | null }, avatarName: string, backstory: string | null, pronouns: string, listening: ListeningNotes): CastingFacts {
  const { sections } = songTiming(song);
  const lines = lyricLines(song);
  const quotes = pickQuotes(lines, sections);
  const cut = performanceCut(sections, rappedSections(song));
  if (!title.trim()) throw new Error('casting: the song has no title; give it one first');
  let genre: string | null = null;
  if (song.genre) {
    const g = SongGenreSchema.safeParse(song.genre);
    if (!g.success) throw new Error(`casting: the song's genre "${song.genre}" is not a known genre`);
    genre = GENRE_LABELS[g.data];
  }
  return {
    title: title.trim(),
    genre,
    bpm: song.bpm,
    key: song.key,
    // In plain words, by family (owner 2026-12-07: never our track names, "PopStrings").
    instruments: song.instrumentDefinitions.filter((d) => d.name !== 'Vocal' && !d.name.startsWith('Backing vocals')).map((d) => {
        if (!d.type) throw new Error(`casting: the track "${d.name}" has no instrument type`);
        return plainSound(d.type);
      }).filter((n, i, all) => all.indexOf(n) === i),
    performedSections: cutSections(cut, sections).map((s) => s.name),
    music: musicFacts(song, cutSections(cut, sections.map((s, i) => ({ ...s, segment: song.songStructure[i]!.name }))).map((s) => s.segment)),
    performedLyrics: cutLyrics(cut, lyricLinesWithWords(song)).map((l) => l.text),
    tempoWord: song.bpm < 95 ? 'slow' : song.bpm < 115 ? 'mid-tempo' : 'fast',
    sections: sections.map((s) => s.name),
    quotes,
    singerName: singer.name,
    singerDescription: singer.description,
    avatarName,
    backstory: backstory?.trim() ? backstory.trim() : null,
    pronouns,
    listening,
  };
}
