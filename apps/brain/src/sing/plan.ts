// The singing plan of "Sing" (docs/superpowers/specs/2026-11-25-sing-and-transcribe-design.md, "Who sings what"):
// every vocal is sung by SoulX-Singer, the recipe of the owner's approved demo (owner's decision 2026-11-25: "I want
// the same recipe as in the demo track"). Every section with notes in the Vocal lane (and written lyrics) is sung
// straight from the lane's notes, words and phonemes at the lane's own pitch; the backing lines are the song's
// "Backing vocals 1" and "Backing vocals 2" lanes in those sections, each moved by whole octaves into the singable
// range near the lead (`backingShift`), sung by re-pitching the section's lead take to them.
//
// Pure: reads the song only.

import { generatedSections, generatorParams, playedMelodyOf, sungSections, vocalMelodyShown } from '@casperaki/arrangement';
import {
  backingShift as songBackingShift,
  BackingShiftError,
  currentLines,
  currentParts,
  isTakeFresh,
  partStates,
  laneSungNotes,
  laneTimedNotes,
  leadSungNotes,
  sungSection,
  takeRestAfter,
  takeSections,
  SungNotesError,
  type AIArtifact,
  type Song,
  type SungNote as SongSungNote,
  type TakeLine,
} from '@casperaki/song-schema';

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
  /** `restAfter`: beats from the section's end to the next sung note of the song, the least over every section
   *  sharing its take (song-schema takeRestAfter), null when nothing is sung after any of them; the singer sings the
   *  section's last phrase into that rest (owner, 2026-11-27: "space", the bridge's last note, was cut off at the bar
   *  line). `lines`: a lines re-sing (planLines) sings only `sing` of the section's lines, keeps the others' recordings
   *  (`kept`, the take's recorded lines still matching) and stores the takes with the take's own gain. */
  readonly sections: { segment: string; sectionBars: number; restAfter: number | null; notes: SungNote[]; lines?: SectionLines }[];
  /** Every backing lane with notes in a sung section: its notes moved by `shift` semitones (`backingShift`). */
  readonly backings: { track: string; segment: string; shift: number; notes: BackingNote[] }[];
  /** Sections sung exactly as an earlier one (same length, the same Vocal notes with the same words, the same backing
   *  lines): not sung again, `from`'s takes are reused (owner, 2026-11-25: one chorus is enough when the words are the
   *  same). `sections` and `backings` leave them out. */
  readonly reuses: { segment: string; from: string }[];
}



/** What a lines re-sing does to one sung section: the lines it sings (indexes into the section's current sungLines),
 *  the recordings it keeps of every other line (from the take's recorded lines; `index` is the line's current index),
 *  and the gain the take was stored with (Sing never changes the mix: the new takes are stored at the same gain). */
export interface SectionLines {
  readonly sing: number[];
  readonly kept: { index: number; line: TakeLine }[];
  /** The parts of sung lines kept as recorded (a lyric line not chosen in a line that is sung): the line, the part's
   *  range, the recorded line holding it and the part's room as recorded; the cuts are the rests around it (beats from
   *  the section start; null at the line's start or end). The singer sings the whole line, its recording is kept
   *  between the cuts (owner 2026-12-13). */
  readonly parts: KeptPart[];
  readonly gainDb: number;
}

export interface KeptPart {
  readonly index: number;
  readonly startBeat: number;
  readonly endBeat: number;
  readonly from: TakeLine;
  readonly fitTo: number | null;
  readonly cutBefore: readonly [number, number] | null;
  readonly cutAfter: readonly [number, number] | null;
}

/** A lines re-sing (the Sing task's `lines` option): a section and the indexes of its current parts (currentParts: the
 *  lyric lines of its sung lines, split where a rest lets a re-sing cut) to sing. */
export interface LinesChoice {
  readonly section: string;
  readonly indexes: readonly number[];
}

/** Why a lines re-sing cannot be done (the task's 409 refusal): its code and the message the user sees. */
export class LinesRefusal extends Error {
  constructor(
    readonly code: 'old_take' | 'other_singer' | 'section_changed' | 'no_line' | 'no_take' | 'changed_line_left_out' | 'pickup_changed',
    message: string,
  ) {
    super(message);
    this.name = 'LinesRefusal';
  }
}

export const OLD_TAKE = 'Sung before line takes: sing this section once to re-sing single lines';
export const SECTION_CHANGED = 'The tempo or chords changed: sing the whole section';
export const NO_LINE = 'No sung line there';
export const PICKUP_CHANGED = 'A pickup before the section was added or taken away since it was sung: sing the whole section';
export const OTHER_SINGER = 'This section was sung by another singer: sing the whole section to change the singer';

/** The lead take of a section (its soulx-vocal take on Vocal), undefined when it has none. */
function leadTakeOf(song: Song, segment: string): AIArtifact | undefined {
  const takes = song.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === LEAD_TRACK);
  if (takes.length > 1) throw new Error(`${segment} has ${takes.length} lead takes (${takes.map((a) => a.id).join(', ')}), not one`);
  return takes[0];
}

const EPS = 1e-6;

/**
 * The plan of a lines re-sing (docs/superpowers/specs/2026-12-11-line-takes-design.md, "Re-singing lines"): each
 * chosen section with the sections sharing its take whose sung notes are still the same as its own (the others
 * sharing it keep their take and are left out), sung as Sing sings them (planSinging) but only the chosen lines, the
 * others' recordings kept. `resung`: every re-sung section (reuses too) and the beat ranges of its re-sung lines.
 * Sung with `singerId`, which must be the take's own singer (a line in another voice would not match the others).
 * Refuses (LinesRefusal) a section without a take, a take sung before line takes, a take sung by another singer, a take whose tempo or chords
 * changed, an index that is no current line, and a changed line left out of the choice (its recording is out of
 * date, so it cannot be kept).
 */
export function planLines(song: Song, lines: readonly LinesChoice[], singerId: string): SingPlan & { resung: { segment: string; startBeat: number; endBeat: number }[] } {
  if (lines.length === 0) throw new Error('planLines: no section chosen');
  const groups: { sections: string[]; indexes: number[]; take: AIArtifact }[] = [];
  for (const choice of lines) {
    const label = choice.section;
    const take = leadTakeOf(song, choice.section);
    if (take === undefined) throw new LinesRefusal('no_take', `${label} has no sung take: sing the section first`);
    if (take.lines === undefined) throw new LinesRefusal('old_take', OLD_TAKE);
    if (take.singerId === undefined) throw new Error(`the lead take of ${label} has lines but no singerId`);
    if (take.singerId !== singerId) throw new LinesRefusal('other_singer', OTHER_SINGER);
    if (!isTakeFresh(song, take)) throw new LinesRefusal('section_changed', SECTION_CHANGED);
    // A take with a pickup starts a bar early (its lines' samples count from there): one gained or lost moves them all.
    const pickupNow = currentLines(song, choice.section).some((l) => l.notes.some((n) => n.start < 0));
    if (pickupNow !== (take.leadInBeats !== undefined)) throw new LinesRefusal('pickup_changed', PICKUP_CHANGED);
    const count = asSingError(() => currentParts(song, choice.section)).length;
    if (choice.indexes.length === 0) throw new Error(`planLines: no line chosen in ${label}`);
    for (const k of choice.indexes) if (!Number.isInteger(k) || k < 0 || k >= count) throw new LinesRefusal('no_line', NO_LINE);
    // the sections sharing the take (the same recording) whose sung notes are the same as this one's, their own take
    // fresh: re-sung with it; any other keeps its own take as it is
    const same = asSingError(() => takeSections(song, choice.section));
    const members = same.filter((name) => {
      if (name === choice.section) return true;
      const other = leadTakeOf(song, name);
      return other !== undefined && other.output.sha256 === take.output.sha256 && isTakeFresh(song, other);
    });
    const indexes = [...choice.indexes].sort((a, b) => a - b);
    const shared = groups.find((g) => g.sections.some((x) => members.includes(x)));
    if (shared !== undefined) {
      if (shared.indexes.join(',') !== indexes.join(',')) {
        throw new Error(`planLines: ${shared.sections.join(', ')} and ${choice.section} share one take, but different lines of it were chosen`);
      }
      continue;
    }
    groups.push({ sections: members, indexes, take });
  }
  const base = planSinging(
    song,
    groups.flatMap((g) => g.sections),
  );
  const resung: { segment: string; startBeat: number; endBeat: number }[] = [];
  const sections = base.sections.map((p) => {
    const group = groups.find((g) => g.sections.includes(p.segment));
    if (group === undefined) throw new Error(`planLines: ${p.segment} is sung but was not chosen`);
    const reusing = base.reuses.filter((r) => r.from === p.segment).map((r) => r.segment);
    if ([p.segment, ...reusing].sort().join(',') !== [...group.sections].sort().join(',')) {
      throw new Error(`planLines: ${[p.segment, ...reusing].join(', ')} would be sung as one, but they are the takes ${group.sections.join(', ')} share and others with their own takes`);
    }
    const take = leadTakeOf(song, p.segment)!;
    if (take.gainDb === undefined) throw new Error(`the lead take of ${p.segment} has lines but no gainDb`);
    const current = currentLines(song, p.segment);
    const states = partStates(song, take);
    const chosen = new Set(group.indexes);
    const sing = [...new Set(group.indexes.map((k) => states[k]!.line))].sort((a, b) => a - b);
    const kept: SectionLines['kept'] = [];
    const parts: KeptPart[] = [];
    const leftOut = (index: number) =>
      new LinesRefusal('changed_line_left_out', `Line ${index + 1} of ${p.segment} changed since it was sung, so it cannot be kept: re-sing it too`);
    current.forEach((cur, index) => {
      const own = states.flatMap((st, k) => (st.line === index ? [{ ...st, k }] : []));
      if (!sing.includes(index)) {
        const line = own[0]!.from;
        if (line === undefined || own.some((x) => x.from !== line) || Math.abs(line.startBeat - cur.startBeat) > EPS || Math.abs(line.endBeat - cur.endBeat) > EPS) throw leftOut(index);
        kept.push({ index, line });
        return;
      }
      own.forEach((x, j) => {
        if (chosen.has(x.k)) return;
        if (x.from === undefined) throw leftOut(index);
        const prev = own[j - 1];
        const next = own[j + 1];
        const recorded = x.from.parts?.find((q) => Math.abs(q.startBeat - x.startBeat) < EPS && Math.abs(q.endBeat - x.endBeat) < EPS);
        parts.push({
          index,
          startBeat: x.startBeat,
          endBeat: x.endBeat,
          from: x.from,
          fitTo: recorded !== undefined ? recorded.fitTo : x.fitTo,
          cutBefore: prev === undefined ? null : [prev.endBeat, x.startBeat],
          cutAfter: next === undefined ? null : [x.endBeat, next.startBeat],
        });
      });
    });
    for (const segment of group.sections) {
      for (const k of group.indexes) resung.push({ segment, startBeat: states[k]!.startBeat, endBeat: states[k]!.endBeat });
    }
    return { ...p, lines: { sing, kept, parts, gainDb: take.gainDb } };
  });
  return { ...base, sections, resung };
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

  // Beats from each sung section's end to the next sung note (null: none after), the least over every section sharing
  // its take, sung now or not: takeRestAfter in song-schema, the rule the line takes recompute, so a take sung with
  // `only` naming some of the sections sharing it is fitted, and recorded, as the line staleness reads it.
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
      continue;
    }
    sungAs.set(key, s.name);
    sections.push({ segment: s.name, sectionBars: own.bars.length, restAfter: asSingError(() => takeRestAfter(song, s.name)), notes });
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
