// Note names as a musician writes them in a key: the 4th of F is Bb, not A# (songs store every black key as a sharp).

import { parseKey, type ParsedKey } from '@casperaki/music-theory';

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const NATURAL = [0, 2, 4, 5, 7, 9, 11] as const;
/** Scale degrees by semitones above the tonic; a minor key's are counted on the minor scale. */
const DEGREES = {
  major: ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'],
  minor: ['1', 'b2', '2', '3', '#3', '4', '#4', '5', '6', '#6', '7', '#7'],
} as const;
/** Tonics stored with a sharp that are written with a flat, and the other way round. */
const USUAL_TONIC: Readonly<Record<ParsedKey['mode'], Readonly<Record<string, string>>>> = {
  major: { 'A#': 'Bb', 'D#': 'Eb', 'G#': 'Ab', 'C#': 'Db' },
  minor: { 'A#': 'Bb', 'D#': 'Eb', Db: 'C#', Gb: 'F#', Ab: 'G#' },
};
/** How many letters above its root a chord note is written, by semitones (a sixth, or a diminished seventh, is 9). */
const CHORD_LETTERS: Readonly<Record<number, number>> = { 0: 0, 2: 1, 14: 1, 3: 2, 4: 2, 5: 3, 17: 3, 6: 4, 7: 4, 8: 4, 9: 5, 10: 6, 11: 6 };

export interface KeySpelling {
  readonly key: ParsedKey;
  /** The key's usual name: "Bb major". */
  readonly name: string;
  /** "b3", "5": a pitch's place in the key. */
  degree(pitch: number): string;
  /** "Bb" for a pitch. */
  note(pitch: number): string;
  /** "Bb4" for a MIDI note. */
  midi(midi: number): string;
  /** A chord note's name: `interval` semitones above `root`. */
  chordNote(root: number, interval: number, diminished: boolean): string;
}

export function spellingOf(keyName: string): KeySpelling {
  const key = parseKey(keyName);
  const stored = /^[A-Ga-g][#b]?/u.exec(keyName)![0];
  const tonic = USUAL_TONIC[key.mode][stored] ?? stored;
  const first = LETTERS.indexOf(tonic[0]!.toUpperCase() as (typeof LETTERS)[number]);
  const degree = (pitch: number) => DEGREES[key.mode][(((pitch - key.tonic) % 12) + 12) % 12]!;
  const letterOf = (pitch: number) => (first + Number(degree(pitch).slice(-1)) - 1) % 7;
  const written = (letter: number, pitch: number) => {
    const off = ((((pitch - NATURAL[letter]!) % 12) + 18) % 12) - 6;
    return { off, name: LETTERS[letter]! + (off < 0 ? 'b'.repeat(-off) : '#'.repeat(off)) };
  };
  return {
    key,
    name: `${tonic} ${key.mode}`,
    degree,
    note: (pitch) => written(letterOf(pitch), pitch).name,
    midi: (midi) => {
      const { off, name } = written(letterOf(midi), midi);
      return `${name}${Math.floor((midi - off) / 12) - 1}`;
    },
    chordNote: (root, interval, diminished) => {
      const up = diminished && interval === 9 ? 6 : CHORD_LETTERS[interval];
      if (up === undefined) throw new Error(`no spelling for a chord note ${interval} semitones above the root`);
      return written((letterOf(root) + up) % 7, root + interval).name;
    },
  };
}
