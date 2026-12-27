// Empty songs (owner 2026-11-29: "allow empty new songs, I want to upload a backing track, then record vocals and
// export"): a song with no generated tracks, made from its style, key and tempo. It keeps a generator block (style,
// key, tempo, seed) like any song, so the track options and the mix find their genre, but its generator is "empty":
// nothing is regenerated from it. Any style may be in any of the three metres (the song and its generator block keep
// it, as a generated song does). It starts as one 8-bar section ("part1") and grows by 8-bar sections ("part2", ...)
// to hold its uploaded tracks (coverUserAudio); it never shrinks.

import { parseKey } from '@casperaki/music-theory';
import { EMPTY_SONG_GENERATOR, FOUR_FOUR, isEmptySong, parseSong, parseTimeSignature, pulsesPerBar, secondsPerBar, timeSignatureOf, userAudioTracks, userAudioWindow, withTimeSignature, type Song, type TimeSignature } from '@casperaki/song-schema';

export { EMPTY_SONG_GENERATOR, isEmptySong };

/** The length of each of an empty song's sections. */
export const EMPTY_SECTION_BARS = 8;

/** An empty section's bars: no chords in common time (as before metres); in three-four and six-eight, whose bars need a
 *  chord a pulse, the key's tonic chord on every pulse. */
const section = (n: number, key: string, ts: TimeSignature) => ({
  name: `part${n}`,
  type: 'part',
  bars: Array.from({ length: EMPTY_SECTION_BARS }, () => ({ chords: ts === FOUR_FOUR ? [] : Array.from({ length: pulsesPerBar(ts) }, () => tonicChord(key)) })),
});

/** The chord on a key's tonic ("A" in A major, "F#m" in F# minor). Throws on a key it cannot read. */
export function tonicChord(key: string): string {
  const { mode } = parseKey(key);
  const root = /^([A-Ga-g])([#b]?)/u.exec(key)!;
  return `${root[1]!.toUpperCase()}${root[2]!}${mode === 'minor' ? 'm' : ''}`;
}
const emptyArrangement = () => ({ instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} });

/** A new empty song in the metre `timeSignature` (stored on the song and its generator block only when it is not common
 *  time). */
export function emptySong(o: { genre: string; key: string; bpm: number; seed: string | number; timeSignature: TimeSignature }): Song {
  const ts = parseTimeSignature(o.timeSignature);
  const params = withTimeSignature({ genre: o.genre, key: o.key, bpm: o.bpm, params: {} }, ts);
  return parseSong(withTimeSignature({
    key: o.key,
    bpm: o.bpm,
    genre: o.genre,
    songStructure: [section(1, o.key, ts)],
    arrangement: { part1: emptyArrangement() },
    instrumentDefinitions: [],
    aiArtifacts: [],
    generator: { name: EMPTY_SONG_GENERATOR, seed: o.seed, params },
  }, ts));
}

/** An empty song with as many 8-bar sections as its uploaded tracks need (a generated song as it is). */
export function coverUserAudio(song: Song): Song {
  if (!isEmptySong(song)) return song;
  const secPerBar = secondsPerBar(timeSignatureOf(song), song.bpm);
  const end = Math.max(0, ...userAudioTracks(song).map((a) => {
    const w = userAudioWindow(a);
    return w.startSec + w.lengthSec;
  }));
  const bars = song.songStructure.reduce((n, s) => n + s.bars.length, 0);
  const need = Math.ceil((end / secPerBar - bars) / EMPTY_SECTION_BARS);
  if (need <= 0) return song;
  const sections = Array.from({ length: need }, (_, i) => section(song.songStructure.length + i + 1, song.key, timeSignatureOf(song)));
  return parseSong({
    ...song,
    songStructure: [...song.songStructure, ...sections],
    arrangement: { ...song.arrangement, ...Object.fromEntries(sections.map((s) => [s.name, emptyArrangement()])) },
  });
}
