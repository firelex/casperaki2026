import type { AdlibsSettings, ChopOnClip, ChopOptions } from '@casperaki/song-schema';
import type { Song, UserAudioGroup } from '@casperaki/song-schema';
import type { DrumPatternChoice } from '../editor/drumPatterns';
import type { RollRequest } from '../editor/sequencer/rollDraft';
import { BrainError, defaultBrainClient, type BrainErrorBody } from './client';

/** Instrument families the generator can write a part for. */
export type InstrumentFamily =
  | 'drums' | 'bass' | 'keys' | 'pad' | 'guitar' | 'synths' | 'pluckedSynths' | 'popStrings' | 'popBrass';

export interface TrackSound {
  readonly id: string;
  /** Public name of the sound. */
  readonly name: string;
}

export interface TrackOptions {
  /** Per track in the song: its family, current sound, and whether the
   *  generator can rewrite it (vocals, transitions and loops it can't). */
  readonly tracks: Record<string, { readonly family: InstrumentFamily | null; readonly soundId: string | null; readonly editable: boolean; /** Its sound's playable range (MIDI), when the recording is silent outside it. */ readonly range?: { readonly low: number; readonly high: number }; /** Melodic tracks: the octaves the engine shifts their sound by (its notes sound that much above the song's). */ readonly octaveShift?: number }>;
  /** The sounds this song's genre offers, per family. Drums list none: the
   *  kit is built per genre, so only its pattern can change. */
  readonly families: readonly { readonly family: InstrumentFamily; readonly label: string; readonly sounds: readonly TrackSound[] }[];
}

export type TrackEdit =
  | { readonly kind: 'changeSound'; readonly track: string; readonly soundId: string }
  | { readonly kind: 'newPattern'; readonly track: string }
  | { readonly kind: 'addTrack'; readonly family: InstrumentFamily; readonly segments: readonly string[]; readonly soundId?: string }
  /** Replace one drum of the kit (null: back to the style's own). */
  | { readonly kind: 'setDrumSound'; readonly role: string; readonly soundId: string | null }
  /** Every drum at once: the kit a style plays (DrumKitChoice.kit), or null = the song's own kit again. */
  | { readonly kind: 'setDrumKit'; readonly kit: string | null }
  /** A new melody (with its chords and the parts under it) for every section of this section's type. */
  | { readonly kind: 'newMelody'; readonly section: string }
  /** The vocal tracks show the melody the generator chose (a new song's vocal tracks start empty). */
  | { readonly kind: 'writeMelody'; readonly types?: readonly string[] }
  /** Written lyrics (section → lines) on the vocal tracks: a finished Write lyrics task merged into unsaved edits. */
  | { readonly kind: 'applyLyrics'; readonly lyrics: Readonly<Record<string, readonly string[]>> }
  | { readonly kind: 'applyLyricsFirst'; readonly lyrics: Readonly<Record<string, readonly string[]>> }
  | { readonly kind: 'newRhythm'; readonly section: string }
  /** A finished ACE layer task's result (the apply response's `result`): its clips on their "ACE <Instrument>" track. */
  | { readonly kind: 'applyAceLayer'; readonly result: unknown }
  /** The rap's words of some sections (section → lines): a finished Write rap lyrics task merged into unsaved edits. */
  | { readonly kind: 'setRapLyrics'; readonly lyrics: Readonly<Record<string, readonly string[]>> }
  /** A finished Add vocal FX task's result (the apply response's `result`): its patches as the song's vocal-fx artifacts. */
  | { readonly kind: 'applyVocalFx'; readonly result: unknown }
  /** Exactly these vocal-fx artifacts ticked on (the rest muted). */
  | { readonly kind: 'setVocalFxOn'; readonly onIds: readonly string[] }
  /** That vocal-fx artifact removed, and recorded so Add vocal FX never suggests it on those words there again. */
  | { readonly kind: 'rejectVocalFx'; readonly id: string }
  /** That vocal-fx artifact approved: it always plays, and every later run of Add vocal FX keeps it. */
  | { readonly kind: 'approveVocalFx'; readonly id: string }
  /** That approved vocal-fx artifact back to pending (it keeps playing; a later run may replace it). */
  | { readonly kind: 'unapproveVocalFx'; readonly id: string }
  /** Every take of a track in a section muted or unmuted (right-click a clip). */
  | { readonly kind: 'setTakesMuted'; readonly track: string; readonly segment: string; readonly muted: boolean }
  /** The lead's words in a section edited note by note: every lead note's syllable in time order. */
  | { readonly kind: 'editLyrics'; readonly section: string; readonly syllables: readonly string[] }
  | { readonly kind: 'setLyrics'; readonly section: string; readonly lines: readonly string[] }
  /** The lead of `sections` played in from a MIDI keyboard (notes: beats from the section start); `section` is the one
   *  shown in the editor, and must be among `sections`. */
  | {
      readonly kind: 'setLeadMelody';
      readonly section: string;
      readonly sections: readonly string[];
      readonly notes: readonly { readonly start: number; readonly duration: number; readonly midi: number }[];
    }
  /** One lead note moved up or down (owner 2026-12-11): only its pitch changes (start: beats from the section start). */
  | { readonly kind: 'setLeadPitch'; readonly section: string; readonly start: number; readonly midi: number }
  /** A generated track put into sections where it is silent (owner 2026-12-13: Add here). */
  | { readonly kind: 'addClip'; readonly track: string; readonly segments: readonly string[] }
  /** Drum pattern… (owner 2026-12-13): the generator's override names; null = the generator's own again. */
  | { readonly kind: 'setDrumPattern'; readonly sections: readonly string[]; readonly pattern: DrumPatternChoice | null }
  /** New fill (owner 2026-12-13): a new fill ending each section; null = none. */
  | { readonly kind: 'newSectionFill'; readonly sections: readonly string[]; readonly size: 'small' | 'medium' | 'big' | null }
  /** Copy melody to other verses (owner 2026-12-12): the section's pitches to the others of its kind; rhythm and words stay. */
  | { readonly kind: 'copyLeadMelody'; readonly section: string }
  | { readonly kind: 'moveLeadNotes'; readonly section: string; readonly starts: readonly number[]; readonly rows: number; readonly shift: number }
  | { readonly kind: 'addLeadNote'; readonly section: string; readonly start: number; readonly duration: number; readonly midi: number }
  | { readonly kind: 'setLeadTiming'; readonly section: string; readonly start: number; readonly to: number; readonly duration: number }
  /** A melodic track's notes (Plan 2 Task 2): one drawn, some taken out, one moved. Beats from the section start; midi as
   *  stored in the song (before the sound's octave shift, TrackOptions octaveShift). */
  | { readonly kind: 'addPartNote'; readonly track: string; readonly section: string; readonly start: number; readonly duration: number; readonly midi: number }
  /** A melodic track's part in `from` copied into the sections `to` (Plan 2 Task 3): the first `bars` bars (default: the
   *  shorter of the two sections) as it plays them; the answer's `summary` says how many bars went where. */
  | { readonly kind: 'copyPart'; readonly track: string; readonly from: string; readonly to: readonly string[]; readonly bars?: number }
  /** The vocals and/or uploaded tracks (by name) of another of the owner's saved songs (its project id), as they are
   *  there (Plan 2 Task 5: Bring in from another song…). */
  | { readonly kind: 'bringIn'; readonly fromProjectId: string; readonly vocals: boolean; readonly userAudio: readonly string[] }
  | { readonly kind: 'deletePartNotes'; readonly track: string; readonly section: string; readonly starts: readonly number[]; readonly midis: readonly number[] }
  | { readonly kind: 'movePartNote'; readonly track: string; readonly section: string; readonly start: number; readonly midi: number; readonly to: { readonly start: number; readonly duration: number; readonly midi: number } }
  /** Lead notes played quieter (null: their level again), here or in every section of its kind (owner 2026-12-13). */
  | { readonly kind: 'setNoteLevel'; readonly section: string; readonly starts: readonly number[]; readonly gainDb: number | null; readonly everywhere: boolean }
  /** Refit lyrics (owner 2026-12-11): the section's lyrics put onto the played notes of `sections` in order; the answer's
   *  `dropped` counts the syllables left over, `spare` the notes that got none. `section` is the one shown, and must be among `sections`. */
  | { readonly kind: 'refitLyrics'; readonly section: string; readonly sections: readonly string[] }
  /** Those sections' chords, one list a bar (one chord, two half-bar chords, or a chord a beat); every track there
   *  but the lead made again over them. */
  | { readonly kind: 'setSectionChords'; readonly sections: readonly string[]; readonly bars: readonly (readonly string[])[] }
  /** Uploaded and recorded tracks: added after its audio went up (uploadTrackAudio), moved, deleted; a vocal's notes. */
  | {
      readonly kind: 'addUserAudio';
      readonly track: string;
      readonly group: UserAudioGroup;
      readonly startSec: number;
      readonly sha256: string;
      readonly durationSeconds: number;
      readonly lufs: number;
      readonly after?: string;
      readonly order?: readonly string[];
    }
  | { readonly kind: 'moveUserAudio'; readonly track: string; readonly startSec: number }
  /** Trimmed (an edge dragged): the file from offsetSec for lengthSec, from startSec in the song. */
  | { readonly kind: 'trimUserAudio'; readonly track: string; readonly startSec: number; readonly offsetSec: number; readonly lengthSec: number }
  | { readonly kind: 'setUserAudioFades'; readonly track: string; readonly fadeInSec: number; readonly fadeOutSec: number }
  | { readonly kind: 'deleteUserAudio'; readonly track: string }
  /** A sung section turned into vocal chops (after makeSectionChops stored them); undone by deleteUserAudio of its
   *  chops track. */
  | { readonly kind: 'addSectionChops'; readonly section: string; readonly sha256: string; readonly durationSeconds: number; readonly lufs: number; readonly startSec: number; readonly withSinging?: boolean; readonly options?: ChopOptions; readonly chopList?: readonly ChopOnClip[] }
  /** A section's vocal chops replacing its singing (false: Chops only) or under it (true: Chops and singing). */
  | { readonly kind: 'setChopsWithSinging'; readonly section: string; readonly withSinging: boolean }
  /** A cleaned-up track's new audio (a finished Clean up task). */
  | { readonly kind: 'setUserAudioTake'; readonly track: string; readonly sha256: string; readonly durationSeconds: number; readonly lufs: number }
  | { readonly kind: 'setUserAudioNotes'; readonly track: string; readonly notes: readonly { onsetSec: number; offsetSec: number; midi: number }[] }
  /** Ad-libs written on the Ad-libs lane (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md), or taken away. */
  | { readonly kind: 'setAdlibs'; readonly settings: AdlibsSettings }
  | { readonly kind: 'removeAdlibs'; readonly sections?: readonly string[] }
  /** A finished Sing ad-libs result put into the working song. */
  | { readonly kind: 'applyAdlibTakes'; readonly result: unknown }
  /** The track list in the order the user dragged it. */
  | { readonly kind: 'setTrackOrder'; readonly order: readonly string[] }
  /** A finished Sing task's result (the apply response's `result`) put into the working copy. */
  | {
      readonly kind: 'applySung';
      readonly result: unknown;
      /** The saved version: its take fingerprints are kept. */
      readonly sungOver: Song;
      /** The result covers only its melody's sections (Transcribe melody): other sections keep their takes. */
      readonly partial?: boolean;
      /** Sing: the lead keeps the melody as written, what was sung is recorded apart (sungAs). */
      readonly keepWritten?: boolean;
    };

export type TransitionPlacement = 'beginningOfSegment' | 'midSegment' | 'endOfSegment';

export interface TransitionState {
  readonly types: readonly { readonly type: string; readonly label: string; readonly placements: readonly TransitionPlacement[]; readonly swappable: boolean }[];
  readonly sections: Readonly<
    Record<string, readonly { readonly type: string; readonly placement: TransitionPlacement; readonly soundId: string | null; readonly soundName: string | null }[]>
  >;
  /** The snares a snare roll can play (the Roll panel's lists). */
  readonly snareSounds: readonly { readonly id: string; readonly name: string }[];
}

/** A whole drum kit to choose: a style's kit (kit = the style), current = the one the song plays. */
export interface DrumKitChoice {
  readonly kit: string;
  readonly label: string;
  readonly current: boolean;
}

/** One drum of the song's kit: its part (engine role), label, library family and sound. */
export interface DrumKitRow {
  readonly role: string;
  readonly label: string;
  readonly family: string;
  readonly soundId: string | null;
  readonly name: string | null;
  /** Replaced by the user (not the style's own). */
  readonly overridden: boolean;
}

/** What the brain stored for an uploaded or recorded track's audio (POST /api/uploads/track). */
export interface UploadedTrackAudio {
  readonly sha256: string;
  readonly durationSeconds: number;
  readonly lufs: number;
}

/** Sends a track's audio (the request body) to be levelled and stored; the track is then added with addUserAudio. */
export async function uploadTrackAudio(audio: Blob, group: UserAudioGroup, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<UploadedTrackAudio> {
  const res = await fetchImpl(`/api/uploads/track?${new URLSearchParams({ group })}`, {
    method: 'POST',
    headers: { 'content-type': audio.type || 'application/octet-stream', accept: 'application/json' },
    body: audio,
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    throw new BrainError(res.status, undefined, `Uploading the track failed (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const err = body as BrainErrorBody | undefined;
    throw new BrainError(res.status, err, err?.message ?? err?.error ?? `Uploading the track failed (${res.status})`);
  }
  return body as UploadedTrackAudio;
}

/** A sung section's vocal chops, made and stored by the brain from its own take (POST /api/uploads/section-chops). */
export interface SectionChops {
  readonly sha256: string;
  readonly durationSeconds: number;
  readonly lufs: number;
  readonly startSec: number;
  /** Each chop on the clip, for the track to draw and edit one by one. */
  readonly chops: readonly ChopOnClip[];
}

/** How a section's vocal chops are made (song-schema's ChopOptions). */
export type { ChopOptions };

/** A sung section's held syllables (the ones chops can sing), in sung order, and the two ready-made picks. */
export interface SectionSyllables {
  readonly syllables: readonly { readonly word: string; readonly line: number; readonly beats: number }[];
  readonly presets: { readonly line: readonly number[]; readonly pair: readonly number[] };
}

export function sectionSyllables(song: Song, section: string): Promise<SectionSyllables> {
  return defaultBrainClient.post<SectionSyllables>('/api/uploads/section-chops/syllables', { song, section });
}

/** Has the brain make a sung section's vocal chops; then add them with addSectionChops. */
export function makeSectionChops(song: Song, section: string, options: ChopOptions): Promise<SectionChops> {
  return defaultBrainClient.post<SectionChops>('/api/uploads/section-chops', { song, section, options });
}

/** A few short ad-lib lines the language model suggests from what the lead sings in `sections`. */
export function suggestAdlibLines(song: Song, sections: readonly string[]): Promise<{ lines: string[] }> {
  return defaultBrainClient.post<{ lines: string[] }>('/api/adlibs/suggest', { song, sections });
}

export const tracksApi = {
  options: (song: Song, signal?: AbortSignal) =>
    defaultBrainClient.post<TrackOptions>('/api/tracks/options', { song }, { signal }),
  /** The brain rewrites one track with the generator and returns the whole song. */
  /** `songId`: the saved project the song belongs to; the brain refuses Write melody / New melody while it is being sung. */
  edit: (song: Song, op: TrackEdit, signal?: AbortSignal, songId?: string) =>
    defaultBrainClient.post<{ song: Song; track: string; summary?: string; dropped?: number; spare?: number; empty?: string[] }>('/api/tracks/edit', { song, op, ...(songId !== undefined ? { songId } : {}) }, { signal }),
  /** Switch a transition on or off in sections (the brain writes snare-roll grids). */
  setTransition: (
    song: Song,
    op: { segments: readonly string[]; type: string; placement: TransitionPlacement; on: boolean; soundId?: string },
    signal?: AbortSignal,
  ) => defaultBrainClient.post<{ song: Song }>('/api/transitions/set', { song, ...op }, { signal }),
  /** One snare roll's length, steps a bar, pattern, rise and snares (the Roll panel). */
  setRoll: (song: Song, request: RollRequest, signal?: AbortSignal) => defaultBrainClient.post<{ song: Song }>('/api/transitions/roll', { song, ...request }, { signal }),
  /** Every section's transitions with the sound each plays, and the transition types. */
  transitionState: (song: Song, signal?: AbortSignal) => defaultBrainClient.post<TransitionState>('/api/transitions/state', { song }, { signal }),
  /** A preview song's sung track played on a piano (the engine does not sing yet). */
  vocalAsPiano: (song: Song, track: string, signal?: AbortSignal) =>
    defaultBrainClient.post<{ song: Song; pianoName: string }>('/api/tracks/vocal-as-piano', { song, track }, { signal }),
  /** Learn: these notes (a part as the engine plays it) on the concert grand, as a preview song of the section. */
  notesAsPiano: (song: Song, notes: readonly { pitch: number; start: number; length: number }[], signal?: AbortSignal) =>
    defaultBrainClient.post<{ song: Song; pianoName: string }>('/api/tracks/notes-as-piano', { song, notes }, { signal }),
  /** Chords that fit the lead melody of a section: one list a bar, its two half-bar chords (one when they agree). */
  chordFit: (song: Song, section: string, signal?: AbortSignal) =>
    defaultBrainClient.post<{ bars: string[][] }>('/api/tracks/chord-fit', { song, section }, { signal }),
  /** The drums of the song's kit and the sound each plays. */
  drumKit: (song: Song, signal?: AbortSignal) => defaultBrainClient.post<{ kit: DrumKitRow[]; kits: DrumKitChoice[] }>('/api/tracks/drum-kit', { song }, { signal }),
  /** A new section written by the generator, inserted at `index` (0 = first). */
  addSection: (song: Song, type: string, index: number, bars?: number, signal?: AbortSignal) =>
    defaultBrainClient.post<{ song: Song; name: string }>('/api/sections/add', { song, type, index, ...(bars ? { bars } : {}) }, { signal }),
};
