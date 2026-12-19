// Hum the melody of one kind of section in a song (Write melody → Hum, owner 2026-12-19; docs/superpowers/specs/
// 2026-12-19-write-melody-three-ways-design.md): the Hum a song page for that song. The hum is moved into the song's
// key, completed over the song's own chords for that kind, and its 8 bars go into every section of the kind.
import type { Song } from '@casperaki/song-schema';
import { beatsPerBar, FOUR_FOUR, timeSignatureOf } from '@casperaki/song-schema/time-signature';

import type { BeatNote } from '../api/hum';

const PCS: Readonly<Record<string, number>> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
export const HUM_BARS = 8;
/** A hum is in common time by design (8 bars of four beats, as the brain's hum route says): the click, the count-in
 *  and the bars of the hum page. */
export const HUM_METRE = FOUR_FOUR;
/** Beats in a bar of the hum. */
export const HUM_BEATS_IN_BAR = beatsPerBar(HUM_METRE);

/** A key's major tonic as a pitch class ("Am" → 0: a minor key's relative major). */
function majorTonic(key: string): number {
  const m = /^([A-G][#b]?)(m?)$/u.exec(key);
  if (!m || PCS[m[1]!] === undefined) throw new Error(`"${key}" is not a key like C, Eb or F#m`);
  return (PCS[m[1]!]! + (m[2] ? 3 : 0)) % 12;
}

/** The semitones that move a melody in key `from` to key `to`: the nearest way, -6 to +5. */
export function keyShift(from: string, to: string): number {
  const d = (((majorTonic(to) - majorTonic(from)) % 12) + 12) % 12;
  return d > 5 ? d - 12 : d;
}

export const transposed = (notes: readonly BeatNote[], shift: number): BeatNote[] => notes.map((n) => ({ ...n, midi: n.midi + shift }));

/** The hum page's 16 half-bar chords for the song's first section of `type`: its first 8 bars, again from its start
 *  when it is shorter. */
export function halfBarChords(song: Song, type: string): string[] {
  const metre = timeSignatureOf(song);
  if (metre !== HUM_METRE) throw new Error(`A hummed melody is in ${HUM_METRE} (8 bars of four beats); this song is in ${metre}.`);
  const seg = song.songStructure.find((s) => (/^[A-Za-z]+?(?=\d*$)/u.exec(s.name)?.[0] ?? s.name) === type);
  if (!seg) throw new Error(`the song has no ${type} section`);
  const out: string[] = [];
  for (let bar = 0; bar < HUM_BARS; bar++) {
    const chords = seg.bars[bar % seg.bars.length]!.chords;
    if (chords.length === 0) throw new Error(`bar ${(bar % seg.bars.length) + 1} of ${seg.name} has no chord`);
    out.push(chords[0]!, chords[Math.floor(chords.length / 2)]!);
  }
  return out;
}

/** The hummed melody as the song takes it (beats from the section start, inside its 8 bars). */
export function songNotesOf(melody: readonly BeatNote[]): { start: number; duration: number; midi: number }[] {
  const end = HUM_BARS * HUM_BEATS_IN_BAR;
  return melody.filter((n) => n.beat >= 0 && n.beat < end).map((n) => ({ start: n.beat, duration: Math.min(n.duration, end - n.beat), midi: n.midi }));
}
