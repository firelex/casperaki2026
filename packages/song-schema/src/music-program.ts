// Songs made by a music program (Casperaki's "Make song", docs/music-code-studio.md): a Lua program in the music
// library's language ran once, and its notes became the song's tracks. The generator block names this, so nothing
// regenerates the program's parts from patterns (the edits that would are refused), and it keeps the program, its seed
// and its length so the song can be made again.

export const MUSIC_PROGRAM_GENERATOR = '@casperaki/song-script.music';

/** The generator params (generator.params.params) a music-program song keeps. */
export const MUSIC_PROGRAM_PARAM = 'musicProgram';

export interface MusicProgramParams {
  /** The program's text, as it was when the song was made. */
  readonly code: string;
  /** The seed its random choices came from. */
  readonly seed: number;
  /** The song's length in bars. */
  readonly bars: number;
}

export function isMusicProgramSong(song: { readonly generator?: { readonly name?: string | undefined } | undefined }): boolean {
  return song.generator?.name === MUSIC_PROGRAM_GENERATOR;
}
