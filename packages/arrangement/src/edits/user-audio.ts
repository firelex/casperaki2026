// Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the song edits.
// A track is one user-audio artifact (song-schema user-audio.ts) whose audio the brain stored as <sha256>.ogg in the
// takes directory; it plays from startSec through its group bus. The track list's order the user dragged is
// song.trackOrder.

import {
  LufsSchema,
  parseSong,
  RAP_TRACK,
  Sha256Schema,
  USER_AUDIO_KIND,
  userAudioNameProblem,
  userAudioTracks,
  type AIArtifact,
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
    attachedTo: { scope: 'track', instrument: name, group: t.group, startSec: t.startSec, bpm: song.bpm },
  };
  return coverUserAudio(parseSong({ ...song, aiArtifacts: [...song.aiArtifacts, artifact], ...(trackOrder ? { trackOrder } : {}) }));
}

/** The song with an uploaded track starting at `startSec` (seconds from the song's start; may be negative). */
export function moveUserAudio(song: Song, track: string, startSec: number): Song {
  if (!Number.isFinite(startSec)) throw new Error(`moveUserAudio: startSec ${startSec} is not a number`);
  const duration = uploadOf(song, track).output.durationSeconds;
  if (duration === undefined) throw new Error(`moveUserAudio: "${track}" has no duration`);
  if (startSec <= -duration) throw new Error(`moveUserAudio: "${track}" would lie wholly before the song (start ${startSec} s, ${duration} s long)`);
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
