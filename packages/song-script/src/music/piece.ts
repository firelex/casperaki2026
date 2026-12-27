// What a music program makes when it runs for a song (docs/music-code-studio.md): its tempo, length, sections and
// every note and drum hit, with the settings they were played with. The page sends this to the brain, which turns
// it into a Casperaki song ("Make song"). Only plain values, so it crosses from the Web Worker and over HTTP as it is.

/** Ticks to a beat, as the music library counts time (music.lua TICKS). */
export const TICKS_PER_BEAT = 960;

/** The studio's sounds a program can name, as the brain lists them (GET /api/music-code/sounds). */
export interface StudioSounds {
  /** Every library sound a track can play, by its name ("Round Walrus"); a program writes "studio.Round Walrus". */
  readonly instruments: readonly string[];
  /** The drum kits, by name ("Techno"); a program writes "studio.kit.Techno". */
  readonly kits: readonly string[];
  /** The studio's version of each common name (bass, lead, pad, keys, pluck, strings, brass, organ): a library sound. */
  readonly common: Readonly<Record<string, string>>;
}

/** The settings a note was played with (null: not set). Times in beats, as the program wrote them. */
export interface PieceSettings {
  readonly attack: number | null;
  readonly release: number | null;
  readonly pan: number | null;
  readonly cutoff: number | null;
  readonly reverb: number | null;
  readonly echo: number | null;
  readonly chorus: number | null;
  readonly echoTime: number | null;
}

/** One note or drum hit. */
export interface PieceNote {
  readonly loop: string;
  /** The bar it starts in (from 1) and the tick inside that bar (from 0). */
  readonly bar: number;
  readonly tick: number;
  /** How long it lasts, in ticks. */
  readonly length: number;
  readonly kind: 'note' | 'drum';
  /** The sound as the program named it: "bass", "studio.Round Walrus", or for a drum its name ("kick", "hat"). */
  readonly asked: string;
  /** A note's library sound ("Round Walrus"); for a drum, the drum's name. */
  readonly sound: string;
  /** A note's MIDI pitch; null for a drum. */
  readonly pitch: number | null;
  /** A drum's kit as the loop named it ("Techno"), or null when the loop names none. */
  readonly kit: string | null;
  /** How loud: the loop's volume times its accents and fades (0 to 1.4; 1 is a plain note at full volume). */
  readonly volume: number;
  /** Index into MusicPiece.settings. */
  readonly settings: number;
}

export interface PieceSection {
  readonly name: string;
  readonly bars: number;
}

export interface MusicPiece {
  /** Beats a minute. */
  readonly bpm: number;
  /** True when the program never called tempo(): the music library's own tempo (120) then, as in the console. */
  readonly tempoUnset: boolean;
  readonly beatsPerBar: number;
  /** How many bars the song has: the arrangement's, or the number chosen when the program has none. */
  readonly bars: number;
  /** The program's arrangement (arrange { ... }), or null without one. */
  readonly arrangement: { readonly repeat: boolean; readonly sections: readonly PieceSection[] } | null;
  /** The loops, in the order the program made them. */
  readonly loops: readonly string[];
  readonly notes: readonly PieceNote[];
  readonly settings: readonly PieceSettings[];
  /** The music library's own reports: loops that failed and went silent for a cycle, and the like. */
  readonly reports: readonly string[];
  /** The seed the random choices came from. */
  readonly seed: number;
  /** The program has _draw, _update or _update60 (pictures, which a song cannot keep). */
  readonly drawsPictures: boolean;
}
