// The singing plan of "Sing" (docs/superpowers/specs/2026-11-25-sing-and-transcribe-design.md, "Who sings what"):
// every vocal is sung by SoulX-Singer, the recipe of the owner's approved demo (owner's decision 2026-11-25: "I want
// the same recipe as in the demo track"). Every section with notes in the Vocal lane (and written lyrics) is sung
// straight from the lane's notes, words and phonemes at the lane's own pitch; the backing lines are the song's
// "Backing vocals 1" and "Backing vocals 2" lanes in those sections, each moved by whole octaves into the singable
// range near the lead (`backingShift`), sung by re-pitching the section's lead take to them.
//
// Pure: reads the song only.

import { generatedSections, generatorParams, playedMelodyOf, sungSections, vocalMelodyShown } from '@casperaki/arrangement';
import { backingShift as songBackingShift, BackingShiftError, laneSungNotes, laneTimedNotes, leadSungNotes, restAfterOf, sungSection, SungNotesError, type Song, type SungNote as SongSungNote } from '@casperaki/song-schema';

/** A failure the user sees as the Sing task's reason. */
export class SingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SingError';
  }
}

export const LEAD_TRACK = 'Vocal';
export const BACKING_TRACKS = ['Backing vocals 1', 'Backing vocals 2'] as const;

/** A note of the Vocal lane as SoulX sings it (song-schema sung-lines.ts). */
export type SungNote = SongSungNote;

/** A backing line's note: beats from the section start, the pitch it is sung at. */
export interface BackingNote {
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

export interface SingPlan {
  /** Every sung section in song order, with the Vocal lane's notes (the melody sung, kept exactly as written). */
  /** `restAfter`: beats from the section's end to the next sung note of the song, the least over every place its take
   *  is played (its reuses), null when nothing is sung after any of them; the singer sings the section's last phrase
   *  into that rest (owner, 2026-11-27: "space", the bridge's last note, was cut off at the bar line). */
  readonly sections: { segment: string; sectionBars: number; restAfter: number | null; notes: SungNote[] }[];
  /** Every backing lane with notes in a sung section: its notes moved by `shift` semitones (`backingShift`). */
  readonly backings: { track: string; segment: string; shift: number; notes: BackingNote[] }[];
  /** Sections sung exactly as an earlier one (same length, the same Vocal notes with the same words, the same backing
   *  lines): not sung again, `from`'s takes are reused (owner, 2026-11-25: one chorus is enough when the words are the
   *  same). `sections` and `backings` leave them out. */
  readonly reuses: { segment: string; from: string }[];
}



/** A lane's vocal notes in a section with their words and phonemes (beats from the section start); a note without
 *  either is a SingError ("write lyrics first"). */
export function laneNotes(song: Song, segment: string, track: string): SungNote[] {
  return asSingError(() => laneSungNotes(song, segment, track));
}

/** song-schema's SungNotesError (a note without a word or phonemes) is the Sing task's reason: a SingError. */
function asSingError<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof SungNotesError || e instanceof BackingShiftError) throw new SingError(e.message);
    throw e;
  }
}

/** A lane's vocal notes in a section, pitch and timing only (backing lanes carry the lead's words, not their own; a
 *  melody before its lyrics are written has none). */
export function lanePitches(song: Song, segment: string, track: string): BackingNote[] {
  return laneTimedNotes(song, segment, track);
}

/**
 * Throws SingError naming the first of `sections` (working-song names) that the song as its generator makes it does
 * not have by that name and bar count: a section renamed, added, duplicated or resized in the editor. The sung melody
 * and the written lyrics are recorded by the generator's section names and replayed through it, so such a section
 * cannot be sung (or transcribed) into the song.
 */
export function checkSectionsGenerated(song: Song, sections: readonly string[]): void {
  const generated = generatedSections(generatorParams(song));
  for (const name of sections) {
    const own = song.songStructure.find((s) => s.name === name);
    if (!own) throw new Error(`checkSectionsGenerated: the song has no section "${name}"`);
    const gen = generated.find((s) => s.name === name);
    if (!gen) {
      throw new SingError(`The section ${name} was added or renamed in the editor, so it cannot be sung: only sections as the song was generated can be`);
    }
    if (gen.bars !== own.bars.length) {
      throw new SingError(
        `The section ${name} has ${own.bars.length} bars, but ${gen.bars} as the song was generated (resized in the editor), so it cannot be sung`,
      );
    }
  }
}

/** Whole-octave shift a backing line takes (song-schema backingShift); no shift fits → SingError. */
export function backingShift(line: readonly number[], lead: readonly number[], where: string): number {
  try {
    return songBackingShift(line, lead, where);
  } catch (e) {
    if (e instanceof BackingShiftError) throw new SingError(e.message);
    throw e;
  }
}

/** A section's lead notes as the singer gets them: the singer's phrasing (owner 2026-12-06) in songs made with the
 *  rule, the stressed syllable getting the length (stress-lengths.ts in @casperaki/arrangement); `phrased` false (the
 *  notes as written) in songs made before. The lane, the piano roll, keeps the melody as written; the Studio shows
 *  these in its As sung view. */
export function sungNotesOf(song: Song, segment: string): { phrased: boolean; notes: SungNote[] } {
  generatorParams(song); // a song without a generator block throws here, as it always did
  return asSingError(() => leadSungNotes(song, segment));
}

/** Who sings what (see the file comment): every section with a melody, or only those of `only` (the sections the
 *  user chose). Throws SingError without a melody, for a chosen section that has none, without written lyrics for every sung
 *  section, with a sung section the generator does not make (`checkSectionsGenerated`), or with a backing line no
 *  octave puts in the singable range. */
export function planSinging(song: Song, only?: readonly string[]): SingPlan {
  const all = vocalMelodyShown(song) ? sungSections(song) : [];
  if (all.length === 0) throw new SingError('Write a melody first');
  if (only !== undefined) {
    if (only.length === 0) throw new SingError('Choose a section to sing');
    const missing = only.filter((n) => !all.some((s) => s.name === n));
    if (missing.length) throw new SingError(`${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no melody to sing`);
  }
  const sung = only === undefined ? all : all.filter((s) => only.includes(s.name));
  checkSectionsGenerated(
    song,
    sung.map((s) => s.name),
  );
  // Read raw: writtenLyricsOf's schema rejects an empty line list with its own error, and an empty list means the
  // section has no written words ("Write lyrics first").
  const lyrics = (generatorParams(song).params?.['lyrics'] ?? {}) as Readonly<Record<string, readonly unknown[] | undefined>>;
  if (sung.some((s) => !lyrics[s.name]?.length)) throw new SingError('Write lyrics first');

  // Beats from each sung section's end to the next sung note (null: none after): restAfterOf in song-schema, the
  // same rule the line takes use. The rest runs to the next section with a melody, sung now or not.
  const least = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));
  const sections: SingPlan['sections'] = [];
  const backings: SingPlan['backings'] = [];
  const reuses: SingPlan['reuses'] = [];
  const sungAs = new Map<string, string>(); // what a section sings (its key) -> the first section that sings it
  for (const s of sung) {
    const own = song.songStructure.find((x) => x.name === s.name)!;
    const { key, notes, backings: shifted } = asSingError(() => sungSection(song, s.name));
    const lines: SingPlan['backings'] = shifted.map((b) => ({ ...b, segment: s.name }));
    const first = sungAs.get(key);
    if (first !== undefined) {
      reuses.push({ segment: s.name, from: first });
      const i = sections.findIndex((x) => x.segment === first);
      sections[i] = { ...sections[i]!, restAfter: least(sections[i]!.restAfter, restAfterOf(song, s.name)) };
      continue;
    }
    sungAs.set(key, s.name);
    sections.push({ segment: s.name, sectionBars: own.bars.length, restAfter: restAfterOf(song, s.name), notes });
    backings.push(...lines);
  }
  return { sections, backings, reuses };
}

/** The sections to sing (`only`, else every section with a melody) whose lead is a played melody with notes that have
 *  no word (spec 2026-12-11-midi-keyboard-note-entry: words go onto played notes only through Refit lyrics or typed on
 *  them, owner 2026-12-11), in song order: how many notes lack one, of how many. Sing refuses them. */
export function playedNotesWithoutWords(song: Song, only?: readonly string[]): { section: string; without: number; notes: number }[] {
  const played = playedMelodyOf(generatorParams(song).params);
  const sung = only ?? sungSections(song).map((s) => s.name);
  return sung.flatMap((section) => {
    const notes = played[section];
    const without = notes?.filter((n) => n.word === undefined).length ?? 0;
    return notes && without > 0 ? [{ section, without, notes: notes.length }] : [];
  });
}
