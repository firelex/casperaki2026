/**
 * Brain `tasks` API — matches `apps/brain/src/routes/tasks.ts`: background tasks on the user's songs.
 *
 *   GET  /api/tasks                         unfinished tasks and those finished in the last day
 *   POST /api/tasks { kind, songId, song }  start one (song = the editor's working copy)
 *   POST /api/tasks { kind: 'transcribe', songId, song, segment, recording: { name, type, data }, hasBacking }
 *   POST /api/tasks { kind: 'transcribeTrack', songId, song, track }   an uploaded vocal's notes
 *                                           Transcribe melody: a recording of one section (data: base64, at most
 *                                           10 MB), sung or hummed along from the section's first beat
 *   POST /api/tasks { kind: 'aceLayer', songId, song, instrument, words?, range?: { startBar, endBar }, sectionKinds?: [kind] }
 *                                           Add ACE layer: one instrument part ACE-Step plays over the song (or the
 *                                           selected bars), on an audio-only track "ACE <Instrument>"
 *   POST /api/tasks/:id/apply               a ready result saved into the song: its new id
 *   POST /api/tasks/:id/retry               a failed task started again
 *   POST /api/tasks/:id/cancel              a running task cancelled (it fails with "Cancelled")
 *   GET  /api/tasks/:id/files/:stage/:name  a file a step made (sing)
 * Add a singer is started by POST /api/singers (api/singers.ts); its task is on no song (songId null) and is done,
 * not applied, when the singer is stored.
 */

import type { Song } from '@casperaki/song-schema';
import type { PlaceMoment } from '@casperaki/song-schema/vocal-fx-moments';
import type { AceAdlibVoice, AceInstrument } from '@casperaki/song-schema/ace-layer';
import type { TimeSignature } from '@casperaki/song-schema/time-signature';

import { defaultBrainClient } from './client';

/** What ACE hears to play along to (Add AI track). */

/** A job on a song as POST /api/tasks takes it, without songId and song: what the editor's buttons and the Studio
 *  assistant start (the brain's JobRequest, apps/brain/src/tasks/tasks.ts). */
export type JobRequest =
  | { readonly kind: 'writeLyrics'; readonly types?: readonly string[]; readonly about?: string }
  | { readonly kind: 'sing'; readonly singerId: string; readonly sections?: readonly string[]; readonly lines?: readonly SingLines[] }
  | { readonly kind: 'writeRapLyrics'; readonly style: string; readonly sections: readonly string[] }
  | { readonly kind: 'transcribeTrack'; readonly track: string }
  | { readonly kind: 'vocalFx'; readonly place?: readonly PlaceMoment[] }
  | { readonly kind: 'adlibs' }
  | { readonly kind: 'aiMelody'; readonly types: readonly string[] }
  | { readonly kind: 'cleanTrack'; readonly track: string; readonly separate: boolean; readonly dereverb: boolean; readonly chain: boolean }
  | {
      readonly kind: 'aceLayer';
      readonly instrument: AceInstrument;
      readonly words?: string;
      readonly range?: { readonly startBar: number; readonly endBar: number };
      readonly sectionKinds?: readonly string[];
      readonly sections?: readonly string[];
      readonly lyrics?: string;
      readonly voice?: AceAdlibVoice;
      readonly rapWords?: Readonly<Record<string, string>>;
      readonly hearsTracks?: readonly string[];
    };
/** A lines re-sing's choice in one section (docs/superpowers/specs/2026-12-11-line-takes-design.md): indexes into the
 *  section's current sung lines (song-schema currentLines). */
export interface SingLines {
  readonly section: string;
  readonly indexes: readonly number[];
}

export type TaskKind = 'writeLyrics' | 'writeRapLyrics' | 'sing' | 'adlibs' | 'transcribe' | 'transcribeTrack' | 'cleanTrack' | 'aceLayer' | 'addSinger' | 'speakingVoice' | 'avatarBuild' | 'castingScript' | 'castingPerformance' | 'castingSoundtrack' | 'castingVideo' | 'vocalFx' | 'aiSong' | 'aiMelody';
export type TaskState = 'running' | 'ready' | 'done' | 'failed';

/** One step of a task (sing records every one), as the brain stores it. */
export interface TaskStep {
  readonly id: string;
  readonly label: string;
  readonly state: 'waiting' | 'running' | 'done' | 'failed';
  readonly startedAt?: string;
  readonly finishedAt?: string;
  /** What the step found, or why it failed. */
  readonly text?: string;
  readonly numbers?: Readonly<Record<string, number>>;
  /** Files the step made, each "<stage>/<name>" (see `tasksApi.fileUrl`). */
  readonly files?: readonly string[];
}

export interface BackgroundTask {
  readonly id: string;
  readonly kind: TaskKind;
  /** The project's current song; null for Add a singer (on no song). */
  readonly songId: string | null;
  /** The song's title (Add a singer: the singer's name). */
  readonly title: string;
  readonly state: TaskState;
  /** Why it failed. */
  readonly message?: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly steps?: readonly TaskStep[];
  /** Sing: the singer it sang with; Add a singer: the singer it makes. */
  readonly singerId?: string;
  /** A new song written with the AI, once done: the song it made. */
  readonly madeSongId?: string;
}

/** What a new song written with the AI starts from (the New song dialog's choices). */
export interface AiSongRequest {
  readonly genre: string;
  readonly key: string;
  readonly bpm: number;
  readonly seed: string | number;
  readonly title?: string;
  /** The metre the user picked (one of the genre's); absent: the genre draws it. */
  readonly timeSignature?: TimeSignature;
}

export interface AppliedTask {
  readonly task: BackgroundTask;
  /** The saved version's id. */
  readonly songId: string;
  /** What the task made (writeLyrics: section → lines; sing: the sung melody and takes). */
  readonly result: unknown;
}

export const tasksQueryKey = ['tasks'] as const;

/** Any song job (the buttons' helpers in tasksApi, and the Studio assistant's jobs). */
const startRequest = (songId: string, song: Song, job: JobRequest) => defaultBrainClient.post<{ task: BackgroundTask }>('/api/tasks', { ...job, songId, song });

export const tasksApi = {
  /** A new song written with the AI (POST /api/songs/ai): a task on no song; done, its madeSongId is the song. */
  startAiSong: (request: AiSongRequest) => defaultBrainClient.post<{ task: BackgroundTask }>('/api/songs/ai', request),
  list: (signal?: AbortSignal) => defaultBrainClient.get<{ tasks: BackgroundTask[] }>('/api/tasks', { signal }),
  startRequest,
  /** Write lyrics: of these section kinds only, the others keeping their words (none: every kind); `about`: what the
   *  song is about (the brain keeps it for later rewrites; none: the kept one, or a drawn situation). */
  /** Write melody with the AI for these kinds of section (on the saved song). */
  startAiMelody: (songId: string, song: Song, types: readonly string[]) => startRequest(songId, song, { kind: 'aiMelody', types }),
  start: (kind: 'writeLyrics', songId: string, song: Song, types?: readonly string[], about?: string) => startRequest(songId, song, { kind, ...(types ? { types } : {}), ...(about ? { about } : {}) }),
  /** Sing with a singer (singersApi.list), the chosen sections only (the others keep their takes); `lines`: only these
   *  lines of those sections sung again (a lines re-sing), `sections` then naming exactly their sections. */
  startSing: (songId: string, song: Song, singerId: string, sections: readonly string[], lines?: readonly SingLines[]) =>
    startRequest(songId, song, { kind: 'sing', singerId, sections, ...(lines !== undefined ? { lines } : {}) }),
  /** Write rap lyrics: the language model writes the words of `sections` in `style` (result { rapLyrics }). */
  startWriteRapLyrics: (songId: string, song: Song, style: string, sections: readonly string[]) => startRequest(songId, song, { kind: 'writeRapLyrics', style, sections }),
  /** Add vocal FX: word-painting effects on the lead vocal's fresh sung takes (result: VocalFxResultSchema); `place`:
   *  exactly these moments, arriving approved and added beside the song's effects (owner 2026-11-29). */
  startVocalFx: (songId: string, song: Song, place?: readonly PlaceMoment[]) => startRequest(songId, song, { kind: 'vocalFx', ...(place !== undefined ? { place } : {}) }),
  /** Transcribe melody: `recording.data` is the file as base64. */
  startTranscribe: (songId: string, song: Song, segment: string, recording: { name: string; type: string; data: string }, hasBacking: boolean) =>
    defaultBrainClient.post<{ task: BackgroundTask }>('/api/tasks', { kind: 'transcribe', songId, song, segment, recording, hasBacking }),
  /** An uploaded vocal's notes (the hum service hears them from its take). */
  startTranscribeTrack: (songId: string, song: Song, track: string) => startRequest(songId, song, { kind: 'transcribeTrack', track }),
  /** An uploaded track cleaned up with the ticked steps (voice separation, room de-reverb, the vocal chain). */
  startCleanTrack: (songId: string, song: Song, o: { track: string; separate: boolean; dereverb: boolean; chain: boolean }) => startRequest(songId, song, { kind: 'cleanTrack', ...o }),
  /** Add ACE layer: `range` in bars from the song's start (end exclusive); none = the whole song. */
  /** `hears`: what ACE plays along to, the song as it is or only its drums and chords. */
  startAceLayer: (songId: string, song: Song, instrument: AceInstrument, words: string, range: { startBar: number; endBar: number } | undefined, sectionKinds: string[] | undefined, hearsTracks: readonly string[]) =>
    startRequest(songId, song, {
      kind: 'aceLayer', instrument, hearsTracks,
      ...(words.trim() ? { words: words.trim() } : {}), ...(range ? { range } : {}), ...(sectionKinds ? { sectionKinds } : {}),
    }),
  /** Add ad-libs: ACE sings `lyrics` (under every chorus) in `style` on the chosen voice; clips only in `sections`. */
  /** Sing ad-libs: the song's Ad-libs lane sung by the singer its ad-libs settings name (write them first: setAdlibs). */
  startSingAdlibs: (songId: string, song: Song) => startRequest(songId, song, { kind: 'adlibs' }),
  /** Rap: ACE raps in `style` over `sections`, each with its words (`rapWords`: section → lines as text). */
  startRap: (songId: string, song: Song, style: string, sections: readonly string[], rapWords: Record<string, string>) =>
    startRequest(songId, song, { kind: 'aceLayer', instrument: 'rap', sections, words: style, rapWords }),
  apply: (id: string) => defaultBrainClient.post<AppliedTask>(`/api/tasks/${encodeURIComponent(id)}/apply`, {}),
  cancel: (id: string) => defaultBrainClient.post<{ task: BackgroundTask }>(`/api/tasks/${encodeURIComponent(id)}/cancel`, {}),
  /** Where a step's file ("<stage>/<name>") is served. */
  fileUrl: (id: string, entry: string) => `/api/tasks/${encodeURIComponent(id)}/files/${entry.split('/').map(encodeURIComponent).join('/')}`,
  retry: (id: string) => defaultBrainClient.post<{ task: BackgroundTask }>(`/api/tasks/${encodeURIComponent(id)}/retry`, {}),
};

/** What a task does, in words ("Write lyrics"). */
export const TASK_LABELS: Readonly<Record<TaskKind, string>> = { writeLyrics: 'Write lyrics', writeRapLyrics: 'Write rap lyrics', sing: 'Sing', adlibs: 'Sing ad-libs', transcribe: 'Transcribe melody', transcribeTrack: 'Write out the notes', cleanTrack: 'Clean up', aceLayer: 'Add AI track', addSinger: 'Add a singer', speakingVoice: 'Speaking voice', avatarBuild: 'Build an avatar', castingScript: 'Casting script', castingPerformance: 'Casting performance', castingSoundtrack: 'Casting soundtrack', castingVideo: 'Casting video', vocalFx: 'Add vocal FX', aiSong: 'New song with AI', aiMelody: 'Write melody with AI' };
