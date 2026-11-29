// The section types of a song, as the generator names its sections ("chorus1" is a chorus, "preChorus2" a pre-chorus).
// The same list as @casperaki/arrangement's SECTION_TYPES (structure/index.ts), which checks every generated name; it
// lives here too because the song data (genres.ts) and the lane names (vocal-lanes.ts) need it and song-schema cannot
// depend on arrangement. engine-adapter's tests check the two lists agree.

export const SONG_SECTION_TYPES = ['intro', 'verse', 'preChorus', 'chorus', 'bridge', 'break', 'outro'] as const;
export type SongSectionType = (typeof SONG_SECTION_TYPES)[number];

const SECTION_NAME = new RegExp(`^(${SONG_SECTION_TYPES.join('|')})(\\d.*)?$`, 'u');

/** The type of a section from its name: the type, then nothing or a number ("chorus1"). Throws for any other name. */
export function sectionTypeOf(name: string): SongSectionType {
  const m = SECTION_NAME.exec(name);
  if (!m) throw new Error(`"${name}" is not a section name of a known type (a type, then an optional number; types: ${SONG_SECTION_TYPES.join(', ')})`);
  return m[1] as SongSectionType;
}

export function isSongSectionType(t: string): t is SongSectionType {
  return (SONG_SECTION_TYPES as readonly string[]).includes(t);
}
