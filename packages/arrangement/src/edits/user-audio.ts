// Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the song edits.
// A track is one user-audio artifact (song-schema user-audio.ts) whose audio the brain stored as <sha256>.ogg in the
// takes directory; it plays from startSec through its group bus. The track list's order the user dragged is
// song.trackOrder.

import {
  LufsSchema,
  parseSong,
  RAP_TRACK,
  sectionChopsTrack,
  Sha256Schema,
  USER_AUDIO_KIND,
  userAudioNameProblem,
  userAudioTracks,
  userAudioWindow,
  type AIArtifact,
  type ChopOnClip,
  type ChopOptions,
  type Song,
  type UserAudioGroup,
} from '@casperaki/song-schema';

import { coverUserAudio } from './empty-song.js';

export interface UserAudioUpload {
  readonly track: string;
  readonly group: UserAudioGroup;
  /** Seconds from the song's start (may be negative). */
  readonly startSec: number;
  readonly sha256: string;
  readonly durationSeconds: number;
  readonly lufs: number;
  /** The track it was added at: it is listed right after it in `order`. */
  readonly after?: string;
  /** The track list as shown (needed with `after`). */
  readonly order?: readonly string[];
  /** Vocal chops replacing this section's singing (choppedSections), or under it (chopsWithSinging). */
  readonly chopsOf?: string;
  readonly chopsOptions?: ChopOptions;
  /** With chopsOf: the single chops on the clip (renderChops), for the track to draw and edit one by one. */
  readonly chopList?: readonly ChopOnClip[];
  readonly chopsWithSinging?: boolean;
}

export interface TranscribedNote {
  readonly onsetSec: number;
  readonly offsetSec: number;
  readonly midi: number;
}

/** Every track name the song uses: instrument tracks, tracks of clips (sung takes, AI layers, uploads), and Rap. */
export function takenTrackNames(song: Song): Set<string> {
  const names = new Set(song.instrumentDefinitions.map((d) => d.name));
  for (const a of song.aiArtifacts) if (a.attachedTo.scope !== 'song' && a.attachedTo.instrument) names.add(a.attachedTo.instrument);
  names.add(RAP_TRACK);
  return names;
}

const uploadOf = (song: Song, track: string) => {
  const a = userAudioTracks(song).find((x) => x.attachedTo.instrument === track);
  if (!a) throw new Error(`no uploaded track "${track}" in the song`);
  return a;
};

const replacing = (song: Song, track: string, f: (a: AIArtifact) => AIArtifact | undefined): Song => {
  const target = uploadOf(song, track);
  return parseSong({ ...song, aiArtifacts: song.aiArtifacts.flatMap((a) => (a === target ? (f(a) ? [f(a)!] : []) : [a])) });
};

/** The song with an uploaded track added (fresh at the song's tempo). Throws when the name is taken. */
export function addUserAudioTrack(song: Song, t: UserAudioUpload): Song {
  const name = t.track;
  const problem = userAudioNameProblem(name);
  if (problem) throw new Error(problem);
  if (takenTrackNames(song).has(name)) throw new Error(`a track named "${name}" already exists`);
  const sha256 = Sha256Schema.parse(t.sha256);
  let trackOrder = song.trackOrder;
  if (t.after !== undefined) {
    if (!t.order) throw new Error('addUserAudioTrack: "after" needs the track list as shown ("order")');
    const i = t.order.indexOf(t.after);
    if (i < 0) throw new Error(`addUserAudioTrack: the track "${t.after}" it was added at is not in the track list`);
    trackOrder = [...t.order.slice(0, i + 1), name, ...t.order.slice(i + 1).filter((n) => n !== name)];
  }
  const artifact: AIArtifact = {
    id: `${USER_AUDIO_KIND}:${name}:${sha256.slice(0, 8)}`,
    kind: USER_AUDIO_KIND,
    modelId: 'user',
    modelVersion: 'upload',
    output: { uri: `vocal-take:${sha256}.ogg`, sha256, durationSeconds: t.durationSeconds, lufs: LufsSchema.parse(t.lufs) },
    attachedTo: { scope: 'track', instrument: name, group: t.group, startSec: t.startSec, bpm: song.bpm, ...(t.chopsOf !== undefined ? { chopsOf: t.chopsOf } : {}), ...(t.chopsWithSinging === true ? { chopsWithSinging: true as const } : {}), ...(t.chopsOptions !== undefined ? { chopsOptions: t.chopsOptions } : {}), ...(t.chopList !== undefined ? { chopList: t.chopList.map((c) => ({ ...c })) } : {}) },
  };
  return coverUserAudio(parseSong({ ...song, aiArtifacts: [...song.aiArtifacts, artifact], ...(trackOrder ? { trackOrder } : {}) }));
}

/**
 * The song with a sung section turned into vocal chops (owner 2026-12-13), or with chops under its singing
 * (`withSinging`, Add vocal chops): the chops (made by the brain from the
 * section's own take, POST /api/uploads/section-chops) on a track of their own (sectionChopsTrack), right after the
 * lead, marked as replacing the section's singing (chopsOf), which is then silent. Undone by deleting that track (Sing
 * it again), or Undo. Refused: an unknown section, one already chopped.
 */
export function addSectionChops(song: Song, c: { readonly section: string; readonly sha256: string; readonly durationSeconds: number; readonly lufs: number; readonly startSec: number; readonly withSinging?: boolean; readonly options?: ChopOptions; readonly chopList?: readonly ChopOnClip[] }): Song {
  if (!song.songStructure.some((s) => s.name === c.section)) throw new Error(`addSectionChops: the song has no section ${c.section}`);
  const track = sectionChopsTrack(c.section);
  if (userAudioTracks(song).some((a) => a.attachedTo.chopsOf === c.section || a.attachedTo.instrument === track)) throw new Error(`${c.section} is already turned into vocal chops`);
  return addUserAudioTrack(song, { track, group: 'vocals', startSec: c.startSec, sha256: c.sha256, durationSeconds: c.durationSeconds, lufs: c.lufs, chopsOf: c.section, ...(c.withSinging === true ? { chopsWithSinging: true } : {}), ...(c.options !== undefined ? { chopsOptions: c.options } : {}), ...(c.chopList !== undefined ? { chopList: c.chopList } : {}) });
}

/** The song with a section's vocal chops replacing its singing (`withSinging` false: Chops only) or playing under it
 *  (true: Chops and singing). Refused: a section without vocal chops. */
export function setChopsWithSinging(song: Song, section: string, withSinging: boolean): Song {
  const chops = userAudioTracks(song).find((a) => a.attachedTo.chopsOf === section);
  if (chops === undefined) throw new Error(`${section} has no vocal chops`);
  return replacing(song, chops.attachedTo.instrument, (a) => {
    const { chopsWithSinging: _was, ...at } = a.attachedTo as Extract<AIArtifact['attachedTo'], { scope: 'track' }>;
    return { ...a, attachedTo: withSinging ? { ...at, chopsWithSinging: true as const } : at };
  });
}

/** The song with an uploaded track starting at `startSec` (seconds from the song's start; may be negative). */
export function moveUserAudio(song: Song, track: string, startSec: number): Song {
  if (!Number.isFinite(startSec)) throw new Error(`moveUserAudio: startSec ${startSec} is not a number`);
  const { lengthSec } = userAudioWindow(uploadOf(song, track));
  if (startSec <= -lengthSec) throw new Error(`moveUserAudio: "${track}" would lie wholly before the song (start ${startSec} s, ${lengthSec} s long)`);
  return coverUserAudio(replacing(song, track, (a) => ({ ...a, attachedTo: { ...(a.attachedTo as Extract<AIArtifact['attachedTo'], { scope: 'track' }>), startSec } })));
}

/** The song without an uploaded track (and without it in the track order). */
export function deleteUserAudioTrack(song: Song, track: string): Song {
  const out = replacing(song, track, () => undefined);
  return song.trackOrder ? parseSong({ ...out, trackOrder: song.trackOrder.filter((n) => n !== track) }) : out;
}

/** The song with the track list in this order (track names). */
export function setTrackOrder(song: Song, order: readonly string[]): Song {
  if (new Set(order).size !== order.length) throw new Error('setTrackOrder: a track is listed twice');
  return parseSong({ ...song, trackOrder: [...order] });
}

/** The song with an uploaded vocal's transcribed notes (seconds from its clip's start). Vocals-group tracks only. */
export function setUserAudioNotes(song: Song, track: string, notes: readonly TranscribedNote[]): Song {
  const a = uploadOf(song, track);
  if (a.attachedTo.group !== 'vocals') throw new Error(`"${track}" is not in the Vocals group: only vocals have notes`);
  return replacing(song, track, (x) => ({ ...x, transcription: notes.map((n) => ({ ...n })) }));
}

/** The song with an uploaded track's audio swapped (Clean up...: the cleaned take); its start, group and notes kept. */
export function setUserAudioTake(song: Song, track: string, take: { readonly sha256: string; readonly durationSeconds: number; readonly lufs: number }): Song {
  const sha256 = Sha256Schema.parse(take.sha256);
  return coverUserAudio(
    replacing(song, track, (a) => ({
      ...a,
      id: `${USER_AUDIO_KIND}:${track}:${sha256.slice(0, 8)}`,
      output: { uri: `vocal-take:${sha256}.ogg`, sha256, durationSeconds: take.durationSeconds, lufs: LufsSchema.parse(take.lufs) },
    })),
  );
}

/** The song with an uploaded track trimmed (an edge dragged): it plays its file from `offsetSec` for `lengthSec`,
 *  from `startSec` in the song. Fades that no longer fit are shortened to fit, in proportion. */
export function trimUserAudio(song: Song, track: string, w: { readonly startSec: number; readonly offsetSec: number; readonly lengthSec: number }): Song {
  const a = uploadOf(song, track);
  const duration = a.output.durationSeconds;
  if (duration === undefined) throw new Error(`trimUserAudio: "${track}" has no duration`);
  if (!(w.offsetSec >= 0)) throw new Error(`trimUserAudio: the offset into "${track}" must be 0 s or more (got ${w.offsetSec})`);
  if (!(w.lengthSec > 0)) throw new Error(`trimUserAudio: the length of "${track}" must be more than 0 s (got ${w.lengthSec})`);
  if (w.offsetSec + w.lengthSec > duration + 1e-6) throw new Error(`trimUserAudio: "${track}" would play past the end of its ${duration} s file`);
  if (!Number.isFinite(w.startSec) || w.startSec <= -w.lengthSec) throw new Error(`trimUserAudio: "${track}" would lie wholly before the song`);
  const at = a.attachedTo;
  const fades = (at.fadeInSec ?? 0) + (at.fadeOutSec ?? 0);
  const k = fades > w.lengthSec ? w.lengthSec / fades : 1;
  return coverUserAudio(
    replacing(song, track, (x) => ({
      ...x,
      attachedTo: {
        ...at,
        startSec: w.startSec,
        offsetSec: w.offsetSec,
        lengthSec: w.lengthSec,
        ...(at.fadeInSec !== undefined ? { fadeInSec: at.fadeInSec * k } : {}),
        ...(at.fadeOutSec !== undefined ? { fadeOutSec: at.fadeOutSec * k } : {}),
      },
    })),
  );
}

/** The song with an uploaded track's fades (seconds; 0: none). Both together fit in the clip. */
export function setUserAudioFades(song: Song, track: string, f: { readonly fadeInSec: number; readonly fadeOutSec: number }): Song {
  const a = uploadOf(song, track);
  const { lengthSec } = userAudioWindow(a);
  if (!(f.fadeInSec >= 0) || !(f.fadeOutSec >= 0)) throw new Error(`setUserAudioFades: fades of "${track}" must be 0 s or more`);
  if (f.fadeInSec + f.fadeOutSec > lengthSec + 1e-6) throw new Error(`setUserAudioFades: the fades of "${track}" are longer than the clip (${lengthSec} s)`);
  return replacing(song, track, (x) => ({ ...x, attachedTo: { ...a.attachedTo, fadeInSec: f.fadeInSec, fadeOutSec: f.fadeOutSec } }));
}
