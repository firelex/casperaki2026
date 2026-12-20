// Vocal edits: the words of a song (written lyrics) and a new melody for a section type, recorded in the generator
// block and applied to the working song section by section, throughout the song
// (docs/superpowers/specs/2026-11-24-written-lyrics-design.md).
//
// The brain writes the words (a language model); this module is pure: it says which lines the melody has, checks
// nothing itself (see vocals/written-lyrics.ts) and splices regenerated sections into the working song.

import { ADLIBS_TRACK, baseGenre, generationRecipe, genreRecipe, OWN_WORDS_TYPES, parseSong, sectionFingerprintForLines, SUNG_TAKE_KINDS, vocalTakeFingerprint, Sha256Schema, TakeLineSchema, type AIArtifact, type Song, type TakeLine } from '@casperaki/song-schema';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { generatorContext, RECIPE_LESSONS_PARAM, type GenerateParams } from '../context.js';
import { userChorusOf } from '../hum/user-chorus.js';
import { createRng } from '@casperaki/music-theory';

import { orchestrate, vocalSelections } from '../orchestrate/index.js';
import { rapSections } from './rap.js';
import { LYRIC_RHYTHMS_PARAM, lyricRhythmsOf, RHYTHM_VARIANTS_PARAM, rhythmVariantsOf } from '../vocals/lyric-rhythms.js';
import { drawRhythm, expandMergedToSegmentIn, rhythmPool, type MergedPrecedent } from '../vocals/precedents.js';
import { precedentNotes, precedentNotesOn } from '../vocals/catchy/measure.js';
import { songGrid, songProfile } from '../vocals/catchy/metre-melody.js';
import { notesAsPrecedent, recutFitIn, recutRhythmIn, type RecutRhythm } from '../vocals/recut.js';
import { ECHO_TYPES, MAX_LINE_SYLLABLES } from '../vocals/free-lyrics.js';
import { lyricLines, type LyricLine } from '../vocals/lyric-lines.js';
import { CHOSEN_MELODIES_PARAM, chosenMelodiesOf } from '../vocals/catchy/choose.js';
import { MELODY_VARIANTS_PARAM, melodyVariantsOf } from '../vocals/melody-variants.js';
import { aiLinesFor, aiMelodyOf, wordsOnAiMelody } from '../vocals/ai-melody.js';
import { refitLyrics, type PlayedNote } from './played-melody.js';
import { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, SungMelodySchema, sungMelodyOf, type SungMelody, type SungNote } from '../vocals/sung-melody.js';
import { SUNG_AS_PARAM, sungAsOf } from '@casperaki/song-schema/sung-melody';
import { VOCAL_MELODY_PARAM, vocalMelodyShownIn } from '../vocals/vocal-melody.js';
import { HELD_NOTES_PARAM, heldNotesOf, LYRIC_LINE_STARTS_PARAM, lyricLineStartsOf, lineStressClashes, lineWordSplits, pronounce, sungLineSyllables, typedSyllables, wordsOf as wordsOfLine, withoutLineStarts, WRITTEN_LYRICS_PARAM, writtenLyricsOf, type WrittenLyrics } from '../vocals/written-lyrics.js';
import { chosenOfType, chosenOrder, isChosenType, withChosenAgain, withChosenMelodies } from './catchy-edits.js';
import { actionGapsOkOn, childrenMelodyOkIn, isChildren } from '../vocals/catchy/children-rules.js';
import { chordsOf, cutChildrenWords, metreRhythmsAt, NoMelodyError } from '../vocals/catchy/choose.js';
import { profileOf } from '../vocals/catchy/melody-profile.js';
import { pitchMeasuresOn, strongBeatsOnChordsOn } from '../vocals/catchy/profile-rules.js';
import { termOn } from '../vocals/catchy/rule-audit.js';
import { childrenTunes, fitWordsToTuneIn, lineSyllableCount, TuneFitError } from '../vocals/catchy/children-words.js';
import { withChildrenTune } from '../vocals/catchy/children-tunes.js';
import { hasMarks, splitMarks, SUB_PHRASES_PARAM, subPhrasesOf, type LineMarks } from '../vocals/sub-phrases.js';
import { hasPhrasing } from '../vocals/catchy/params.js';
import { generatorParams, spliceTrack, TrackEditError } from './track-edits.js';
import { followsMelodyTrack } from '../arrangement-polish/follow-melody.js';
import { beatsPerBar, FOUR_FOUR, lineBeats, timeSignatureOf, type TimeSignature } from '@casperaki/song-schema/time-signature';

export const LEAD_VOCAL_TRACK = 'Vocal';
/** Tries for a melody that differs from the current one before giving up. */
const MELODY_TRIES = 12;

export interface SungSection {
  /** Section name (generator name). */
  readonly name: string;
  /** Section type ("verse", "chorus", …). */
  readonly type: string;
  readonly lines: readonly LyricLine[];
  /** The words sung now, one string per line. */
  readonly words: readonly string[];
}

/** The song's sung sections in order, with their lyric lines and current words. */
export function sungSections(song: Song): SungSection[] {
  const out: SungSection[] = [];
  for (const seg of song.songStructure) {
    const bars = song.arrangement[seg.name]?.overrides?.[LEAD_VOCAL_TRACK]?.bars ?? [];
    const lines = lyricLines(bars, timeSignatureOf(song));
    if (lines.length === 0) continue;
    const syllable = (barIndex: number, beat: number): string => {
      for (const [key, evs] of Object.entries(bars[barIndex]?.notes ?? {})) {
        if (Math.abs(Number.parseFloat(key) - beat) > 1e-6) continue;
        const ev = (evs ?? []).find((e) => (e as { type?: string }).type === 'vocalNote') as { fullWord?: string } | undefined;
        if (ev?.fullWord) return ev.fullWord;
      }
      return '';
    };
    const words = lines.map((line) =>
      line
        .map((s) => syllable(s.barIndex, s.beat))
        .join(' ')
        .replace(/- /gu, '')
        .trim(),
    );
    out.push({ name: seg.name, type: segmentType(seg.name), lines, words });
  }
  return out;
}

/** The song's vocal tracks (the lead and its backings). */
function vocalTracks(song: Song): string[] {
  return song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'Vocal').map((d) => d.name);
}

function withInner(params: GenerateParams, inner: Record<string, unknown>): GenerateParams {
  const { params: _old, ...rest } = params;
  return Object.keys(inner).length > 0 ? { ...rest, params: inner } : rest;
}

/** The song with these generator params recorded in its generator block. */
export function recordParams(song: Song, params: GenerateParams): Song {
  return parseSong({
    ...song,
    generator: {
      ...song.generator,
      params: { ...(song.generator!.params as Record<string, unknown>), params: params.params ?? {} },
    },
  });
}

/** The generator params with these written lyrics recorded (added to, or replacing, the recorded ones). */
export function paramsWithLyrics(params: GenerateParams, lyrics: WrittenLyrics): GenerateParams {
  const inner = { ...(params.params ?? {}) };
  inner[WRITTEN_LYRICS_PARAM] = { ...writtenLyricsOf(params.params), ...lyrics };
  return withInner(params, inner);
}

/** The generator params without the sung melody of the sections of these types (new words no longer fit it).
 *  `dropPlayed`: their played melody goes too (a new melody or rhythm). New words never drop it: a played section keeps
 *  its notes and their own words, which change only through Refit lyrics or note-by-note edits (owner 2026-12-11). */
function paramsWithoutSung(params: GenerateParams, types: ReadonlySet<string>, dropPlayed: boolean, ownWords?: ReadonlySet<string>): GenerateParams {
  // `ownWords`: of a type with words of its own, only these sections lose theirs
  const drops = (name: string) => types.has(segmentType(name)) && (ownWords === undefined || !OWN_WORDS_TYPES.has(segmentType(name)) || ownWords.has(name));
  const inner = { ...(params.params ?? {}) };
  let changed = false;
  // The sung melody (a section's lead) and what Sing sang over a written lead (sungAs) go, and a played melody (a
  // section's lead played in from a MIDI keyboard) when asked.
  const records = [[SUNG_MELODY_PARAM, sungMelodyOf(params.params)], [SUNG_AS_PARAM, sungAsOf(params.params)], ...(dropPlayed ? [[PLAYED_MELODY_PARAM, playedMelodyOf(params.params)] as const] : [])] as const;
  for (const [key, sung] of records) {
    const kept = Object.fromEntries(Object.entries(sung).filter(([name]) => !drops(name)));
    if (Object.keys(kept).length === Object.keys(sung).length) continue;
    changed = true;
    if (Object.keys(kept).length > 0) inner[key] = kept;
    else delete inner[key];
  }
  return changed ? withInner(params, inner) : params;
}

/** Whether the song's vocal tracks show their melody (see vocals/vocal-melody.ts). */
export function vocalMelodyShown(song: Song): boolean {
  return vocalMelodyShownIn(generatorParams(song).params);
}

/** The generator params with the vocal melody shown (the param dropped). */
function paramsShowingMelody(params: GenerateParams): GenerateParams {
  const inner = { ...(params.params ?? {}) };
  delete inner[VOCAL_MELODY_PARAM];
  return withInner(params, inner);
}

/** The working song with the parts that follow the melody (guitar, keys, strings, brass, playful parts) taken from
 *  `regenerated` in the sections `only` lets through: there the melody changed, and each is its original pattern
 *  adjusted to the new melody, never the old adjustment adjusted again (owner 2026-12-08). */
function refollow(working: Song, regenerated: Song, only?: (section: string) => boolean): Song {
  let song = working;
  for (const def of regenerated.instrumentDefinitions) {
    if (!song.instrumentDefinitions.some((d) => d.name === def.name) || !followsMelodyTrack(regenerated, def.name)) continue;
    song = spliceTrack(song, regenerated, def.name, undefined, only);
  }
  return song;
}

/** The working song with the regenerated vocal tracks in every section: each on where the generator has it on
 *  (by section name, else by a section of the same type). */
function showVocals(working: Song, regenerated: Song): Song {
  let song = working;
  for (const track of vocalTracks(regenerated)) {
    const on = (name: string): boolean => {
      const own = regenerated.arrangement[name];
      if (own) return own.instruments[track] === true;
      const same = regenerated.songStructure.find((s) => segmentType(s.name) === segmentType(name));
      return same ? regenerated.arrangement[same.name]!.instruments[track] === true : false;
    };
    song = spliceTrack(song, regenerated, track, new Set(song.songStructure.map((s) => s.name).filter(on)));
  }
  return refollow(song, regenerated);
}

/** Write melody: the working song's vocal tracks show the melody the generator chose for the song (every section).
 *  An error when they show it already. */
export function writeMelody(working: Song, types?: readonly string[]): Song {
  if (vocalMelodyShown(working)) return rewriteMelody(working, types);
  const params = paramsShowingMelody(generatorParams(working));
  return recordParams(showVocals(working, orchestrate(params)), params);
}

/**
 * Write melody on a song that shows one (owner, 2026-11-27: it is always there, and the words just go): a new melody
 * in every sung type, or in the types chosen (`only`, owner 2026-11-28), (its next melody variant that changes the lead; a hummed chorus keeps the hum), the words, their
 * recut rhythms and the sung and played melody dropped, so the sung takes come out stale.
 */
function rewriteMelody(working: Song, only?: readonly string[]): Song {
  const params = generatorParams(working);
  const current = orchestrate(params);
  const sung = new Set(sungSections(current).map((s) => s.type));
  // Some section types only (owner 2026-11-28: Write melody asks which, as Sing does); every sung type without.
  if (only !== undefined) {
    if (only.length === 0) throw new TrackEditError(400, 'no_sections', 'Choose at least one kind of section to write a melody for.');
    for (const t of only) if (!sung.has(t)) throw new TrackEditError(400, 'not_sung', `The song has no sung ${t} section.`);
  }
  const types = only === undefined ? sung : new Set(only);
  const inner: Record<string, unknown> = { ...(params.params ?? {}) };
  if (only === undefined) {
    for (const key of [WRITTEN_LYRICS_PARAM, LYRIC_RHYTHMS_PARAM, RHYTHM_VARIANTS_PARAM, SUNG_MELODY_PARAM, SUNG_AS_PARAM, PLAYED_MELODY_PARAM, SUB_PHRASES_PARAM]) delete inner[key];
  } else {
    // The chosen types' words, recut rhythms (by type or by section), rhythm variants and sung melody go.
    const keep = (key: string, of: (k: string) => string) => {
      const value = inner[key] as Record<string, unknown> | undefined;
      if (!value) return;
      const kept = Object.fromEntries(Object.entries(value).filter(([k]) => !types.has(of(k))));
      if (Object.keys(kept).length > 0) inner[key] = kept;
      else delete inner[key];
    };
    keep(WRITTEN_LYRICS_PARAM, segmentType);
    keep(LYRIC_RHYTHMS_PARAM, segmentType);
    keep(RHYTHM_VARIANTS_PARAM, segmentType);
    keep(SUNG_MELODY_PARAM, segmentType);
    keep(SUNG_AS_PARAM, segmentType);
    keep(PLAYED_MELODY_PARAM, segmentType);
    keep(SUB_PHRASES_PARAM, segmentType);
  }
  let next = withInner(params, inner);
  for (const type of chosenOrder(params, [...types])) {
    if (type === 'chorus' && userChorusOf(params.params)) continue;
    if (isChosenType(params, type)) {
      // the melodies the song sings now: as stored in common time; in three-four and six-eight as generated (every
      // metre section is chosen, but a song not made here, a fixture or an import, records none yet)
      const not = chosenOfType(timeSignatureOf(working) === FOUR_FOUR ? params : generatorParams(current), type);
      const v = (melodyVariantsOf(next.params)[type] ?? 0) + 1;
      const again = refusedWithoutMelody(rewriteRefusal(type), () => withChosenAgain(next, current, type, { bars: Object.values(not)[0]!.bars, parts: [{ part: type }], not, stream: `vocals/catchy/${type}#v${v}` })).params;
      next = withInner(again, { ...(again.params ?? {}), [MELODY_VARIANTS_PARAM]: { ...melodyVariantsOf(next.params), [type]: v } });
      // a children's song's new melody is its new tune (children-tunes.ts)
      if (isChildren(params.genre)) {
        const drawn = chosenOfType(next, type)[type];
        if (!drawn) throw new Error(`write melody: the children's song's new ${type} melody was not recorded under ${type}`);
        next = withChildrenTune(next, type, drawn);
      }
      continue;
    }
    const before = vocalSignature(current, type);
    const variants = melodyVariantsOf(next.params);
    let found = false;
    for (let v = (variants[type] ?? 0) + 1, tries = 0; tries < MELODY_TRIES; v++, tries++) {
      const tried = withInner(next, { ...(next.params ?? {}), [MELODY_VARIANTS_PARAM]: { ...variants, [type]: v } });
      if (vocalSignature(orchestrate(tried), type) === before) continue;
      next = tried;
      found = true;
      break;
    }
    if (!found) throw rewriteRefusal(type);
  }
  return applyVocalParams(working, next, types);
}

/**
 * The working song with new words for some sections (generator names): recorded in the generator block, and the
 * vocal tracks regenerated in every working section of those sections' types. Words are written for the melody, so a
 * hidden melody is shown (every section).
 */
export function applyWrittenLyrics(working: Song, lyrics: WrittenLyrics): Song {
  const types = new Set(Object.keys(lyrics).map(segmentType));
  // A section of a type with words of its own (a verse) loses only its own sung record (owner 2026-12-13: changing
  // verse2's words had verse1's great take go out of date): the type's other sections keep theirs.
  const own = new Set(Object.keys(lyrics).filter((name) => OWN_WORDS_TYPES.has(segmentType(name))));
  return applyVocalParams(working, paramsWithoutSung(paramsWithLyrics(generatorParams(working), lyrics), types, false, own), types);
}

/** The working song regenerated with these params in the vocal tracks of the sections `only` lets through (every
 *  section, showing the melody, when the song's vocal melody is hidden), the parts that follow the melody too, the
 *  params recorded. */
export function spliceVocalSections(working: Song, next: GenerateParams, only: (section: string) => boolean): Song {
  const hidden = !vocalMelodyShown(working);
  const params = hidden ? paramsShowingMelody(next) : next;
  const regenerated = orchestrate(params);
  if (hidden) return recordParams(showVocals(working, regenerated), params);
  let song = working;
  for (const track of vocalTracks(regenerated)) {
    if (!song.instrumentDefinitions.some((d) => d.name === track)) continue;
    song = spliceTrack(song, regenerated, track, undefined, only);
  }
  return recordParams(refollow(song, regenerated, only), params);
}

/** The working song regenerated with these params in the vocal tracks of the sections of these types (every section,
 *  showing the melody, when the song's vocal melody is hidden). */
function applyVocalParams(working: Song, next: GenerateParams, types: ReadonlySet<string>): Song {
  return spliceVocalSections(working, next, (name) => types.has(segmentType(name)));
}

const vocalSignature = (song: Song, type: string): string =>
  JSON.stringify(
    song.songStructure
      .filter((s) => segmentType(s.name) === type)
      .map((s) => song.arrangement[s.name]?.overrides?.[LEAD_VOCAL_TRACK]?.bars?.map((b) => b.notes) ?? []),
  );

/** The type's vocal timing (each note's position and length), for a new rhythm: it must change when (not only pitches). */
const rhythmSignature = (song: Song, type: string): string =>
  JSON.stringify(
    song.songStructure
      .filter((s) => segmentType(s.name) === type)
      .map((s) => (song.arrangement[s.name]?.overrides?.[LEAD_VOCAL_TRACK]?.bars ?? []).map((b) => Object.entries(b.notes ?? {}).map(([at, ns]) => [at, (ns ?? []).map((n) => n.duration)]))),
  );

export interface NewMelody {
  /** The working song with every section of the type regenerated (all tracks, chords); its words there are the
   *  phrase bank's until written lyrics are applied. */
  readonly song: Song;
  /** The song as the generator now makes it, for writing the new sections' words. */
  readonly generated: Song;
  /** The generator's sections of the type (their words are to be written). */
  readonly sections: readonly string[];
}

/**
 * A new melody for every section of a type: recorded as the type's next melody variant (the first that differs from
 * the current melody), the type's recorded words dropped, and every track and the chords of those sections spliced
 * into the working song.
 */
export function newMelody(working: Song, type: string): NewMelody {
  const params = generatorParams(working);
  if (type === 'chorus' && userChorusOf(params.params)) {
    throw new TrackEditError(409, 'hummed_chorus', 'This chorus is the melody you hummed, so it keeps it.');
  }
  const current = orchestrate(params);
  if (!sungSections(current).some((s) => s.type === type)) {
    throw new TrackEditError(400, 'not_sung', `The song has no sung ${type} section.`);
  }
  const variants = melodyVariantsOf(params.params);
  if (isChosenType(params, type) && isChildren(params.genre)) return newChildrenMelody(working, params, current, type, variants);
  if (isChosenType(params, type)) {
    // Only the pitches are drawn again: the rhythm, the words, the chords and every other track stay.
    const now = chosenOfType(params, type);
    const cut = lyricRhythmsOf(params.params);
    const words = wordsOfParts(params, current, Object.keys(now).filter((part) => cut[part]));
    const first = Object.values(now)[0]!;
    const v = (variants[type] ?? 0) + 1;
    const again = refusedWithoutMelody(otherMelodyRefusal(type), () => withChosenAgain(paramsWithoutSung(params, new Set([type]), true), current, type, {
      bars: first.bars,
      parts: Object.keys(now).map((part) => ({ part, ...(words[part] ? { lines: words[part]! } : {}) })),
      keep: { laid: Object.fromEntries(Object.entries(now).map(([part, m]) => [part, { notes: m.notes, ...(cut[part] ? { recut: cut[part]! } : {}) }])), rhythmId: first.rhythm },
      not: now,
      stream: `vocals/catchy/${type}#v${v}`,
    })).params;
    const next = withInner(again, { ...(again.params ?? {}), [MELODY_VARIANTS_PARAM]: { ...variants, [type]: v } });
    const song = applyVocalParams(working, next, new Set([type]));
    return { song, generated: orchestrate(next), sections: sungSections(current).filter((s) => s.type === type).map((s) => s.name) };
  }
  // Lyrics first: the type keeps its words and its recut rhythm; only the melody laid on it changes (a melody of
  // another length than the recut is passed over).
  const recut = recutOfType(lyricRhythmsOf(params.params), type);
  const lyrics = Object.fromEntries(Object.entries(writtenLyricsOf(params.params)).filter(([name]) => recut !== undefined || segmentType(name) !== type));
  const before = vocalSignature(current, type);
  // A sung melody of the type would stay on the lead whatever the variant (it replaces the lead's notes), so a new
  // melody drops it, as new words do (applyWrittenLyrics); the type's sung takes then come out stale.
  const unsung = paramsWithoutSung(params, new Set([type]), true);
  for (let v = (variants[type] ?? 0) + 1, tries = 0; tries < MELODY_TRIES; v++, tries++) {
    const inner: Record<string, unknown> = { ...(unsung.params ?? {}), [MELODY_VARIANTS_PARAM]: { ...variants, [type]: v } };
    if (Object.keys(lyrics).length > 0) inner[WRITTEN_LYRICS_PARAM] = lyrics;
    else delete inner[WRITTEN_LYRICS_PARAM];
    const next = withInner(unsung, inner);
    if (recut) {
      const melody = vocalSelections(next).get(type);
      if (!melody || melody.properties.end - melody.properties.start !== recut.bars) continue;
    }
    const generated = orchestrate(next);
    if (vocalSignature(generated, type) === before) continue;
    return { song: recordParams(spliceSectionsOfType(working, generated, type), next), generated, sections: sungSections(generated).filter((s) => s.type === type).map((s) => s.name) };
  }
  throw otherMelodyRefusal(type);
}

/** Write melody's refusal: no other melody of the type changes the song. */
const rewriteRefusal = (type: string) => new TrackEditError(409, 'no_other_melody', `No other ${type} melody changes this song.`);
/** New melody's refusal: no other melody of the type fits the song. */
const otherMelodyRefusal = (type: string) => new TrackEditError(409, 'no_other_melody', `No other ${type} melody fits this song.`);
/** New rhythm's refusal: no other rhythm of the type changes the song. */
const otherRhythmRefusal = (type: string) => new TrackEditError(409, 'no_other_rhythm', `No other ${type} rhythm changes this song.`);

/** `choose()`, with no melody of the type to choose (NoMelodyError) answered as `refusal`: an edit asking for another
 *  melody or rhythm where the song has none to offer. Any other error stands. */
function refusedWithoutMelody<T>(refusal: TrackEditError, choose: () => T): T {
  try {
    return choose();
  } catch (err) {
    if (err instanceof NoMelodyError) throw refusal;
    throw err;
  }
}

/** Every track of the working song, and the chords, in the sections of `type`, taken from `generated`. */
function spliceSectionsOfType(working: Song, generated: Song, type: string): Song {
  const only = (name: string) => segmentType(name) === type;
  let song = working;
  for (const def of working.instrumentDefinitions) {
    if (!generated.instrumentDefinitions.some((d) => d.name === def.name)) continue;
    song = spliceTrack(song, generated, def.name, undefined, only);
  }
  const genOfType = generated.songStructure.filter((s) => only(s.name));
  const songStructure = song.songStructure.map((seg) => {
    if (!only(seg.name)) return seg;
    const src = genOfType.find((g) => g.name === seg.name) ?? genOfType[0];
    if (!src) throw new Error(`newMelody: the regenerated song has no ${type} section`);
    return { ...seg, bars: seg.bars.map((bar, i) => ({ ...bar, chords: [...src.bars[i % src.bars.length]!.chords] })) };
  });
  return { ...song, songStructure };
}

/** For new words in every section of the type of working section `section`: the song as the generator makes it and
 *  its sections of that type (generator names). */
export function lyricsTargets(working: Song, section: string): { generated: Song; sections: string[] } {
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section "${section}".`);
  const type = segmentType(section);
  const generated = orchestrate(generatorParams(working));
  const sections = sungSections(generated)
    .filter((s) => s.type === type)
    .map((s) => s.name);
  if (sections.length === 0) throw new TrackEditError(400, 'not_sung', `The song has no sung ${type} section.`);
  return { generated, sections };
}

export interface SungTake {
  readonly segment: string;
  readonly track: string;
  readonly kind: (typeof SUNG_TAKE_KINDS)[number];
  readonly sha256: string;
  readonly durationSeconds: number;
  readonly modelId: string;
  readonly modelVersion: string;
  readonly seed?: number;
  /** The take's other versions (docs/superpowers/specs/2026-12-05-vocal-render-design.md): without the vocal chain,
   *  as sung (not put on the beat), and both. */
  readonly variants?: Partial<Record<'dry' | 'loose' | 'looseDry', { readonly sha256: string; readonly durationSeconds: number }>>;
  /** A lead take's lines, each sung line recorded on its own (docs/superpowers/specs/2026-12-11-line-takes-design.md):
   *  the take's section fingerprint then leaves the lead notes out (each line has its own). */
  readonly lines?: readonly TakeLine[];
  /** With `lines`: the gain (dB) the take was stored with (its LUFS match), kept so a lines-only re-sing encodes at the
   *  same level (Sing never changes the mix). */
  readonly gainDb?: number;
  /** With `lines`: the singer the take was sung by (a lines re-sing sings with it). */
  readonly singerId?: string;
  /** A section with a pickup: the take starts this many beats before it (song-schema pickup.ts). */
  readonly leadInBeats?: number;
}

/** How much of the song a sung result covers. */
export interface ApplySungOptions {
  /** The result covers only the sections of its melody (Transcribe melody): sung takes of other sections are kept,
   *  those of its sections replaced by `sung.takes`. Without it (Sing) every earlier sung take is replaced. */
  readonly partial?: boolean;
  /** Sing (owner 2026-12-06: "Let's keep the written melody"): what was sung is recorded as `sungAs`, the lead lane
   *  keeps the melody as written. A section sung before (its sung melody is its lead) keeps that record. */
  readonly keepWritten?: boolean;
}

/**
 * The working song with the sung melody of some sections (recorded as `sungMelody`, replacing the lead's notes and
 * words there; other sections keep their recorded sung melody; the vocal tracks regenerated and spliced as for
 * written lyrics) and the song's sung-take artifacts replaced by `sung.takes` (all of them, or with `partial` only
 * those of the melody's sections), each stamped with the fingerprint of the vocal lane it was sung over (a lead take
 * with `lines`: the section fingerprint without the lead notes, with its lines and gain written on it).
 */
export function applySungVocals(working: Song, sung: { melody: SungMelody; takes: readonly SungTake[] }, opts: ApplySungOptions = {}): Song {
  const parsedMelody = SungMelodySchema.parse(sung.melody);
  const base = generatorParams(working);
  const before = sungMelodyOf(base.params);
  // With keepWritten, the sections whose lead is not a sung melody record what was sung apart (sungAs).
  const apart = opts.keepWritten ? Object.fromEntries(Object.entries(parsedMelody).filter(([name]) => !(name in before))) : {};
  const melody = Object.fromEntries(Object.entries(parsedMelody).filter(([name]) => !(name in apart)));
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  if (Object.keys(melody).length > 0) inner[SUNG_MELODY_PARAM] = { ...before, ...melody };
  // A section whose lead becomes its sung melody (Transcribe, or sung before) drops any sungAs record.
  const as = Object.fromEntries(Object.entries({ ...sungAsOf(base.params), ...apart }).filter(([name]) => !(name in melody)));
  if (Object.keys(as).length > 0) inner[SUNG_AS_PARAM] = as;
  else delete inner[SUNG_AS_PARAM];
  // A played section counts as written (it is not in the sung melody): Sing records it apart above and keeps the
  // played notes; Transcribe makes the transcription its lead, so its played melody goes.
  const played = Object.fromEntries(Object.entries(playedMelodyOf(base.params)).filter(([name]) => !(name in melody)));
  if (Object.keys(played).length > 0) inner[PLAYED_MELODY_PARAM] = played;
  else delete inner[PLAYED_MELODY_PARAM];
  const names = new Set(Object.keys(melody));
  let song = spliceVocalSections(working, withInner(base, inner), (name) => names.has(name));
  // The ad-libs are sung apart ("Sing ad-libs", edits/adlibs.ts): Sing leaves their takes alone.
  const replaced = (a: AIArtifact) =>
    (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) &&
    !(a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK) &&
    (!opts.partial || (a.attachedTo.scope === 'segment' && parsedMelody[a.attachedTo.segment] !== undefined));
  if (opts.partial) {
    for (const t of sung.takes) {
      if (parsedMelody[t.segment] === undefined) throw new Error(`applySungVocals: a partial result's take is for ${t.segment}, which is not among its sections`);
    }
  }
  const kept = song.aiArtifacts.filter((a) => !replaced(a));
  const artifacts = sung.takes.map((t) => takeArtifact(song, t));
  // New takes in a section with rap are muted (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md).
  const rapped = new Set(rapSections(song));
  const placed = artifacts.map((a) => (a.attachedTo.scope === 'segment' && rapped.has(a.attachedTo.segment) ? { ...a, muted: true } : a));
  return parseSong({ ...song, aiArtifacts: [...kept, ...placed] });
}

/** A sung take as the song's artifact, fingerprinted over what it was sung from (`song`). */
export function takeArtifact(song: Song, t: SungTake): AIArtifact {
  if (!SUNG_TAKE_KINDS.includes(t.kind)) throw new Error(`takeArtifact: unknown take kind "${t.kind}"`);
  const sha256 = Sha256Schema.parse(t.sha256);
  if (t.lines !== undefined) {
    if (t.track !== 'Vocal') throw new Error(`takeArtifact: the take of ${t.track} in ${t.segment} has lines, but only a lead (Vocal) take records lines`);
    if (t.gainDb === undefined) throw new Error(`takeArtifact: the lead take of ${t.segment} has lines but no gainDb`);
    if (t.singerId === undefined) throw new Error(`takeArtifact: the lead take of ${t.segment} has lines but no singerId`);
  } else if (t.gainDb !== undefined || t.singerId !== undefined) {
    throw new Error(`takeArtifact: the take of ${t.track} in ${t.segment} has a ${t.gainDb !== undefined ? 'gainDb' : 'singerId'} but no lines`);
  }
  const fingerprint = t.lines !== undefined ? sectionFingerprintForLines(song, t.segment, t.track) : vocalTakeFingerprint(song, t.segment, t.track);
  return {
    id: `${t.kind}:${t.segment}:${t.track}:${t.sha256.slice(0, 8)}`,
    kind: t.kind,
    modelId: t.modelId,
    modelVersion: t.modelVersion,
    ...(t.seed !== undefined ? { seed: t.seed } : {}),
    conditioning: { hashes: [Sha256Schema.parse(fingerprint)] },
    output: { uri: `vocal-take:${t.sha256}.ogg`, sha256, durationSeconds: t.durationSeconds },
    ...(t.leadInBeats !== undefined ? { leadInBeats: t.leadInBeats } : {}),
    ...(t.lines !== undefined ? { lines: t.lines.map((l) => TakeLineSchema.parse(l)), gainDb: t.gainDb, singerId: t.singerId } : {}),
    ...(t.variants !== undefined
      ? {
          variants: Object.fromEntries(
            Object.entries(t.variants).map(([k, v]) => [k, { uri: `vocal-take:${v.sha256}.ogg`, sha256: Sha256Schema.parse(v.sha256), durationSeconds: v.durationSeconds }]),
          ),
        }
      : {}),
    attachedTo: { scope: 'segment', segment: t.segment, instrument: t.track },
  };
}

/**
 * A finished sing result put into a working copy that may have unsaved edits: `applySungVocals`, then the sung takes
 * are the ones of `saved` (the version the task's result was saved into), whose fingerprints say what they were sung
 * over. A section the working copy changed since (chords, tempo, vocal lanes) therefore comes out stale.
 */
export function applySungVocalsOver(working: Song, sung: { melody: SungMelody; takes: readonly SungTake[] }, saved: Song, opts: ApplySungOptions = {}): Song {
  const merged = applySungVocals(working, sung, opts);
  const isSung = (a: AIArtifact) => (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind);
  // A take the working copy already had keeps its unsaved mute or unmute; the new takes come as saved.
  const before = new Map(working.aiArtifacts.filter(isSung).map((a) => [a.id, a.muted === true]));
  const takes = saved.aiArtifacts.filter(isSung).map((a) => {
    if (!before.has(a.id)) return a;
    const { muted: _saved, ...rest } = a;
    return before.get(a.id) ? { ...rest, muted: true } : rest;
  });
  return parseSong({ ...merged, aiArtifacts: [...merged.aiArtifacts.filter((a) => !isSung(a)), ...takes] });
}

// ---- lyrics first (docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md) ----------------------------

/** Lyrics written first, by part: a section type whose sections all sing the same words ("chorus"), or one section
 *  that has words of its own ("verse2": every verse tells its own part of the story, owner 2026-11-27); the lines for
 *  one pattern length of the type (one line per two bars). */
export type LyricsByType = Readonly<Record<string, readonly string[]>>;

/** The bars of a lyric line in the metre `ts` (lineBeats: two bars of common time or six-eight, four of three-four). */
const lineBarsOf = (ts: TimeSignature): number => lineBeats(ts) / beatsPerBar(ts);
/** The beats a genre's every second lyric line leaves empty (its recipe's vocal space), 0 for none. */
const vocalRestBeats = (genre: string): number => genreRecipe(genre)?.vocalSpace?.restBeats ?? 0;
/** Section types whose every section has words of its own (song-schema, which the web shares). */
export { OWN_WORDS_TYPES };

/** How long the melody of a section type is before it repeats (bars): a chosen melody's, else the borrowed one's. */
function melodyBarsOf(params: GenerateParams, generated: Song): (type: string) => number | undefined {
  const chosen = chosenMelodiesOf(generatorParams(generated).params);
  const selections = vocalSelections(params);
  return (type) => {
    const own = Object.entries(chosen).find(([part]) => segmentType(part) === type)?.[1];
    if (own) return own.bars;
    const melody = selections.get(type);
    return melody && melody.properties.end - melody.properties.start;
  };
}

/** The parts the lyrics of a song are written in, in song order: a part per sung section of a type in
 *  OWN_WORDS_TYPES ("verse1", "verse2"), a part per other sung type ("chorus"); each with its section type and how many
 *  lines it needs (one per lyric line of the melody chosen for the type: two bars, four in three-four). */
export function lyricsFirstParts(params: GenerateParams): { readonly part: string; readonly type: string; readonly lines: number }[] {
  const generated = orchestrate(params);
  const melodyBars = melodyBarsOf(params, generated);
  const lineBars = lineBarsOf(timeSignatureOf(generated));
  const out: { part: string; type: string; lines: number }[] = [];
  for (const s of generated.songStructure) {
    const type = segmentType(s.name);
    const bars = melodyBars(type);
    if (bars === undefined || !generated.arrangement[s.name]?.overrides[LEAD_VOCAL_TRACK]) continue;
    const part = OWN_WORDS_TYPES.has(type) ? s.name : type;
    if (out.some((x) => x.part === part)) continue;
    out.push({ part, type, lines: bars / lineBars });
  }
  return out;
}

/** For each lyric line of a section of `sectionBars` bars, the line of the `patternBars`-bar pattern it sings: the
 *  generator lays the pattern over a longer section by repeating it and copying its last bars into what is left
 *  (expandMergedToSegment), and each line takes the words of the bars it was copied from. */
function patternLineOf(ts: TimeSignature, patternBars: number, sectionBars: number): number[] {
  const per = beatsPerBar(ts);
  const lineBars = lineBarsOf(ts);
  const probe = {
    properties: { start: 0, end: patternBars },
    melody: Object.fromEntries(Array.from({ length: patternBars }, (_, b) => [`${b * per}.0`, [{ midi: b, duration: 1 }]])),
  } as unknown as MergedPrecedent;
  const sourceBar = new Map(expandMergedToSegmentIn(ts, probe, sectionBars).map((e) => [e.barIndex, e.midi]));
  return Array.from({ length: sectionBars / lineBars }, (_, i) => {
    const bar = sourceBar.get(i * lineBars);
    if (bar === undefined) throw new TrackEditError(400, 'section_length', `A section of ${sectionBars} bars cannot sing a ${patternBars}-bar melody line by line.`);
    return Math.floor(bar / lineBars);
  });
}

/** The sung sections of `generated` the part's words go to: the section itself, or every section of the type. */
function sectionsOfPart(generated: Song, part: string): Song['songStructure'] {
  return generated.songStructure.filter((s) => (s.name === part || segmentType(s.name) === part) && generated.arrangement[s.name]?.overrides[LEAD_VOCAL_TRACK]);
}

/** The part's lines for each of its sections (a longer section sings them as its bars repeat the pattern), by
 *  section name. */
function linesBySection(generated: Song, part: string, lines: readonly string[]): WrittenLyrics {
  const ts = timeSignatureOf(generated);
  const patternBars = lines.length * lineBarsOf(ts);
  return Object.fromEntries(sectionsOfPart(generated, part).map((s) => [s.name, patternLineOf(ts, patternBars, s.bars.length).map((k) => lines[k]!)]));
}

/** The words of these parts, one line per lyric line of their recut rhythm. */
function wordsOfParts(params: GenerateParams, current: Song, parts: readonly string[]): Record<string, string[]> {
  const stored = lyricRhythmsOf(params.params);
  const written = writtenLyricsOf(params.params);
  return Object.fromEntries(
    parts.map((part) => {
      const first = sectionsOfPart(current, part)[0];
      const words = first ? written[first.name] : undefined;
      if (!first || !words) throw new TrackEditError(409, 'no_lyrics', 'Write lyrics first: a new rhythm is bent to the words.');
      return [part, words.slice(0, stored[part]!.bars / lineBarsOf(timeSignatureOf(current)))];
    }),
  );
}

/** The stored recut parts of a type: the type itself, or its sections with words of their own. */
function partsOfType(recuts: Readonly<Record<string, RecutRhythm>>, type: string): string[] {
  return Object.keys(recuts).filter((part) => part === type || (part !== segmentType(part) && segmentType(part) === type));
}

/** The type's recut rhythm, whichever of its parts holds it (all its parts are cut from one pattern to the same
 *  length). */
export function recutOfType(recuts: Readonly<Record<string, RecutRhythm>>, type: string): RecutRhythm | undefined {
  const part = partsOfType(recuts, type)[0];
  return part === undefined ? undefined : recuts[part];
}

/** The params with the recuts of `types` replaced by `recuts` (a type's parts all go: words per type or per section,
 *  never both). */
function withRhythms(params: GenerateParams, types: ReadonlySet<string>, recuts: Readonly<Record<string, RecutRhythm>>, variants?: Readonly<Record<string, number>>): GenerateParams {
  const kept = Object.fromEntries(Object.entries(lyricRhythmsOf(params.params)).filter(([part]) => !types.has(segmentType(part))));
  // a new rhythm's lines are cut afresh
  const inner: Record<string, unknown> = { ...withoutLineStarts(params.params ?? {}, types, segmentType), [LYRIC_RHYTHMS_PARAM]: { ...kept, ...recuts } };
  if (variants) inner[RHYTHM_VARIANTS_PARAM] = { ...rhythmVariantsOf(params.params), ...variants };
  return withInner(params, inner);
}

/**
 * Lyrics first: per type, the current rhythm (the pattern its stored recut came from, else the rhythm of the melody
 * the generator chose; a hummed chorus: the hum) recut to each part's lines; the recuts and the words recorded (a
 * longer section repeats the lines), the type's sung melody dropped, the vocal tracks of those sections regenerated.
 * A part is a type or one of its sections (lyricsFirstParts); a type's words come all per type or all per section.
 */
/** How many rhythms besides the melody's own the words are tried on (applyLyricsFirst). */
const FIT_CANDIDATES = 12;

/** `keepMelody`: the words were edited, not written anew, so a line keeps its sub-phrase marks while its word count
 *  stays. Both keep a chosen melody's shape and rhythm. */
/** The words without their sub-phrase marks, and the song's params with the marks stored: a line with marks gets them;
 *  a line without, in a word edit (`keep`), keeps its stored ones while its word count stays; otherwise it has none (new
 *  lyrics never take an earlier line's marks). Songs made before phrasing refuse marks and store none. */
function takeMarks(params: GenerateParams, marked: LyricsByType, keep: boolean): { params: GenerateParams; lyrics: LyricsByType } {
  const phrased = hasPhrasing(generatorContext(params));
  if (!phrased) {
    if (Object.values(marked).some((lines) => lines.some(hasMarks))) throw new TrackEditError(400, 'sub_phrases', 'Sub-phrase marks ("/") are only for songs made with phrasing; this song was made before them.');
    return { params, lyrics: marked };
  }
  const stored = subPhrasesOf(params.params) ?? {};
  const lyrics: Record<string, string[]> = {};
  const marks: Record<string, readonly LineMarks[]> = { ...stored };
  for (const [part, lines] of Object.entries(marked)) {
    const split = lines.map((line) => {
      try {
        return splitMarks(line);
      } catch (err) {
        throw new TrackEditError(400, 'sub_phrases', (err as Error).message);
      }
    });
    lyrics[part] = split.map((x) => x.text);
    marks[part] = split.map((x, i) => {
      const words = wordsOfLine(x.text).length;
      if (hasMarks(lines[i]!)) return { words, breaks: x.breaks };
      const before = keep ? stored[part]?.[i] : undefined;
      return { words, breaks: before && before.words === words ? before.breaks : [] };
    });
  }
  return { params: { ...params, params: { ...params.params, [SUB_PHRASES_PARAM]: marks } }, lyrics };
}

export function applyLyricsFirst(working: Song, marked: LyricsByType, opts: { readonly keepMelody?: boolean } = {}): Song {
  let base = generatorParams(working);
  // Sub-phrase marks (" / ") come off the words and are stored apart (sub-phrases.ts).
  const taken = takeMarks(base, marked, opts.keepMelody === true);
  base = taken.params;
  const lyrics = taken.lyrics;
  const shown = vocalMelodyShown(working) ? base : paramsShowingMelody(base);
  const selections = vocalSelections(shown);
  const generated = orchestrate(shown);
  const melodyBars = melodyBarsOf(shown, generated);
  const stored = lyricRhythmsOf(shown.params);
  const byType = new Map<string, string[]>();
  for (const part of Object.keys(lyrics)) {
    const type = segmentType(part);
    if (sectionsOfPart(generated, part).length === 0) throw new TrackEditError(400, 'not_sung', `The song has no sung ${part} section.`);
    byType.set(type, [...(byType.get(type) ?? []), part]);
  }
  const recuts: Record<string, RecutRhythm> = {};
  let written: WrittenLyrics = {};
  const aiMelodies = aiMelodyOf(shown.params);
  const aiSung: string[] = [];
  for (const type of chosenOrder(shown, [...byType.keys()])) {
    const parts = byType.get(type)!;
    const partSections = parts.flatMap((part) => sectionsOfPart(generated, part).map((s) => ({ part, name: s.name })));
    if (partSections.length > 0 && partSections.every((s) => aiMelodies[s.name] !== undefined)) {
      // The AI wrote this kind's melody (ai-melody.ts): each section's words are recut onto its own AI rhythm, a line per
      // two bars (the part's lines again in turn where the section is longer), at the AI's pitches.
      const played: Record<string, PlayedNote[]> = { ...playedMelodyOf(base.params) };
      for (const { part, name } of partSections) {
        const ai = aiMelodies[name]!;
        const lines = lyrics[part]!;
        const filled = Array.from({ length: aiLinesFor(timeSignatureOf(shown), ai.bars) }, (_, i) => lines[i % lines.length]!);
        played[name] = wordsOnAiMelody(timeSignatureOf(shown), ai, filled, { bpm: shown.bpm });
        written = { ...written, [name]: filled };
        aiSung.push(name);
      }
      base = { ...base, params: { ...(base.params ?? {}), [PLAYED_MELODY_PARAM]: played } };
      continue;
    }
    const bars = melodyBars(type);
    if (bars === undefined) throw new TrackEditError(400, 'not_sung', `The song has no sung ${type} section.`);
    if (parts.includes(type) && parts.length > 1) throw new TrackEditError(400, 'mixed_parts', `Words for the ${type} come for every ${type} or for each one, not both.`);
    if (!parts.includes(type)) {
      const missing = sectionsOfPart(generated, type).map((s) => s.name).filter((name) => !parts.includes(name));
      if (missing.length > 0) throw new TrackEditError(400, 'missing_part', `Words for ${missing.join(', ')} are missing: every ${type} needs its own.`);
    }
    for (const part of parts) {
      const lines = lyrics[part]!;
      const lineBars = lineBarsOf(timeSignatureOf(generated));
      if (lines.length * lineBars !== bars) throw new TrackEditError(400, 'line_count', `The ${part} needs ${bars / lineBars} lines (one per ${lineBars} bars), not ${lines.length}.`);
    }
    if (isChosenType(shown, type) && isChildren(shown.genre)) {
      // A children's song: the same tune, new words (children-words.ts). Every part is sung to the type's stored tune
      // (children-tunes.ts), a note split or two merged where a line has a syllable more or fewer (at most 2 a line; more
      // is an error naming the line). Nothing is chosen again, and the tune stays as it was drawn.
      const tune = childrenTunes(generated)[type];
      if (!tune) throw new Error(`lyrics first: the children's song has no tune for its ${type}`);
      if (tune.bars !== bars) throw new Error(`lyrics first: the ${type} tune is ${tune.bars} bars, but its words are laid over ${bars}`);
      const source = recutOfType(stored, type)?.source ?? notesAsPrecedent(tune.rhythm, tune.bars, tune.notes);
      const melodies: Record<string, typeof tune> = {};
      for (const part of parts) {
        const notes = fitWordsToTuneIn(timeSignatureOf(generated), tune, lyrics[part]!, part);
        melodies[part] = { ...tune, notes };
        recuts[part] = { pattern: tune.rhythm, source, bars, notes: notes.map((n) => ({ start: n.start, duration: n.duration })) };
        written = { ...written, ...linesBySection(generated, part, lyrics[part]!) };
      }
      base = withChosenMelodies(base, type, melodies);
      continue;
    }
    if (isChosenType(shown, type)) {
      // Words, new or edited, keep the melody's shape (owner 2026-12-11: "We should never have to choose again"); a line
      // with an earlier line's words takes that line's notes. Edited words keep the rhythm they were cut from (the
      // pattern its words were cut from, else the melody's own notes); new words have their stresses choose among it and
      // the type's usual rhythms (owner 2026-12-11: "if the stress pattern doesn't work, it sounds odd").
      const now = Object.values(chosenOfType(generatorParams(generated), type))[0];
      if (!now) throw new Error(`lyrics first: the song has no chosen ${type} melody to keep`);
      const source = recutOfType(stored, type)?.source ?? notesAsPrecedent(now.rhythm, now.bars, now.notes);
      const again = withChosenAgain(base, generated, type, {
        bars,
        parts: parts.map((part) => ({ part, lines: lyrics[part]! })),
        keep: { shape: now.shape, source, otherRhythms: opts.keepMelody !== true },
        stream: `vocals/catchy/${type}/words/${parts.map((part) => lyrics[part]!.join('/')).join('/')}`,
      });
      base = again.params;
      for (const part of parts) {
        recuts[part] = again.recuts[part]!;
        written = { ...written, ...linesBySection(generated, part, lyrics[part]!) };
      }
      continue;
    }
    const melody = selections.get(type);
    if (!melody) throw new TrackEditError(400, 'not_sung', `The song has no sung ${type} section.`);
    // The rhythm the words fit best (recutFit): the type's own (as recut before, else the melody's) and FIT_CANDIDATES
    // more drawn from the rhythm banks, each on its own stream; the first wins a tie. A candidate the words cannot be
    // cut onto is passed over; the type's own rhythm must take them (its error stands).
    const cutting = { bpm: shown.bpm, bars, echo: ECHO_TYPES.has(type), restBeats: vocalRestBeats(shown.genre) };
    const own = recutOfType(stored, type)?.source ?? melody.rhythmic;
    const cut = (source: typeof own) => Object.fromEntries(parts.map((part) => [part, recutRhythmIn(timeSignatureOf(generated), source, lyrics[part]!, cutting)]));
    const fitOf = (r: Record<string, RecutRhythm>) => parts.reduce((a, part) => a + recutFitIn(timeSignatureOf(generated), r[part]!, lyrics[part]!), 0);
    let best = cut(own);
    let bestFit = fitOf(best);
    // A recipe lesson (EDM, owner 2026-12-03); other genres keep the type's own rhythm.
    const fitting = shown.params?.[RECIPE_LESSONS_PARAM] === true && generationRecipe(shown.genre, shown.params)?.lessons?.fitLyrics === true;
    for (let k = 1; fitting && k <= FIT_CANDIDATES && bestFit > 0; k++) {
      // a sung break takes the rhythms of a bridge (vocals/index.ts)
      const rhythm = drawRhythm({ desiredPatternLength: bars, segmentType: type === 'break' ? 'bridge' : type, genre: baseGenre(shown.genre), tempo: shown.bpm, rng: createRng(`${shown.seed}/vocals/rhythm/${type}#fit${k}`) });
      let candidate: Record<string, RecutRhythm>;
      try {
        candidate = cut(rhythm);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('recut:')) continue;
        throw err;
      }
      const f = fitOf(candidate);
      if (f < bestFit) [best, bestFit] = [candidate, f];
    }
    for (const part of parts) {
      recuts[part] = best[part]!;
      written = { ...written, ...linesBySection(generated, part, lyrics[part]!) };
    }
  }
  const types = new Set(byType.keys());
  const applied = applyVocalParams(working, paramsWithoutSung(withRhythms(paramsWithLyrics(base, written), types, recuts), types, false), types);
  return aiSung.length > 0 ? refitLyrics(applied, aiSung).song : applied;
}

/**
 * New rhythm: another random rhythm (the type's next rhythm variant, its own stream) recut to the words of each of
 * the type's parts, the first that changes the lead; words, melody and chords kept, the type's sung melody dropped.
 * Only for a type with lyrics-first words.
 */
export function newRhythm(working: Song, type: string): Song {
  const params = generatorParams(working);
  const stored = lyricRhythmsOf(params.params);
  const parts = partsOfType(stored, type);
  if (parts.length === 0) throw new TrackEditError(409, 'no_lyrics', 'Write lyrics first: a new rhythm is bent to the words.');
  const current = orchestrate(params);
  const lines = wordsOfParts(params, current, parts);
  const bars = stored[parts[0]!]!.bars;
  const before = rhythmSignature(current, type);
  const variants = rhythmVariantsOf(params.params);
  if (isChosenType(params, type) && isChildren(params.genre)) return newChildrenRhythm(working, params, current, type, parts, lines, bars, before, variants);
  if (isChosenType(params, type)) {
    const now = chosenOfType(params, type);
    // Another rhythm bent to the same words can land on the same notes (a sixteenth takes only a syllable ending on
    // its vowel, so fewer layouts fit): the next draw is tried, as below.
    for (let v = (variants[type] ?? 0) + 1, tries = 0; tries < MELODY_TRIES; v++, tries++) {
      const again = refusedWithoutMelody(otherRhythmRefusal(type), () => withChosenAgain(params, current, type, { bars, parts: parts.map((part) => ({ part, lines: lines[part]! })), keep: { shape: Object.values(now)[0]!.shape }, not: now, stream: `vocals/catchy/${type}#r${v}` }));
      const next = paramsWithoutSung(withRhythms(again.params, new Set([type]), again.recuts, { [type]: v }), new Set([type]), true);
      if (rhythmSignature(orchestrate(next), type) === before) continue;
      return applyVocalParams(working, next, new Set([type]));
    }
    throw otherRhythmRefusal(type);
  }
  for (let v = (variants[type] ?? 0) + 1, tries = 0; tries < MELODY_TRIES; v++, tries++) {
    const rhythm = drawRhythm({ desiredPatternLength: bars, segmentType: type, genre: baseGenre(params.genre), tempo: params.bpm, rng: createRng(`${params.seed}/vocals/rhythm/${type}#v${v}`) });
    const recuts = Object.fromEntries(parts.map((part) => [part, recutRhythmIn(timeSignatureOf(current), rhythm, lines[part]!, { bpm: params.bpm, bars, echo: ECHO_TYPES.has(type), restBeats: vocalRestBeats(params.genre) })]));
    const next = paramsWithoutSung(withRhythms(params, new Set([type]), recuts, { [type]: v }), new Set([type]), true);
    if (rhythmSignature(orchestrate(next), type) === before) continue;
    return applyVocalParams(working, next, new Set([type]));
  }
  throw otherRhythmRefusal(type);
}

/** New melody on a children's song (the same tune, new words: children-words.ts): new pitches drawn once on the stored
 *  tune's rhythm (its notes' timing kept), stored as the new tune, and every part with words fitted to it again (at most
 *  2 split or merged notes a line), so the verses still sing one tune. A draw a part's words cannot follow (TuneFitError)
 *  is passed over for the next, as one that changes nothing. */
function newChildrenMelody(working: Song, params: GenerateParams, current: Song, type: string, variants: Readonly<Record<string, number>>): NewMelody {
  const tune = childrenTunes(current)[type];
  if (!tune) throw new Error(`new melody: the children's song has no ${type} tune`);
  const now = chosenOfType(params, type);
  const cut = lyricRhythmsOf(params.params);
  const worded = Object.keys(now).filter((part) => cut[part]);
  // Parts with words of their own (after Write lyrics), or the type's melody alone (before): nothing in between.
  if (worded.length > 0 && worded.length !== Object.keys(now).length) throw new Error(`new melody: of the ${type} melodies ${Object.keys(now).join(', ')}, only ${worded.join(', ')} have words`);
  if (worded.length === 0 && Object.keys(now).join() !== type) throw new Error(`new melody: the ${type} melodies ${Object.keys(now).join(', ')} have no words, but are not the ${type}'s one melody`);
  const words = wordsOfParts(params, current, worded);
  const unsung = paramsWithoutSung(params, new Set([type]), true);
  const before = vocalSignature(current, type);
  let passed = '';
  for (let v = (variants[type] ?? 0) + 1, tries = 0; tries < MELODY_TRIES; v++, tries++) {
    const drawn = chosenOfType(
      // (no melody to choose, NoMelodyError: refused, 409, as the other songs' New melody is)
      refusedWithoutMelody(otherMelodyRefusal(type), () => withChosenAgain(unsung, current, type, { bars: tune.bars, parts: [{ part: type }], keep: { laid: { [type]: { notes: tune.notes } }, rhythmId: tune.rhythm }, not: { [type]: tune }, stream: `vocals/catchy/${type}#v${v}` })).params,
      type,
    )[type];
    if (!drawn) throw new Error(`new melody: the children's song's new ${type} melody was not recorded under ${type}`);
    const melodies: Record<string, typeof drawn> = {};
    const recuts: Record<string, RecutRhythm> = {};
    try {
      for (const part of worded) {
        const notes = fitWordsToTuneIn(timeSignatureOf(current), drawn, words[part]!, part);
        melodies[part] = { ...drawn, notes };
        recuts[part] = { ...cut[part]!, notes: notes.map((n) => ({ start: n.start, duration: n.duration })) };
      }
    } catch (err) {
      // Only words that cannot follow this tune pass it over; anything else is a bug and stands.
      if (!(err instanceof TuneFitError)) throw err;
      passed = err.message;
      continue;
    }
    if (worded.length === 0) melodies[type] = drawn;
    const chosen = withChildrenTune(withChosenMelodies(unsung, type, melodies), type, drawn);
    const recut = worded.length > 0 ? withRhythms(chosen, new Set([type]), recuts) : chosen;
    const next = withInner(recut, { ...(recut.params ?? {}), [MELODY_VARIANTS_PARAM]: { ...variants, [type]: v } });
    const generated = orchestrate(next);
    if (vocalSignature(generated, type) === before) continue;
    return { song: applyVocalParams(working, next, new Set([type])), generated, sections: sungSections(current).filter((s) => s.type === type).map((s) => s.name) };
  }
  throw new TrackEditError(409, 'no_other_melody', `No other ${type} melody changes this song and keeps every verse on the tune${passed ? ` (the last passed over: ${passed})` : ''}.`);
}

/** New rhythm on a children's song (the same tune, new words: children-words.ts): the first part in song order gets
 *  another rhythm drawn from the banks, recut to its words, its notes keeping their pitches in order (one note per
 *  syllable before and after, so the tune's moves, range and steps stay); every later part is fitted to the first
 *  part's new notes (at most 2 split or merged notes a line). A draw its words cannot be cut onto, one that sings into an
 *  action song's gaps, or one a later part cannot follow is passed over for the next, as one that changes nothing. */
function newChildrenRhythm(
  working: Song,
  params: GenerateParams,
  current: Song,
  type: string,
  parts: readonly string[],
  lines: Readonly<Record<string, readonly string[]>>,
  bars: number,
  before: string,
  variants: Readonly<Record<string, number>>,
): Song {
  const tunes = childrenTunes(current);
  if (!tunes[type]) throw new Error(`new rhythm: the children's song has no ${type} tune`);
  const order = (part: string) => current.songStructure.findIndex((s) => sectionsOfPart(current, part).some((x) => x.name === s.name));
  const [first, ...later] = [...parts].sort((a, b) => order(a) - order(b));
  const own = chosenOfType(params, type)[first!];
  if (!own) throw new Error(`new rhythm: the children's song has no ${type} melody recorded for ${first} (params.chosenMelodies)`);
  // The strong beats' chord fit the song's melodies were chosen with (profile-rules.ts strongBeatsOnChords, as choose.ts
  // mends a kept shape): the tune's pitches on new onsets land on other chords.
  // (three-four and six-eight: the children's metre profile, songProfile; common time the children's own, profileOf)
  const ctx = generatorContext(params);
  const ts = timeSignatureOf(current);
  const metre = ts !== FOUR_FOUR;
  const grid = songGrid(ctx);
  const profile = metre ? songProfile(ctx) : profileOf(ctx);
  if (!profile) throw new Error(`new rhythm: the children's song has no melody profile`);
  if (!own.rules) throw new Error(`new rhythm: the ${first} melody has no recorded rule weights`);
  const mendsStrongBeats = own.rules.strongBeats > 0 && termOn('strongBeats');
  const section = current.songStructure.find((s) => sectionsOfPart(current, first!).some((x) => x.name === s.name));
  if (!section) throw new Error(`new rhythm: the song has no section for ${first}`);
  const chordAt = chordsOf(timeSignatureOf(current), section.bars);
  const strongBefore = pitchMeasuresOn(grid, own.notes, chordAt).strongChordTone;
  // (a tune with no note on a strong beat is held to the real songs' mean alone)
  const strongFloor = (strongBefore === undefined ? profile.pitch.strongChordTone.mean : Math.min(strongBefore, profile.pitch.strongChordTone.mean)) - STRONG_BEATS_SLACK;
  const pitches = [...own.notes].sort((a, b) => a.start - b.start).map((n) => n.midi);
  // An action song's tune leaves the end of every line empty (children-rules.ts).
  const gap = params.genre === 'childrenAction' && type === (Object.keys(tunes).includes('verse') ? 'verse' : 'chorus');
  // a type that opens the song takes no pickup (as withChosenAgain)
  const opensSong = segmentType(current.songStructure[0]!.name) === type;
  // The bank's rhythms for the type with about as many notes a line as the words' longest line has syllables (a recut
  // splits a few notes, not many: a nursery tune of 12 syllables a line takes a busy rhythm).
  const longest = Math.max(...lines[first!]!.map(lineSyllableCount));
  // A rhythm is cut to words of at most MAX_LINE_SYLLABLES a line of common time (recut.ts), as many more as the metre's
  // line is longer (a three-four line of 12 beats 16, a six-eight line of 6 beats 8); a busier nursery line keeps its
  // tune's own.
  const most = metre ? Math.floor((MAX_LINE_SYLLABLES * lineBeats(ts)) / lineBeats(FOUR_FOUR)) : MAX_LINE_SYLLABLES;
  if (longest > most) throw new TrackEditError(409, 'line_too_long', `New rhythm cuts a rhythm to the words, at most ${most} syllables a line; a line of ${first} has ${longest}. Shorten it to change the rhythm.`);
  // (three-four and six-eight: the children's metre melody data, its sung sections slow enough to sing at the song's
  // tempo, as a fresh song's rhythms are: choose.ts metreRhythmsAt)
  const all = metre ? metreRhythmsAt(ctx, type) : rhythmPool({ desiredPatternLength: bars, segmentType: type, genre: baseGenre(params.genre), tempo: params.bpm });
  const perLine = (p: (typeof all)[number]) => {
    if (metre) {
      const own = precedentNotesOn(grid, p);
      return own.notes.length / Math.max(1, (own.bars * grid.barBeats) / grid.lineBeats);
    }
    const own = precedentNotes(p);
    return own.notes.length / Math.max(1, own.bars / 2);
  };
  const pool = all.filter((p) => perLine(p) >= longest - CHILDREN_RHYTHM_SPLITS);
  if (pool.length === 0) throw new TrackEditError(409, 'no_other_rhythm', `No ${type} rhythm in the bank has enough notes for a line of ${longest} syllables.`);
  let passed = '';
  for (let v = (variants[type] ?? 0) + 1, tries = 0; tries < CHILDREN_RHYTHM_TRIES; v++, tries++) {
    const rhythm = createRng(`${params.seed}/vocals/rhythm/${type}#v${v}`).pick(pool);
    let cut: RecutRhythm;
    try {
      cut = cutChildrenWords(ctx, type, rhythm, bars, first!, lines[first!]!, opensSong, gap);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('recut:')) {
        passed = err.message;
        continue;
      }
      throw err;
    }
    if (cut.notes.length !== pitches.length) throw new Error(`new rhythm: ${first} has ${pitches.length} notes but its words were cut onto ${cut.notes.length}`);
    const laid = cut.notes.map((n, i) => ({ start: n.start, duration: n.duration, midi: pitches[i]! }));
    const notes = mendsStrongBeats ? strongBeatsOnChordsOn(grid, laid, chordAt, profile.pitch.strongChordTone.mean).map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })) : laid;
    const gaps = actionGapsOkOn(grid, notes, bars);
    if (gap && !gaps.ok) {
      passed = gaps.why ?? '';
      continue;
    }
    // A draw that puts fewer strong beats on their chords than the tune had (or the real songs have, if less), by more
    // than STRONG_BEATS_SLACK, is passed over.
    const strong = pitchMeasuresOn(grid, notes, chordAt).strongChordTone;
    if (strong !== undefined && strong < strongFloor) {
      passed = `only ${Math.round(strong * 100)}% of its strong beats are on their chords`;
      continue;
    }
    // The mend moves strong-beat notes up to a whole tone: the tune must still keep the toddler rules.
    const rules = childrenMelodyOkIn(ts, notes);
    if (!rules.ok) {
      passed = rules.why ?? '';
      continue;
    }
    // The first verse's notes on the new rhythm are the new tune (children-tunes.ts): the later verses are fitted to it.
    const tune = { ...own, rhythm: String(rhythm.id), notes };
    const melodies: Record<string, typeof own> = { [first!]: tune };
    const recuts: Record<string, RecutRhythm> = { [first!]: cut };
    try {
      for (const part of later) {
        const fitted = fitWordsToTuneIn(timeSignatureOf(current), tune, lines[part]!, part);
        melodies[part] = { ...own, rhythm: String(rhythm.id), notes: fitted };
        recuts[part] = { pattern: cut.pattern, source: cut.source, bars, notes: fitted.map((n) => ({ start: n.start, duration: n.duration })) };
      }
    } catch (err) {
      // Only a verse that cannot follow this rhythm passes it over; anything else is a bug and stands.
      if (!(err instanceof TuneFitError)) throw err;
      passed = err.message;
      continue;
    }
    const next = paramsWithoutSung(withRhythms(withChildrenTune(withChosenMelodies(params, type, melodies), type, tune), new Set([type]), recuts, { [type]: v }), new Set([type]), true);
    if (rhythmSignature(orchestrate(next), type) === before) continue;
    return applyVocalParams(working, next, new Set([type]));
  }
  throw new TrackEditError(409, 'no_other_rhythm', `No other ${type} rhythm changes this song and keeps every verse on the tune${passed ? ` (the last passed over: ${passed})` : ''}.`);
}
/** Rhythms a children's song's New rhythm tries: more than other songs', since a draw must take the first verse's words
 *  and the others must follow it. */
const CHILDREN_RHYTHM_TRIES = 40;
/** How many syllables a line may have over its rhythm's notes a line (on average) for the rhythm to be tried. */
const CHILDREN_RHYTHM_SPLITS = 3;
/** How far under the tune's own share of strong beats on chord notes (or the real songs' mean, if lower) a new rhythm
 *  may put it. */
export const STRONG_BEATS_SLACK = 0.1;

// ---- lyrics edited on the notes (owner 2026-11-28: the piano roll's words editable, Tab to the next note) ---------

/** The words of one lyric line from its notes' syllables as the editor shows them: a syllable ending in "-" runs on into
 *  the next ("Hel-", "lo" → "Hello"); a held note ("-") sings nothing new. */
function lineFromSyllables(syllables: readonly string[]): string {
  const words: string[] = [];
  let open = false;
  for (const raw of syllables) {
    const s = raw.trim();
    if (s === HELD) continue;
    const runsOn = s.endsWith('-');
    const text = runsOn ? s.slice(0, -1) : s;
    if (open) words[words.length - 1] += text.toLowerCase();
    else words.push(text);
    open = runsOn;
  }
  return words.join(' ');
}
const HELD = '-';

/**
 * The song with the lead's words in `section` changed note by note: `syllables` is every lead note's syllable in order
 * (as the piano roll shows them, "Hel-" "lo", "-" for a held note). The section's lines are rebuilt from them and put
 * into every section that sings the same words: a verse alone (its words are its own), every chorus (one set of words:
 * owner 2026-11-28, "all choruses - important to preserve the link"). Lines that still fit their notes keep the notes
 * (applyWrittenLyrics); otherwise the rhythm is recut to the words (applyLyricsFirst). The backing vocals follow (they
 * are regenerated from the lead). Unknown words, an empty note or a wrong count throw. On a played section the
 * syllables go onto its played notes only (editPlayedSyllables).
 */
export function editLyricSyllables(working: Song, section: string, syllables: readonly string[]): Song {
  const bars = working.arrangement[section]?.overrides?.['Vocal']?.bars;
  if (!bars) throw new TrackEditError(400, 'no_lead', `${section} has no lead vocal to edit the words of`);
  const lines = lyricLines(bars as Parameters<typeof lyricLines>[0], timeSignatureOf(working));
  const count = lines.reduce((a, l) => a + l.length, 0);
  if (syllables.length !== count) throw new TrackEditError(400, 'wrong_count', `${section} has ${count} notes, but ${syllables.length} syllables were given`);
  const empty = syllables.findIndex((s) => !s.trim());
  if (empty >= 0) throw new TrackEditError(400, 'empty_syllable', `note ${empty + 1} of ${section} has no syllable`);
  const played = playedMelodyOf(generatorParams(working).params);
  if (section in played) return editPlayedSyllables(working, section, syllables, played);
  let at = 0;
  const text = lines.map((l) => {
    const line = lineFromSyllables(syllables.slice(at, at + l.length));
    at += l.length;
    return line;
  });
  // A word typed on a note drawn by hand (held: it carried the syllable before it) makes it a note of its own words.
  const slots = lines.flat();
  const worded = slots.flatMap((s, i) => (s.held && syllables[i]!.trim() !== HELD ? [s.start] : []));
  return setLyricLines(working, section, text, worded);
}

/** The song with the held marks (HELD_NOTES_PARAM) at these starts gone from `section` and every section that shares
 *  its words, in the params and on their lead notes. */
function unheld(working: Song, section: string, starts: readonly number[]): Song {
  const type = segmentType(section);
  const names = OWN_WORDS_TYPES.has(type) ? [section] : sungSections(working).filter((s) => s.type === type).map((s) => s.name);
  const gone = (t: number) => starts.some((x) => Math.abs(x - t) < 1e-6);
  const base = generatorParams(working);
  const held = heldNotesOf(base.params);
  const next = Object.fromEntries(
    Object.entries(held)
      .map(([name, ts]) => [name, names.includes(name) ? ts.filter((t) => !gone(t)) : ts] as const)
      .filter(([, ts]) => ts.length > 0),
  );
  const { [HELD_NOTES_PARAM]: _old, ...rest } = base.params ?? {};
  const params = withInner(base, Object.keys(next).length > 0 ? { ...rest, [HELD_NOTES_PARAM]: next } : rest);
  const per = beatsPerBar(timeSignatureOf(working));
  const arrangement = { ...working.arrangement };
  for (const name of names) {
    const lane = arrangement[name]?.overrides?.[LEAD_VOCAL_TRACK];
    if (!lane?.bars) continue;
    const bars = lane.bars.map((bar, bi) => ({
      ...bar,
      notes: Object.fromEntries(
        Object.entries(bar.notes ?? {}).map(([beat, evs]) => [
          beat,
          (evs ?? []).map((ev) => {
            if (ev.type !== 'vocalNote' || !gone(bi * per + Number.parseFloat(beat))) return ev;
            const { held: _h, ...plain } = ev as typeof ev & { held?: true };
            return plain;
          }),
        ]),
      ),
    }));
    arrangement[name] = { ...arrangement[name]!, overrides: { ...arrangement[name]!.overrides, [LEAD_VOCAL_TRACK]: { ...lane, bars } } };
  }
  return { ...working, arrangement, generator: { ...working.generator!, params: { ...(working.generator!.params as Record<string, unknown>), params: params.params } } } as Song;
}

/** Same played notes: the same starts, lengths and pitches, words aside. */
const samePlayedNotes = (a: readonly SungNote[], b: readonly SungNote[]): boolean =>
  a.length === b.length && a.every((n, i) => n.start === b[i]!.start && n.duration === b[i]!.duration && n.midi === b[i]!.midi);

/**
 * Words typed note by note on a played section (owner 2026-12-11: a played melody's words change only on its own
 * notes): the syllables go onto its played notes, and onto the same notes of every played section of its type whose
 * played melody is identical (a verse alone: its words are its own); the recorded lyrics stay as they are, and no line count is judged. What Sing sang there
 * (sungAs) goes. Unknown words, or a word that does not split over its notes, are refused (400).
 */
function editPlayedSyllables(working: Song, section: string, syllables: readonly string[], played: SungMelody): Song {
  const typed = syllables.map((s) => s.trim());
  const unknown = wordsOfLine(lineFromSyllables(typed)).filter((w) => !pronounce(w));
  if (unknown.length) throw new TrackEditError(400, 'unknown_words', `these words are not in the dictionary: ${[...new Set(unknown)].join(', ')}`);
  const split = typedSyllables(typed);
  if ('problem' in split) throw new TrackEditError(400, 'syllable_split', `${section}: ${split.problem}`);
  const notes = [...played[section]!].sort((a, b) => a.start - b.start);
  const worded: SungNote[] = notes.map(({ start, duration, midi }, i) => ({ start, duration, midi, word: split.syllables[i]!.fullWord, phonemes: [...split.syllables[i]!.vocaloidPhonemes] }));
  const type = segmentType(section);
  // A verse's words are its own (OWN_WORDS_TYPES, review 2026-12-11): they go onto this verse only.
  const shares = !OWN_WORDS_TYPES.has(type);
  const names = new Set(Object.keys(played).filter((n) => n === section || (shares && segmentType(n) === type && samePlayedNotes([...played[n]!].sort((a, b) => a.start - b.start), notes))));
  const base = generatorParams(working);
  const inner: Record<string, unknown> = { ...(base.params ?? {}), [PLAYED_MELODY_PARAM]: { ...played, ...Object.fromEntries([...names].map((n) => [n, worded])) } };
  const as = Object.fromEntries(Object.entries(sungAsOf(base.params)).filter(([name]) => !names.has(name)));
  if (Object.keys(as).length > 0) inner[SUNG_AS_PARAM] = as;
  else delete inner[SUNG_AS_PARAM];
  return spliceVocalSections(working, withInner(base, inner), (name) => names.has(name));
}

/** The song as the generator makes it without any played melody, showing the vocal melody: the written melody under
 *  the played sections. */
function writtenUnderPlayed(params: GenerateParams): Song {
  const { [PLAYED_MELODY_PARAM]: _played, ...inner } = params.params ?? {};
  return orchestrate(paramsShowingMelody(withInner(params, inner)));
}

/**
 * The song with the lead's words in `section` replaced line by line (the Lyrics window: a line typed by hand, or a
 * part the lyrics chat rewrote; owner 2026-12-05), put into every section that sings the same words (a verse alone,
 * every chorus). When every line still fits its notes the notes stay (applyWrittenLyrics); otherwise the melody is
 * kept and its rhythm recut to the words (applyLyricsFirst, keepMelody). Unknown words or an empty line throw.
 */
export function setLyricLines(working: Song, section: string, text: readonly string[], unhold: readonly number[] = []): Song {
  const bars = working.arrangement[section]?.overrides?.['Vocal']?.bars;
  if (!bars) throw new TrackEditError(400, 'no_lead', `${section} has no lead vocal to set the words of`);
  const empty = text.findIndex((t) => !t.trim());
  if (empty >= 0) throw new TrackEditError(400, 'empty_line', `line ${empty + 1} of ${section} has no words`);
  const unknown = text.flatMap((t) => wordsOfLine(t.replace(/\s*\/\s*/gu, ' ')).filter((w) => !pronounce(w)));
  if (unknown.length) throw new TrackEditError(400, 'unknown_words', `these words are not in the dictionary: ${[...new Set(unknown)].join(', ')}`);
  const type = segmentType(section);
  const sameWords = OWN_WORDS_TYPES.has(type) ? [section] : sungSections(working).filter((s) => s.type === type).map((s) => s.name);
  // The words go to every section that sings them (owner 2026-11-28: "important to preserve the link"). They change
  // the recorded lyrics only: a played section (spec 2026-12-11-midi-keyboard-note-entry) keeps its notes and their own
  // words until Refit lyrics (owner 2026-12-11). The words are judged on the written melody: the notes of the first section
  // that is not played, or, with every one played, the written melody under them (the song made without its played
  // melody). So the recorded words, and the type's recut rhythm with them, always fit the written melody, which a later
  // New melody or New rhythm (dropping the played melody) lays them on.
  // Notes drawn by hand that now have words of their own (`unhold`: their starts) are judged as notes of the words; if the
  // words do not fit as they are, the recut below starts from the song as it is (held marks and all) and drops them.
  const words = unhold.length > 0 ? unheld(working, section, unhold) : working;
  const params = generatorParams(words);
  const played = playedMelodyOf(params.params);
  const judged = sameWords.find((n) => !(n in played));
  const judgedLines = lyricLines(
    (judged !== undefined ? words : writtenUnderPlayed(params)).arrangement[judged ?? section]!.overrides[LEAD_VOCAL_TRACK]!.bars as Parameters<typeof lyricLines>[0],
    timeSignatureOf(working),
  );
  // A line fits its notes when it is sung one syllable a note; a changed line, also with no stress against its notes
  // (owner 2026-12-12: "snack" changed to "play" in "We'll move snack time up" stayed on a weak note: changed words
  // re-fit the rhythm). Lines left as they were are not judged again.
  const before = sungSections(working).find((s) => s.name === section)?.words ?? [];
  const same = (t: string, i: number) => before[i] !== undefined && before[i]!.trim().toLowerCase() === t.trim().toLowerCase();
  const fits =
    text.length === judgedLines.length &&
    text.every(
      (t, i) =>
        !t.includes('/') &&
        sungLineSyllables(t, judgedLines[i]!, true) !== undefined &&
        // a line with a note drawn by hand that now gets its word keeps its notes: the placement is the user's
        (same(t, i) || judgedLines[i]!.some((s) => unhold.some((u) => Math.abs(u - s.start) < 1e-6)) || (lineStressClashes(t, judgedLines[i]!)?.length === 0 && lineWordSplits(t, judgedLines[i]!)?.length === 0)),
    );
  if (fits) return applyWrittenLyrics(words, Object.fromEntries(sameWords.map((n) => [n, [...text]])));
  // the lines whose words changed: only they are recut (owner 2026-12-13, keepUnchangedLines)
  const changed = new Set(text.flatMap((t, i) => (same(t, i) ? [] : [i])));
  if (!OWN_WORDS_TYPES.has(type)) return keepUnchangedLines(working, applyLyricsFirst(working, { [type]: text }, { keepMelody: true }), section, changed);
  // every section of a verse-like type needs its own words for the recut: the others keep theirs
  const others = sungSections(working).filter((s) => s.type === type && s.name !== section);
  const recut = keepUnchangedLines(working, applyLyricsFirst(working, { ...Object.fromEntries(others.map((s) => [s.name, s.words])), [section]: text }, { keepMelody: true }), section, changed);
  // The recut chooses one rhythm for all of them; the others' words did not change, so they stay exactly as they were
  // (owner 2026-12-13: changing verse2's words had verse1's great take go out of date).
  return withSectionsAsBefore(recut, working, new Set(others.map((s) => s.name)));
}

/**
 * After a recut for changed words, the lines whose words did not change put back as they were (owner 2026-12-13:
 * "Teddy" changed to "toy cars" in the chorus's third line recut the whole chorus, losing the notes moved by hand in
 * the other lines, and every chorus's singing went out of date). On a chosen melody (the generator's, edited by hand
 * in its notes), its notes and its recut rhythm are taken from the recut only within the time the changed lines take,
 * before or after; elsewhere they stay as they were, with their lyric line starts and held notes. A changed line that
 * now needs time an unchanged line's notes take (it grew into it) leaves the whole recut, the neighbours making room.
 * A melody that is not chosen keeps its other lines in the recut already (a note kept as its pattern has it).
 */
const EPS = 1e-6;
function keepUnchangedLines(working: Song, recut: Song, section: string, changed: ReadonlySet<number>): Song {
  const type = segmentType(section);
  const was = generatorParams(working);
  const now = generatorParams(recut);
  const oldChosen = chosenMelodiesOf(was.params);
  const newChosen = chosenMelodiesOf(now.params);
  const part = section in oldChosen ? section : type in oldChosen ? type : undefined;
  if (part === undefined || changed.size === 0) return recut;
  const before = oldChosen[part]!;
  const after = newChosen[part];
  if (after === undefined || after.bars !== before.bars) throw new Error(`keepUnchangedLines: the recut changed the ${part} melody's length`);
  const pattern = before.bars * beatsPerBar(timeSignatureOf(working));
  const linesIn = (song: Song) => {
    const bars = song.arrangement[section]?.overrides?.[LEAD_VOCAL_TRACK]?.bars;
    if (!bars) throw new Error(`keepUnchangedLines: ${section} has no lead vocal`);
    return lyricLines(bars as Parameters<typeof lyricLines>[0], timeSignatureOf(song)).filter((l) => l[0]!.start < pattern - EPS);
  };
  const oldLines = linesIn(working);
  const newLines = linesIn(recut);
  if (oldLines.length !== newLines.length) throw new Error(`keepUnchangedLines: ${section} had ${oldLines.length} lines in its melody, the recut ${newLines.length}`);
  const end = (l: LyricLine) => l.at(-1)!.start + l.at(-1)!.duration;
  const windows = [...changed].map((i) => ({ from: Math.min(oldLines[i]![0]!.start, newLines[i]![0]!.start), to: Math.max(end(oldLines[i]!), end(newLines[i]!)) }));
  const inChanged = (t: number) => windows.some((w) => t >= w.from - EPS && t < w.to - EPS);
  // an unchanged line the changed one grew into: the whole recut stands
  if (oldLines.some((l, i) => !changed.has(i) && l.some((n) => inChanged(n.start)))) return recut;
  const splice = <N extends { readonly start: number }>(old: readonly N[], fresh: readonly N[]): N[] =>
    [...old.filter((n) => !inChanged(n.start)), ...fresh.filter((n) => inChanged(n.start))].sort((a, b) => a.start - b.start);
  const inner: Record<string, unknown> = { ...(now.params ?? {}) };
  inner[CHOSEN_MELODIES_PARAM] = { ...newChosen, [part]: { ...after, notes: splice(before.notes, after.notes) } };
  const oldRhythm = lyricRhythmsOf(was.params)[part];
  const newRhythm = lyricRhythmsOf(now.params)[part];
  if (oldRhythm !== undefined && newRhythm !== undefined && oldRhythm.bars === newRhythm.bars) {
    inner[LYRIC_RHYTHMS_PARAM] = { ...lyricRhythmsOf(now.params), [part]: { ...newRhythm, notes: splice(oldRhythm.notes, newRhythm.notes) } };
  }
  // the sections singing the part: their lyric line starts and held notes as they were, a changed line's start moved
  const sings = (name: string) => name === part || (part === segmentType(name) && !(name in newChosen));
  const oldStarts = lyricLineStartsOf(was.params);
  const oldHeld = heldNotesOf(was.params);
  const starts: Record<string, number[]> = { ...lyricLineStartsOf(now.params) };
  const held: Record<string, number[]> = { ...heldNotesOf(now.params) };
  for (const { name } of working.songStructure) {
    if (!sings(name)) continue;
    const at = (t: number) => t - Math.floor(t / pattern + EPS) * pattern;
    if (name in oldStarts) {
      starts[name] = oldStarts[name]!.map((t) => {
        const k = oldLines.findIndex((l) => Math.abs(l[0]!.start - at(t)) < EPS);
        return k >= 0 && changed.has(k) ? t - at(t) + newLines[k]![0]!.start : t;
      });
    }
    const keptHeld = (oldHeld[name] ?? []).filter((t) => !inChanged(at(t)));
    if (keptHeld.length > 0) held[name] = keptHeld;
  }
  if (Object.keys(starts).length > 0) inner[LYRIC_LINE_STARTS_PARAM] = starts;
  if (Object.keys(held).length > 0) inner[HELD_NOTES_PARAM] = held;
  return spliceVocalSections(recut, { ...now, params: inner }, (name) => !(name in playedMelodyOf(now.params)) && !(name in sungMelodyOf(now.params)) && sings(name));
}

/** What a section's vocals are made from, kept per section in the generator params. */
const PER_SECTION_PARAMS = [CHOSEN_MELODIES_PARAM, LYRIC_RHYTHMS_PARAM, LYRIC_LINE_STARTS_PARAM, WRITTEN_LYRICS_PARAM, SUB_PHRASES_PARAM, SUNG_AS_PARAM, SUNG_MELODY_PARAM, HELD_NOTES_PARAM] as const;

/** `song` with the sections `names` made as in `before` again: their entries of the per-section params put back (a
 *  section without its own entry there took its type's, which it now gets as its own; taken away where `before` had
 *  neither) and their vocal tracks regenerated from them. */
function withSectionsAsBefore(song: Song, before: Song, names: ReadonlySet<string>): Song {
  if (names.size === 0) return song;
  const now = generatorParams(song);
  const was = generatorParams(before).params ?? {};
  const inner: Record<string, unknown> = { ...(now.params ?? {}) };
  for (const key of PER_SECTION_PARAMS) {
    const entries = { ...((inner[key] as Record<string, unknown> | undefined) ?? {}) };
    const old = (was[key] as Record<string, unknown> | undefined) ?? {};
    for (const name of names) {
      const was = name in old ? old[name] : old[segmentType(name)];
      if (was !== undefined) entries[name] = was;
      else delete entries[name];
    }
    if (Object.keys(entries).length > 0) inner[key] = entries;
    else delete inner[key];
  }
  return spliceVocalSections(song, withInner(now, inner), (name) => names.has(name));
}
