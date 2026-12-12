// The section types of a song, as the generator names its sections ("chorus1" is a chorus, "preChorus2" a pre-chorus).
// The same list as @casperaki/arrangement's SECTION_TYPES (structure/index.ts), which checks every generated name; it
// lives here too because the song data (genres.ts) and the lane names (vocal-lanes.ts) need it and song-schema cannot
// depend on arrangement. engine-adapter's tests check the two lists agree.
//
// Section names are free text once a song exists: a user can rename "chorus1" to "Hook", and an empty song's sections
// are "part1", "part2"... So a section's type is told, when it can be, from the type the song stores on the section
// (songStructure[i].type, optional) and else from its name; a section whose type cannot be told has none.

export const SONG_SECTION_TYPES = ['intro', 'verse', 'preChorus', 'chorus', 'bridge', 'break', 'outro'] as const;
export type SongSectionType = (typeof SONG_SECTION_TYPES)[number];

/** Section types whose every section has words of its own (Write lyrics writes each verse apart); the others sing the
 *  same words every time. */
export const OWN_WORDS_TYPES: ReadonlySet<string> = new Set(['verse']);

export function isSongSectionType(t: string): t is SongSectionType {
  return (SONG_SECTION_TYPES as readonly string[]).includes(t);
}

const BY_LOWER = new Map(SONG_SECTION_TYPES.map((t) => [t.toLowerCase(), t]));
const SECTION_NAME = new RegExp(`^(${SONG_SECTION_TYPES.join('|')})(?:\\s*\\d.*)?$`, 'iu');

/** The type a section name says, ignoring case: a type, then nothing or a number, with or without a space between
 *  ("chorus1", "Chorus 2", "INTRO"). Undefined for any other name ("Hook", "part1", "chorusX"). */
export function sectionTypeOfName(name: string): SongSectionType | undefined {
  const m = SECTION_NAME.exec(name.trim());
  return m ? BY_LOWER.get(m[1]!.toLowerCase()) : undefined;
}

/** The type of section `segment` of a song: the type stored on the section when it is a known one (ignoring case),
 *  else the type its name says; undefined when neither tells it. */
export function sectionTypeOfSegment(
  song: { readonly songStructure: readonly { readonly name: string; readonly type?: string | undefined }[] },
  segment: string,
): SongSectionType | undefined {
  const stored = song.songStructure.find((s) => s.name === segment)?.type;
  const fromStored = stored === undefined ? undefined : BY_LOWER.get(stored.trim().toLowerCase());
  return fromStored ?? sectionTypeOfName(segment);
}
