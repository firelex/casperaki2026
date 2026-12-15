// Sequencer track editing (any signed-in user; the /api session gate applies).
//
//   POST /api/tracks/options  { song }      -> { tracks, families }
//     every track's family / sound / whether it can be regenerated (melodic tracks: the octaves the engine shifts their
//     sound by, octaveShift), and per instrument family the sounds the song's genre allows (public names).
//   POST /api/tracks/edit     { song, op }  -> { song, track }
//     op: { kind: 'changeSound', track, soundId }
//       | { kind: 'newPattern', track }
//       | { kind: 'addTrack', family, segments, soundId? }
//       | { kind: 'setDrumSound', role, soundId | null }   (null: genre default)
//       | { kind: 'newMelody', section }   a new melody (its chords and every part
//                                          under it, the phrase bank's words) for every section of that type
//       | { kind: 'writeMelody', types? }  the vocal tracks show the melody the generator chose (new songs start empty);
//                                          with types, a new melody for those section types only
//       | { kind: 'applySung', result, sungOver, partial?, keepWritten? }  a finished Sing (or, with partial, Transcribe melody) task's result put into the posted working copy (sungOver: the saved version, whose take fingerprints it keeps; partial: the result covers only its melody's sections; keepWritten: Sing, the lead keeps the melody as written)
//       | { kind: 'applyAceLayer', result }  a finished ACE layer task's clips on their "ACE <Instrument>" track
//       | { kind: 'setRapLyrics', lyrics }  the rap's words of some sections (section → lines)
//       | { kind: 'applyVocalFx', result }  a finished Add vocal FX task's patches as the song's vocal-fx artifacts
//       | { kind: 'setVocalFxOn', onIds }  exactly these vocal-fx artifacts ticked on, the rest muted (an approved one must be on)
//       | { kind: 'approveVocalFx', id }  that vocal-fx artifact approved: it plays, and later runs keep it
//       | { kind: 'unapproveVocalFx', id }  that approved vocal-fx artifact a suggestion again (still playing)
//       | { kind: 'rejectVocalFx', id }  that vocal-fx artifact removed, and never suggested again on those words there
//       | { kind: 'setTakesMuted', track, segment, muted }  every take of a track in a section muted or unmuted
//       | { kind: 'addUserAudio' | 'moveUserAudio' | 'deleteUserAudio' | 'setUserAudioNotes', track, ... }  uploaded tracks
//       | { kind: 'addSectionChops', section, sha256, durationSeconds, lufs, startSec, withSinging?, options? }  a section's vocal chops
//       | { kind: 'setChopsWithSinging', section, withSinging }  its chops replacing its singing or under it
//       | { kind: 'setTrackOrder', order }  the track list in the order the user dragged it
//       | { kind: 'editLyrics', section, syllables }  the lead's words edited note by note (every chorus, the backings follow)
//       | { kind: 'setLyrics', section, lines }  the lead's words replaced line by line (the Lyrics window)
//       | { kind: 'applyLyrics', lyrics }  written lyrics (section → lines) on the vocal tracks (a finished Write
//                                          lyrics task merged into unsaved edits, tasks before 2026-11-27)
//       | { kind: 'applyLyricsFirst', lyrics }  lyrics written first (section type → lines): a rhythm bent to them
//       | { kind: 'newRhythm', section }   another rhythm bent to the words of every section of that type
//       | { kind: 'setLeadMelody', section, sections, notes }  the lead of `sections` played in from a MIDI keyboard
//                                          (notes: beats from the section start; section: the one shown, among sections)
//       | { kind: 'addLeadNote', section, start, duration, midi }  a lead note drawn in the piano roll (owner 2026-12-13)
//       | { kind: 'setLeadTiming', section, start, to, duration }  one lead note made longer or shorter and moved in
//                                       time (owner 2026-12-12), its pitch and word with it
//       | { kind: 'moveLeadNotes', section, starts, rows, shift }  several lead notes moved together, up or down
//                                          (rows: semitones) or in time (shift: beats) (owner 2026-12-12)
//       | { kind: 'setDrumPattern', sections, pattern }  the drums of `sections` given one of the generator's patterns
//                                          (DRUM_PATTERN_CHOICES), or the generator's own again (null) (owner 2026-12-13)
//       | { kind: 'newSectionFill', sections, size }  a new fill ending each of `sections` (small, medium, big; null:
//                                          none) (owner 2026-12-13)
//       | { kind: 'copyLeadMelody', section }  the section's melody line (pitches) given to the other sections of its
//                                          kind, each keeping its rhythm and words (owner 2026-12-12)
//       | { kind: 'setNoteLevel', section, starts, gainDb | null, everywhere }  lead notes played quieter (null: at
//                                          their level again), here or in every section of its kind (owner 2026-12-13)
//       | { kind: 'setLeadPitch', section, start, midi }  one lead note moved up or down, nothing else changed (owner
//                                          2026-12-11; start: beats from the section start)
//       | { kind: 'refitLyrics', section, sections }  the lyrics put onto the played notes of `sections` (Refit lyrics,
//                                          owner 2026-12-11); the answer adds `dropped` (syllables left over) and
//                                          `spare` (notes without a syllable)
//       | { kind: 'addPartNote', track, section, start, duration, midi }  a note drawn on a melodic track (Synths, Keys,
//                                          Bass…; Plan 2 Task 2): start and duration in beats from the section start,
//                                          midi as stored in the song (before the sound's octave shift); the part is
//                                          written out as explicit notes first
//       | { kind: 'deletePartNotes', track, section, starts, midis }  notes of a melodic track taken out (starts[i], midis[i])
//       | { kind: 'movePartNote', track, section, start, midi, to: { start, duration, midi } }  one such note moved
//       | { kind: 'copyPart', track, from, to, bars? }  a melodic track's part in `from` copied into the sections `to`
//                                          (Plan 2 Task 3): each gets the source's first `bars` bars (default: the
//                                          shorter of the two sections) as it plays them, marked hand-written; the
//                                          answer adds `summary` (how many bars went where)
//       | { kind: 'bringIn', fromProjectId, vocals, userAudio }  the vocals (words, sung melody, takes, effects) and/or the
//                                          uploaded tracks named of another of the owner's saved songs, as they are
//                                          (Plan 2 Task 5, edits/bring-in.ts); another owner's project is not found
//       | { kind: 'setSectionChords', sections, bars }  those sections' chords (one list a bar: 1, 2 or a chord a beat),
//                                          every track there but the lead made again over them
//     The edit is recorded in the song's generator block and only the edited
//     track changes in the posted (working) song (for a new melody: every track
//     of the sections of that type). Removing a track is a client-side edit.
//
//   POST /api/tracks/chord-fit { song, section } -> { bars: string[][] }
//     chords that fit the lead melody of the section: one list a bar, its two half-bar chords (one when they agree).
//
//   POST /api/tracks/drum-kit { song }     -> { kit: [{ role, label, family,
//     soundId, name, overridden }] }: the drums the engine plays for the song,
//     in engine order (role = the engine's drum channel name, e.g. snareDrum1);
//     kits: [{ kit, label, current }]: the whole kits to choose (each style's,
//     the song's own first), current = the one the song plays.
//
// See packages/arrangement/src/edits/track-edits.ts and drums/kit.ts.

import type { PlayableRange } from '../sounds/playableRanges.js';
import { Router, type Response } from 'express';
import { z } from 'zod';

import { TaskError } from '../tasks/tasks.js';

import {
  addSection,
  setRoll,
  setTransition,
  transitionSoundChoices,
  notesAsPiano,
  vocalAsPiano,
  finalChordRootForSegment,
  isSwappableTransition,
  loadValidatedCatalog,
  pickTransitionSound,
  resolveTransitionSound,
  TRANSITION_TYPES,
  DRUM_ROLE_LABELS,
  drumKit,
  drumKits,
  editTrack,
  publicNameOf,
  refitLyrics,
  setLeadMelody,
  copyLeadMelody,
  DRUM_PATTERN_CHOICES,
  newSectionFill,
  setDrumPattern,
  removeAdlibs,
  writeAdlibs,
  type AdlibRange,
  applyAdlibTakes,
  moveLeadNotes,
  setLeadPitch,
  setLeadTiming,
  setNoteLevel,
  addLeadNote,
  addPartNote,
  deletePartNotes,
  movePartNote,
  copyPart,
  copyPartSummary,
  setSectionChords,
  songDrumSounds,
  TrackEditError,
  TrackEditRequestSchema,
  trackOptions,
} from '@casperaki/arrangement';
import { AceLayerResultSchema, applyAceLayer, applyVocalFx, approveVocalFx, rejectVocalFx, setVocalFxOn, unapproveVocalFx, VocalFxResultSchema, applyLyricsFirst, applyRapLyrics, editLyricSyllables, setLyricLines, setTakesMuted, applySungVocalsOver, applyWrittenLyrics, newMelody, newRhythm, segmentType, writeMelody, WrittenLyricsSchema } from '@casperaki/arrangement';
import { addSectionChops, addUserAudioTrack, setChopsWithSinging, deleteUserAudioTrack, moveUserAudio, setTrackOrder, setUserAudioFades, setUserAudioNotes, setUserAudioTake, trimUserAudio } from '@casperaki/arrangement';
import { ADLIBS_TRACK, AdlibsSettingsSchema, ChopOnClipSchema, ChopOptionsSchema, contentHash, parseSong, USER_AUDIO_GROUPS, vocalTakeFingerprint, sectionChopsTrack, withLineParts, type Song } from '@casperaki/song-schema';

import { octaveAdjustmentFor, resolveSnareRollSamples, storedSnareRollSamples } from '@casperaki/engine-adapter';
import { leadMelodyOf, sectionChords } from '../hum/sectionChords.js';
import { SingResultSchema } from '../sing/singTask.js';
import { ownerOf } from './songs.js';
import { bringIn } from '../edits/bring-in.js';


const OptionsBody = z.object({ song: z.unknown() }).strict();
const ChordFitBody = z.object({ song: z.unknown(), section: z.string().min(1) }).strict();
const VocalEditSchema = z.union([
  z.object({ kind: z.literal('newMelody'), section: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('writeMelody'), types: z.array(z.string().min(1)).optional() }).strict(),
  z.object({ kind: z.literal('applyLyrics'), lyrics: WrittenLyricsSchema }).strict(),
  z.object({ kind: z.literal('applyLyricsFirst'), lyrics: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)) }).strict(),
  z.object({ kind: z.literal('newRhythm'), section: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('applySung'), result: SingResultSchema, sungOver: z.unknown(), partial: z.boolean().optional(), keepWritten: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('applyAceLayer'), result: AceLayerResultSchema }).strict(),
  // Rap like singing (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): the rap's words of some sections,
  // and a take (one track, one section) muted or unmuted.
  z.object({ kind: z.literal('setRapLyrics'), lyrics: z.record(z.string().min(1), z.array(z.string())) }).strict(),
  z.object({ kind: z.literal('applyVocalFx'), result: VocalFxResultSchema }).strict(),
  z.object({ kind: z.literal('setVocalFxOn'), onIds: z.array(z.string().min(1)) }).strict(),
  z.object({ kind: z.literal('rejectVocalFx'), id: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('approveVocalFx'), id: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('unapproveVocalFx'), id: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('setTakesMuted'), track: z.string().min(1), segment: z.string().min(1), muted: z.boolean() }).strict(),
  // The lead's words in a section edited note by note (every lead note's syllable, in order).
  z.object({ kind: z.literal('editLyrics'), section: z.string().min(1), syllables: z.array(z.string()).min(1) }).strict(),
  // The lead's words in a section replaced line by line (the Lyrics window: typed, or rewritten by the lyrics chat).
  z.object({ kind: z.literal('setLyrics'), section: z.string().min(1), lines: z.array(z.string()).min(1) }).strict(),
  // The lead melody played in from a MIDI keyboard (spec 2026-12-11-midi-keyboard-note-entry): `section` is the one the
  // editor shows, `sections` every section that takes the notes (beats from the section start).
  z
    .object({
      kind: z.literal('setLeadMelody'),
      section: z.string().min(1),
      sections: z.array(z.string().min(1)).min(1),
      notes: z.array(z.object({ start: z.number().finite(), duration: z.number().finite(), midi: z.number().int() }).strict()),
    })
    .strict(),
  // Lead notes played quieter (owner 2026-12-13): only their level changes; null = their level again.
  z.object({ kind: z.literal('setNoteLevel'), section: z.string().min(1), starts: z.array(z.number().finite()).min(1), gainDb: z.number().finite().nullable(), everywhere: z.boolean() }).strict(),
  // A lead note moved up or down (owner 2026-12-11): only its pitch changes.
  z.object({ kind: z.literal('setLeadPitch'), section: z.string().min(1), start: z.number().finite(), midi: z.number().int() }).strict(),
  // A lead note made longer or shorter and moved in time (owner 2026-12-12): its pitch and word go with it.
  z.object({ kind: z.literal('addLeadNote'), section: z.string().min(1), start: z.number().finite(), duration: z.number().finite(), midi: z.number().int() }).strict(),
  z.object({ kind: z.literal('addPartNote'), track: z.string().min(1), section: z.string().min(1), start: z.number().finite(), duration: z.number().finite(), midi: z.number().int() }).strict(),
  z.object({ kind: z.literal('copyPart'), track: z.string().min(1), from: z.string().min(1), to: z.array(z.string().min(1)).min(1), bars: z.number().int().positive().optional() }).strict(),
  z.object({ kind: z.literal('deletePartNotes'), track: z.string().min(1), section: z.string().min(1), starts: z.array(z.number().finite()).min(1), midis: z.array(z.number().int()).min(1) }).strict(),
  z
    .object({
      kind: z.literal('movePartNote'),
      track: z.string().min(1),
      section: z.string().min(1),
      start: z.number().finite(),
      midi: z.number().int(),
      to: z.object({ start: z.number().finite(), duration: z.number().finite(), midi: z.number().int() }).strict(),
    })
    .strict(),
  z.object({ kind: z.literal('setLeadTiming'), section: z.string().min(1), start: z.number().finite(), to: z.number().finite(), duration: z.number().finite() }).strict(),
  // Several lead notes moved together (owner 2026-12-12): up or down, or in time.
  z.object({ kind: z.literal('moveLeadNotes'), section: z.string().min(1), starts: z.array(z.number().finite()).min(1), rows: z.number().int(), shift: z.number().finite() }).strict(),
  // Drum pattern… and New fill (owner 2026-12-13): one section or every section of its kind.
  z.object({ kind: z.literal('setDrumPattern'), sections: z.array(z.string().min(1)).min(1), pattern: z.enum(DRUM_PATTERN_CHOICES).nullable() }).strict(),
  z.object({ kind: z.literal('newSectionFill'), sections: z.array(z.string().min(1)).min(1), size: z.enum(['small', 'medium', 'big']).nullable() }).strict(),
  // Copy melody to other verses (owner 2026-12-12): the pitches only; rhythm and words stay.
  z.object({ kind: z.literal('copyLeadMelody'), section: z.string().min(1) }).strict(),
  // Refit lyrics (owner 2026-12-11): the section's lyrics put onto the played notes of `sections`, in order.
  z.object({ kind: z.literal('refitLyrics'), section: z.string().min(1), sections: z.array(z.string().min(1)).min(1) }).strict(),
  // Chords set for sections (found for a played melody, or typed): one chord list per bar.
  z.object({ kind: z.literal('setSectionChords'), sections: z.array(z.string().min(1)).min(1), bars: z.array(z.array(z.string().min(1))).min(1) }).strict(),
  // Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): added (after
  // the audio went up to POST /api/uploads/track), moved left or right, deleted, a vocal's notes; the track order.
  z
    .object({
      kind: z.literal('addUserAudio'),
      track: z.string().min(1),
      group: z.enum(USER_AUDIO_GROUPS),
      startSec: z.number().finite(),
      sha256: z.string().min(1),
      durationSeconds: z.number().positive(),
      lufs: z.number().finite(),
      after: z.string().min(1).optional(),
      order: z.array(z.string().min(1)).optional(),
    })
    .strict(),
  // A sung section turned into vocal chops (after POST /api/uploads/section-chops made them); undone by deleteUserAudio.
  z.object({ kind: z.literal('addSectionChops'), section: z.string().min(1), sha256: z.string().min(1), durationSeconds: z.number().positive(), lufs: z.number().finite(), startSec: z.number().min(0), withSinging: z.boolean().optional(), options: ChopOptionsSchema.optional(), chopList: z.array(ChopOnClipSchema).optional() }).strict(),
  // Its chops replacing its singing (Chops only) or under it (Chops and singing).
  z.object({ kind: z.literal('setChopsWithSinging'), section: z.string().min(1), withSinging: z.boolean() }).strict(),
  z.object({ kind: z.literal('moveUserAudio'), track: z.string().min(1), startSec: z.number().finite() }).strict(),
  z.object({ kind: z.literal('trimUserAudio'), track: z.string().min(1), startSec: z.number().finite(), offsetSec: z.number().finite(), lengthSec: z.number().finite() }).strict(),
  z.object({ kind: z.literal('setUserAudioFades'), track: z.string().min(1), fadeInSec: z.number().finite(), fadeOutSec: z.number().finite() }).strict(),
  z.object({ kind: z.literal('deleteUserAudio'), track: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('setUserAudioTake'), track: z.string().min(1), sha256: z.string().min(1), durationSeconds: z.number().positive(), lufs: z.number().finite() }).strict(),
  // Ad-libs (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): written on the Ad-libs lane, or taken away.
  z.object({ kind: z.literal('setAdlibs'), settings: AdlibsSettingsSchema }).strict(),
  // Remove ad-libs, or the Ad-libs track deleted (in `sections` only, when given)
  z.object({ kind: z.literal('removeAdlibs'), sections: z.array(z.string().min(1)).min(1).optional() }).strict(),
  // A finished Sing ad-libs result put into the editor's working song (its unsaved edits kept).
  z.object({ kind: z.literal('applyAdlibTakes'), result: SingResultSchema }).strict(),
  z.object({ kind: z.literal('setTrackOrder'), order: z.array(z.string().min(1)) }).strict(),
  z.object({ kind: z.literal('bringIn'), fromProjectId: z.string().min(1), vocals: z.boolean(), userAudio: z.array(z.string().min(1)) }).strict(),
  z
    .object({
      kind: z.literal('setUserAudioNotes'),
      track: z.string().min(1),
      notes: z.array(z.object({ onsetSec: z.number().min(0), offsetSec: z.number().min(0), midi: z.number().int().min(0).max(127) }).strict()),
    })
    .strict(),
]);
/** songId: the saved project the working song belongs to (a new melody waits while the project is being sung). */
const EditBody = z.object({ song: z.unknown(), songId: z.string().min(1).optional(), op: z.union([TrackEditRequestSchema, VocalEditSchema]) }).strict();

const VocalPianoBody = z.object({ song: z.unknown(), track: z.string().min(1) }).strict();
const NotesPianoBody = z
  .object({ song: z.unknown(), notes: z.array(z.object({ pitch: z.number().int().min(0).max(127), start: z.number().min(0), length: z.number().positive() })) })
  .strict();

const SetTransitionBody = z
  .object({
    song: z.unknown(),
    segments: z.array(z.string().min(1)).min(1),
    type: z.string().min(1),
    placement: z.enum(['beginningOfSegment', 'midSegment', 'endOfSegment']),
    on: z.boolean(),
    /** The sound to play (library-sound transitions; a pack for tonal reverses / percussion fills). */
    soundId: z.string().min(1).optional(),
  })
  .strict();

const Rise = z.object({ fromVelocity: z.number(), semitones: z.number(), toVelocity: z.number() }).strict();
const SetRollBody = z
  .object({
    song: z.unknown(),
    section: z.string().min(1),
    atBar: z.number().int().optional(),
    lengthInBars: z.number().int().optional(),
    stepsPerBar: z.union([z.literal(32), z.literal(192)]).optional(),
    pattern: z.object({ snareDrum1: z.string(), snareDrum2: z.string().optional() }).strict().optional(),
    // null: no rise / no second snare of its own (the panel's blank fields)
    rise: Rise.nullable().optional(),
    soundId: z.string().min(1).optional(),
    soundId2: z.string().min(1).nullable().optional(),
  })
  .strict();

const AddSectionBody = z
  .object({ song: z.unknown(), type: z.string().min(1), index: z.number().int().min(0), bars: z.number().int().min(1).max(64).optional() })
  .strict();

export interface TracksRouterDeps {
  /** The sections a sing on the owner's saved song is singing or waits to put in, or null: an edit may change any
   *  other part of the song, never these (their takes could not go in). */
  readonly sectionsBeingSung: (ownerId: string, songId: string) => readonly string[] | null;
  /** The range (MIDI) a singer sings ad-libs in (a TaskError for an unknown singer or no singing set up). */
  readonly adlibRange: (ownerId: string, singerId: string) => AdlibRange;
  /** The notes a sound can play (MIDI; undefined: every note), from the sound library; absent when no library is set
   *  up (nothing can be heard then either), and the tracks are listed without ranges. */
  readonly soundRange?: (soundId: string) => PlayableRange | undefined;
  /** The owner's saved song of a project (by its id, or a version's song id), or undefined when the owner has no such
   *  project (Bring in from another song). */
  readonly savedSong: (ownerId: string, projectId: string) => Song | undefined;
}

/** Refuses (409) an edit that changes a section being sung (`sung`): its tempo, chords or vocal lanes, as the sing's
 *  result checks them when it goes in. A chorus melody edit changes every chorus, so it is checked on the result. */
function keepSung(before: Song, after: Song, sung: readonly string[]): void {
  if (before.bpm !== after.bpm) throw new TrackEditError(409, 'already_singing', `Sing is running: the tempo cannot change until it is in`);
  const vocal = (song: Song) => song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'Vocal').map((d) => d.name);
  const tracks = [...new Set([...vocal(before), ...vocal(after)])];
  const changed = sung.filter((segment) => before.arrangement[segment] !== undefined && tracks.some((t) => vocalTakeFingerprint(before, segment, t) !== vocalTakeFingerprint(after, segment, t)));
  if (changed.length > 0) throw new TrackEditError(409, 'already_singing', `Sing is singing ${changed.join(', ')}: this change would alter ${changed.length === 1 ? 'it' : 'them'}. Change it once Sing is in, or change another part.`);
}

export function createTracksRouter({ sectionsBeingSung, adlibRange, soundRange, savedSong }: TracksRouterDeps): Router {
  const router = Router();

  router.post('/api/tracks/options', (req, res) => {
    const body = OptionsBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message });
    const song = songOf(body.data.song, res);
    if (!song) return;
    return run(res, () => {
      const base = trackOptions(song);
      // the octaves the engine shifts a melodic track's sound by: its piano roll shows the notes where they sound
      const o = {
        ...base,
        tracks: Object.fromEntries(
          Object.entries(base.tracks).map(([name, t]) => [name, t.family !== null && t.family !== 'drums' && t.soundId !== null ? { ...t, octaveShift: octaveAdjustmentFor(t.soundId) } : t]),
        ),
      };
      if (soundRange === undefined) return o;
      // each track's sound's playable range: Change sound compares a new sound's against it (owner 2026-12-13)
      const tracks = Object.fromEntries(
        Object.entries(o.tracks).map(([name, t]) => {
          const range = t.family !== null && t.family !== 'drums' && t.soundId !== null ? soundRange(t.soundId) : undefined;
          return [name, range ? { ...t, range } : t];
        }),
      );
      return { ...o, tracks };
    });
  });

  router.post('/api/tracks/edit', (req, res) => {
    const body = EditBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const parsed = songOf(body.data.song, res);
    if (!parsed) return;
    // Lines sung before takes kept their lyric lines apart get them while they still match, so this edit puts only the
    // lyric line it touches out of date (withLineParts).
    const song = withLineParts(parsed);
    const op = body.data.op;
    const songId = body.data.songId;
    // While Sing runs, an edit may change every section but those being sung (owner 2026-12-12).
    const sung = songId !== undefined ? sectionsBeingSung(ownerOf(req), songId) : null;
    const run = (r: Response, fn: () => { song: Song }) =>
      runEdit(r, () => {
        const out = fn();
        if (sung !== null) keepSung(song, out.song, sung);
        return out;
      });
    if (op.kind === 'newMelody') return run(res, () => ({ song: newMelody(song, segmentType(op.section)).song, track: 'Vocal' }));
    if (op.kind === 'newRhythm') return run(res, () => ({ song: newRhythm(song, segmentType(op.section)), track: 'Vocal' }));
    if (op.kind === 'applyLyricsFirst') return run(res, () => ({ song: applyLyricsFirst(song, op.lyrics), track: 'Vocal' }));
    if (op.kind === 'writeMelody') return run(res, () => ({ song: writeMelody(song, op.types), track: 'Vocal' }));
    if (op.kind === 'applyAceLayer') return run(res, () => ({ song: applyAceLayer(song, op.result), track: op.result.track }));
    if (op.kind === 'applyLyrics') return run(res, () => ({ song: applyWrittenLyrics(song, op.lyrics), track: 'Vocal' }));
    if (op.kind === 'setRapLyrics') return run(res, () => ({ song: applyRapLyrics(song, op.lyrics), track: 'Vocal' }));
    if (op.kind === 'editLyrics') return run(res, () => ({ song: editLyricSyllables(song, op.section, op.syllables), track: 'Vocal' }));
    if (op.kind === 'setLyrics') return run(res, () => ({ song: setLyricLines(song, op.section, op.lines), track: 'Vocal' }));
    if (op.kind === 'setNoteLevel') return run(res, () => ({ song: setNoteLevel(song, { section: op.section, starts: op.starts, gainDb: op.gainDb, everywhere: op.everywhere }), track: 'Vocal' }));
    if (op.kind === 'setLeadPitch') return run(res, () => ({ song: setLeadPitch(song, { section: op.section, start: op.start, midi: op.midi }), track: 'Vocal' }));
    if (op.kind === 'addLeadNote') return run(res, () => ({ song: addLeadNote(song, { section: op.section, start: op.start, duration: op.duration, midi: op.midi }), track: 'Vocal' }));
    if (op.kind === 'addPartNote') return run(res, () => ({ song: addPartNote(song, { track: op.track, section: op.section, start: op.start, duration: op.duration, midi: op.midi }), track: op.track }));
    if (op.kind === 'deletePartNotes') return run(res, () => ({ song: deletePartNotes(song, { track: op.track, section: op.section, starts: op.starts, midis: op.midis }), track: op.track }));
    if (op.kind === 'movePartNote') return run(res, () => ({ song: movePartNote(song, { track: op.track, section: op.section, start: op.start, midi: op.midi, to: op.to }), track: op.track }));
    if (op.kind === 'copyPart') {
      const edit = { track: op.track, from: op.from, to: op.to, ...(op.bars !== undefined ? { bars: op.bars } : {}) };
      return run(res, () => ({ song: copyPart(song, edit), track: op.track, summary: copyPartSummary(song, edit) }));
    }
    if (op.kind === 'setLeadTiming') return run(res, () => ({ song: setLeadTiming(song, { section: op.section, start: op.start, to: op.to, duration: op.duration }), track: 'Vocal' }));
    if (op.kind === 'moveLeadNotes') return run(res, () => ({ song: moveLeadNotes(song, { section: op.section, starts: op.starts, rows: op.rows, shift: op.shift }), track: 'Vocal' }));
    if (op.kind === 'setDrumPattern') return run(res, () => ({ song: setDrumPattern(song, { sections: op.sections, pattern: op.pattern }), track: 'Drums' }));
    if (op.kind === 'newSectionFill') return run(res, () => ({ song: newSectionFill(song, { sections: op.sections, size: op.size }), track: 'Drums' }));
    if (op.kind === 'copyLeadMelody') return run(res, () => ({ song: copyLeadMelody(song, { section: op.section }), track: 'Vocal' }));
    if (op.kind === 'setLeadMelody') {
      if (!op.sections.includes(op.section)) {
        return res.status(400).json({ error: 'section_not_edited', message: `The section shown (${op.section}) is not among the sections to change (${op.sections.join(', ')}).` });
      }
      return run(res, () => ({ song: setLeadMelody(song, { sections: op.sections, notes: op.notes }), track: 'Vocal' }));
    }
    if (op.kind === 'refitLyrics') {
      if (!op.sections.includes(op.section)) {
        return res.status(400).json({ error: 'section_not_edited', message: `The section shown (${op.section}) is not among the sections to change (${op.sections.join(', ')}).` });
      }
      return run(res, () => {
        const { song: refitted, dropped, spare } = refitLyrics(song, op.sections);
        return { song: refitted, track: 'Vocal', dropped, spare };
      });
    }
    if (op.kind === 'setAdlibs') {
      let range: AdlibRange;
      try {
        range = adlibRange(ownerOf(req), op.settings.singerId);
      } catch (err) {
        if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
        throw err;
      }
      return run(res, () => ({ ...writeAdlibs(song, op.settings, range), track: ADLIBS_TRACK }));
    }
    if (op.kind === 'applyAdlibTakes') return run(res, () => ({ song: applyAdlibTakes(song, op.result.takes), track: ADLIBS_TRACK }));
    if (op.kind === 'removeAdlibs') return run(res, () => ({ song: removeAdlibs(song, op.sections), track: ADLIBS_TRACK }));
    if (op.kind === 'setSectionChords') return run(res, () => ({ song: setSectionChords(song, op.sections, op.bars), track: 'Vocal' }));
    if (op.kind === 'addUserAudio') {
      const { kind: _k, ...upload } = op;
      return run(res, () => ({ song: addUserAudioTrack(song, upload), track: op.track }));
    }
    if (op.kind === 'addSectionChops') return run(res, () => ({ song: addSectionChops(song, op), track: sectionChopsTrack(op.section) }));
    if (op.kind === 'setChopsWithSinging') return run(res, () => ({ song: setChopsWithSinging(song, op.section, op.withSinging), track: sectionChopsTrack(op.section) }));
    if (op.kind === 'trimUserAudio') return run(res, () => ({ song: trimUserAudio(song, op.track, op), track: op.track }));
    if (op.kind === 'setUserAudioFades') return run(res, () => ({ song: setUserAudioFades(song, op.track, op), track: op.track }));
    if (op.kind === 'moveUserAudio') return run(res, () => ({ song: moveUserAudio(song, op.track, op.startSec), track: op.track }));
    if (op.kind === 'setUserAudioTake') return run(res, () => ({ song: setUserAudioTake(song, op.track, op), track: op.track }));
    if (op.kind === 'deleteUserAudio') return run(res, () => ({ song: deleteUserAudioTrack(song, op.track), track: op.track }));
    if (op.kind === 'bringIn') {
      const source = savedSong(ownerOf(req), op.fromProjectId);
      if (source === undefined) return res.status(404).json({ error: 'not_found', message: `You have no saved song ${op.fromProjectId}.` });
      return run(res, () => ({ song: bringIn(song, source, { vocals: op.vocals, userAudio: op.userAudio }), track: op.vocals ? 'Vocal' : op.userAudio[0]! }));
    }
    if (op.kind === 'setTrackOrder') return run(res, () => ({ song: setTrackOrder(song, op.order), track: op.order[0] ?? '' }));
    if (op.kind === 'setUserAudioNotes') return run(res, () => ({ song: setUserAudioNotes(song, op.track, op.notes), track: op.track }));
    if (op.kind === 'applyVocalFx') return run(res, () => ({ song: applyVocalFx(song, op.result), track: 'Vocal' }));
    if (op.kind === 'setVocalFxOn') return run(res, () => ({ song: setVocalFxOn(song, op.onIds), track: 'Vocal' }));
    if (op.kind === 'rejectVocalFx') return run(res, () => ({ song: rejectVocalFx(song, op.id), track: 'Vocal' }));
    if (op.kind === 'approveVocalFx') return run(res, () => ({ song: approveVocalFx(song, op.id), track: 'Vocal' }));
    if (op.kind === 'unapproveVocalFx') return run(res, () => ({ song: unapproveVocalFx(song, op.id), track: 'Vocal' }));
    if (op.kind === 'setTakesMuted') return run(res, () => ({ song: setTakesMuted(song, op.track, op.segment, op.muted), track: op.track }));
    if (op.kind === 'applySung') return run(res, () => ({ song: applySungVocalsOver(song, op.result, parseSong(op.sungOver), { partial: op.partial === true, keepWritten: op.keepWritten === true }), track: 'Vocal' }));
    return run(res, () => editTrack(song, op));
  });

  router.post('/api/tracks/chord-fit', (req, res) => {
    const body = ChordFitBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const song = songOf(body.data.song, res);
    if (!song) return;
    const section = body.data.section;
    return run(res, () => {
      const seg = song.songStructure.find((s) => s.name === section);
      if (!seg) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
      // Sections carry no key of their own: the song's key is every section's.
      return { bars: sectionChords(leadMelodyOf(song, section), seg.bars.length, song.key) };
    });
  });

  router.post('/api/tracks/drum-kit', (req, res) => {
    const body = OptionsBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message });
    const song = songOf(body.data.song, res);
    if (!song) return;
    return run(res, () => ({ kit: drumKitView(song), kits: drumKitChoices(song) }));
  });

  // Add a section written by the generator: { song, type, index, bars? } -> { song, name }.
  router.post('/api/sections/add', (req, res) => {
    const body = AddSectionBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const song = songOf(body.data.song, res);
    if (!song) return;
    return run(res, () => addSection(song, body.data.type, body.data.index, body.data.bars));
  });

  // Every section's transitions with their sounds (public names only), and the types there are.
  router.post('/api/transitions/state', (req, res) => {
    const body = OptionsBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message });
    const song = songOf(body.data.song, res);
    if (!song) return;
    return run(res, () => transitionState(song));
  });

  // A sung part played on a piano (the engine does not sing yet), for the
  // preview window: { song (a preview song holding only that track), track } -> { song, pianoName }.
  router.post('/api/tracks/vocal-as-piano', (req, res) => {
    const body = VocalPianoBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const song = songOf(body.data.song, res);
    if (!song) return;
    return run(res, () => {
      const out = vocalAsPiano(song, body.data.track);
      return { song: out.song, pianoName: publicNameOf(out.piano) };
    });
  });

  // Learn plays every part on the concert grand: { song (a preview of one section), notes } -> { song, pianoName }.
  router.post('/api/tracks/notes-as-piano', (req, res) => {
    const body = NotesPianoBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const song = songOf(body.data.song, res);
    if (!song) return;
    return run(res, () => {
      const out = notesAsPiano(song, body.data.notes);
      return { song: out.song, pianoName: publicNameOf(out.piano) };
    });
  });

  // Switch a transition on or off in sections: { song, segments, type, placement, on } -> { song }.
  router.post('/api/transitions/set', (req, res) => {
    const body = SetTransitionBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const song = songOf(body.data.song, res);
    if (!song) return;
    const { song: _s, ...request } = body.data;
    return run(res, () => ({ song: setTransition(song, request) }));
  });

  // One snare roll's length, steps a bar, pattern, rise and snares (the Roll panel):
  // { song, section, atBar?, lengthInBars?, stepsPerBar?, pattern?, rise?, soundId?, soundId2? } -> { song }.
  router.post('/api/transitions/roll', (req, res) => {
    const body = SetRollBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const song = songOf(body.data.song, res);
    if (!song) return;
    const { song: _s, ...request } = body.data;
    return run(res, () => ({ song: setRoll(song, request) }));
  });

  return router;
}

function songOf(raw: unknown, res: Response): Song | undefined {
  try {
    return parseSong(raw);
  } catch (err) {
    res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}

/** The other routes' answer for an edit (the edit route wraps it to keep the sections being sung). */
const run = (res: Response, fn: () => unknown) => runEdit(res, fn);

function runEdit(res: Response, fn: () => unknown) {
  try {
    return res.json(fn());
  } catch (err) {
    if (err instanceof TrackEditError) return res.status(err.status).json({ error: err.code, message: err.message });
    return res.status(500).json({ error: 'track_edit_failed', message: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * The song's transitions per section with the sound each plays. A stored
 * soundId names it (for packs the row played in that section is named); a
 * transition saved without one shows what lowering picks for it (the same
 * seeded pick, seed = the song's content hash).
 */
/** The song's drum kit: each drum part (role) with the public name of the sound it plays. */
export function drumKitView(song: Song) {
  if (!song.instrumentDefinitions.some((d) => d.name === 'Drums')) throw new TrackEditError(400, 'no_drums', 'The song has no drum track.');
  if (!song.genre) throw new TrackEditError(400, 'no_genre', 'The song has no genre, so its drum kit is unknown.');
  return drumKit(song.genre, songDrumSounds(song)).map((slot) => ({
    role: slot.role,
    label: DRUM_ROLE_LABELS[slot.role],
    family: slot.family,
    soundId: slot.entry?.id ?? null,
    name: slot.entry ? publicNameOf(slot.entry) : null,
    overridden: slot.overridden,
  }));
}

/** The whole kits to choose (each style's, the song's own first), and which one the song plays now: its own while no
 *  drum is replaced, else the kit whose sounds are exactly the song's (none when single drums were replaced). */
export function drumKitChoices(song: Song) {
  if (!song.genre) throw new TrackEditError(400, 'no_genre', 'The song has no genre, so its drum kits are unknown.');
  const chosen = songDrumSounds(song);
  const same = (a: Readonly<Record<string, string>>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(chosen).sort());
  return drumKits(song.genre).map((k, i) => ({ kit: k.kit, label: k.label, current: Object.keys(chosen).length === 0 ? i === 0 : same(k.sounds) }));
}

/** Every section's transitions with the sounds they play (public names only), and the types there are. */
export function transitionState(song: Song) {
  const catalog = loadValidatedCatalog();
  const hash = contentHash(song);
  const sections: Record<string, { type: string; placement: string; soundId: string | null; soundName: string | null }[]> = {};
  for (const seg of song.songStructure) {
    const entries = Object.entries((song.arrangement[seg.name]?.transitions ?? {}) as Record<string, { type?: string; placement?: string; soundId?: string; soundId2?: string }>);
    sections[seg.name] = entries.map(([tag, e]) => {
      if (typeof e.placement !== 'string') throw new Error(`${seg.name}/${tag}: transition has no placement`);
      if (tag === 'edmSnareDrumRoll') {
        // Its two snares: stored in the song (a chosen one plays on both channels), or for a roll saved before
        // 2026-12-06 the pick the render makes from the song's hash.
        const rows = typeof e.soundId === 'string' ? storedSnareRollSamples(catalog, e.soundId, e.soundId2).rows : resolveSnareRollSamples({ catalog, segmentName: seg.name, seed: hash })?.rows;
        if (!rows) throw new Error(`${seg.name}: the library has no electronic snare for its snare roll`);
        const names = [...new Set(rows.map((r) => publicNameOf(r)))];
        return { type: tag, placement: e.placement, soundId: typeof e.soundId === 'string' ? e.soundId : null, soundName: names.join(' + ') };
      }
      if (!isSwappableTransition(tag)) return { type: tag, placement: e.placement, soundId: null, soundName: null };
      const ctx = { tempo: song.bpm, finalChordRoot: finalChordRootForSegment(seg.bars) };
      if (typeof e.soundId === 'string') {
        const played = resolveTransitionSound(catalog, tag, e.soundId, ctx);
        return { type: tag, placement: e.placement, soundId: e.soundId, soundName: publicNameOf(played) };
      }
      if (!song.genre) throw new Error('the song has no genre');
      const picked = pickTransitionSound(catalog, tag, { genre: song.genre, ...ctx }, hash, seg.name);
      return { type: tag, placement: e.placement, soundId: null, soundName: picked ? publicNameOf(picked.entry) : null };
    });
  }
  return {
    types: TRANSITION_TYPES.map((t) => ({ type: t.type, label: t.label, placements: t.placements, swappable: isSwappableTransition(t.type) })),
    sections,
    // The snares a snare roll can play (the Roll panel's lists), by public name.
    snareSounds: transitionSoundChoices(catalog, 'edmSnareDrumRoll')
      .map((e) => ({ id: e.id, name: publicNameOf(e) }))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
  };
}
