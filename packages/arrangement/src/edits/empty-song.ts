// Empty songs (owner 2026-11-29: "allow empty new songs, I want to upload a backing track, then record vocals and
// export"): a song with no generated tracks, made from its style, key and tempo. It keeps a generator block (style,
// key, tempo, seed) like any song, so the track options and the mix find their genre, but its generator is "empty":
// nothing is regenerated from it. It starts as one 8-bar section ("part1") and grows by 8-bar sections ("part2", ...)
// to hold its uploaded tracks (coverUserAudio); it never shrinks.

import { EMPTY_SONG_GENERATOR, isEmptySong, parseSong, userAudioTracks, userAudioWindow, type Song } from '@casperaki/song-schema';

export { EMPTY_SONG_GENERATOR, isEmptySong };

/** The length of each of an empty song's sections. */
export const EMPTY_SECTION_BARS = 8;
const BEATS_PER_BAR = 4;

const section = (n: number) => ({ name: `part${n}`, type: 'part', bars: Array.from({ length: EMPTY_SECTION_BARS }, () => ({ chords: [] })) });
const emptyArrangement = () => ({ instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} });

/** A new empty song. */
export function emptySong(o: { genre: string; key: string; bpm: number; seed: string | number }): Song {
  return parseSong({
    key: o.key,
    bpm: o.bpm,
    genre: o.genre,
    songStructure: [section(1)],
    arrangement: { part1: emptyArrangement() },
    instrumentDefinitions: [],
    aiArtifacts: [],
    generator: { name: EMPTY_SONG_GENERATOR, seed: o.seed, params: { genre: o.genre, key: o.key, bpm: o.bpm, params: {} } },
  });
}

/** An empty song with as many 8-bar sections as its uploaded tracks need (a generated song as it is). */
export function coverUserAudio(song: Song): Song {
  if (!isEmptySong(song)) return song;
  const secPerBar = (BEATS_PER_BAR * 60) / song.bpm;
  const end = Math.max(0, ...userAudioTracks(song).map((a) => {
    const w = userAudioWindow(a);
    return w.startSec + w.lengthSec;
  }));
  const bars = song.songStructure.reduce((n, s) => n + s.bars.length, 0);
  const need = Math.ceil((end / secPerBar - bars) / EMPTY_SECTION_BARS);
  if (need <= 0) return song;
  const sections = Array.from({ length: need }, (_, i) => section(song.songStructure.length + i + 1));
  return parseSong({
    ...song,
    songStructure: [...song.songStructure, ...sections],
    arrangement: { ...song.arrangement, ...Object.fromEntries(sections.map((s) => [s.name, emptyArrangement()])) },
  });
}
