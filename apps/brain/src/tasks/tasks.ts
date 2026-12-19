// Background tasks on a song (docs/superpowers/specs/2026-11-25-vocal-tasks-design.md). A task starts from the song as
// the user's editor has it (its melody may not be saved yet), runs in the background, and keeps its result until a
// page of its owner applies it: pages apply results only while nothing is playing, so a song never changes under
// playback. Applying puts the result into the project's song as it is then (saves may have moved it) and saves that as a
// new version. Tasks are kept in the database: a brain restart resumes the running ones.
//
// One task of a kind runs at a time (the language model drops connections under parallel load; singing will share one
// graphics card); the others wait their turn. The brain only sends requests and waits, so renders and playback are not
// slowed down.
//
// Kinds: writeLyrics (src/lyrics/lyricist.ts), sing (src/sing/singTask.ts: steps recorded on the task, cancellable,
// applied only while the sung sections are as they were sung), transcribe (src/sing/transcribeTask.ts: a recording of
// one section back into its Vocal lane; the same steps, cancel and apply check, for that section only), aceLayer
// (src/ace/aceLayerTask.ts), addSinger (src/singers/addSingerTask.ts: a new singer from an uploaded recording; on no
// song, so it has nothing to apply: it is done when the singer is stored), vocalFx (src/vocalFx/vocalFxTask.ts: Add vocal
// FX, effect patches on the sung lead; applied only while the takes they were made from are the song's).

import { withDropChops } from '../sing/dropChops.js';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

import { z } from 'zod';

import { AiMelodyResultSchema, applyAiMelody, type LyricsByType, AceLayerResultSchema, addedVocalFx, applyAdlibTakes, type AdlibRange, suggestedVocalFx, VocalFxResultSchema, applyAceLayer, applyLyricsFirst, applyRapLyrics, applySungVocals, applyWrittenLyrics, childrenTuneBounds, generatorContext, generatorParams, hasPhrasing, isChildren, lyricsFirstParts, marksOf, segmentType, subPhrasesOf, TUNE_LINE_SLACK, TuneFitError, withMarks, sungSections, vocalMelodyShown, WrittenLyricsSchema } from '@casperaki/arrangement';
import { adlibsOf, beatsPerBar, canonicalStringifySong, currentParts, parseSong, partStates, producedVocals, rapLineCount, timeSignatureOf, userAudioTracks, type Song } from '@casperaki/song-schema';

import { RAP_DENSITY, writeRapWords } from '../ace/rapWords.js';
import { AceLayerOptionsSchema, coveredSections, keyScale, runAceLayer, sectionLabel, songWordsOf, type AceLayerOptions } from '../ace/aceLayerTask.js';
import type { EventHub } from '../events.js';
import type { ChatModel } from '../llm/chatModel.js';
import { drawInspiration } from '../lyrics/inspiration.js';
import { AiMelodyOptionsSchema, runAiMelody } from '../aiSong/aiMelodyTask.js';
import { AiSongOptionsSchema, runAiSong, type AiSongDeps } from '../aiSong/aiSongTask.js';
import { lyricsStyleOf } from '../lyrics/lyricsStyle.js';
import { LyricsFirstResultSchema, recentOpenings, TYPE_LABELS, writeLyricsFirst, type LyricsDraft, type LyricsFirstRequest } from '../lyrics/lyricsFirst.js';
import { defaultTitle } from '../routes/songs.js';
import { checkSectionsGenerated, LinesRefusal, planLines, planSinging, playedNotesWithoutWords, SingError } from '../sing/plan.js';
import { checkUnchanged, isPlainFileName, runSing, SingResultSchema, SONG_CHANGED, SongChangedError, TASK_FILE_STAGES } from '../sing/singTask.js';
import { adlibSections, runAdlibs } from '../sing/adlibsTask.js';
import { adlibRangeOf } from '../sing/adlibLines.js';
import { cleanedInto, CleanTrackOptionsSchema, CleanTrackResultSchema, runCleanTrack, type CleanTrackOptions } from '../sing/cleanTrackTask.js';
import { runTranscribeTrack, transcribedInto, TranscribeTrackOptionsSchema, TranscribeTrackResultSchema, type TranscribeTrackOptions } from '../sing/transcribeTrackTask.js';
import { keepRecording, runTranscribe, TRANSCRIBE_CHANGED, transcribeNeeds, TranscribeOptionsSchema, type TranscribeOptions } from '../sing/transcribeTask.js';
import type { VocalsClient } from '../sing/vocalsClient.js';
import { AddSingerOptionsSchema, MAX_RECORDING_SECONDS, recordingSeconds, runAddSinger, type AddSingerOptions } from '../singers/addSingerTask.js';
import { buildAvatar, type AvatarBuildDeps } from '../avatars/avatarBuildTask.js';
import type { UserAvatars } from '../avatars/userAvatars.js';
import { songSinger } from '../avatars/videoAvatars.js';
import { castNames, judgeFocus, JUDGES, outcomeOf, tasteVotes, verdictVotes, type JudgeId } from '../casting/cast.js';
import { castingFacts, isChorus } from '../casting/facts.js';
import { storedCastingScript } from '../casting/writer.js';
import { writeStageScript } from '../casting/stageWriter.js';
import { avatarPronouns } from '../avatars/pronouns.js';
import { listeningNotes, ratingOutOf10, type MusicListener } from '../casting/listening.js';
import { drawLines, isStageScriptResult, JUDGE_LINE_EXAMPLES, judgeLineBank, RECENT_CASTINGS, recentJudgeLines, stageScriptLines } from '../casting/judgeLines.js';
import { layOut, layOutPendingStage, layOutStage, layOutStageJudges, stagePerformanceOf, storedCastingTimeline, type CastingTimeline, type PendingStageTimeline, type StageTimeline } from '../casting/timeline.js';
import { JUDGE_VOICES_DIR, lineVoices, speakLines } from '../casting/voices.js';
import { APPLAUSE_LUFS, audibleSeconds, BED_LUFS, encodeMp3, gainTo, holdLoopFromSeconds, joinPieces, OUTRO_LUFS, TALK_BED_LUFS, lateJudgesFromSeconds, mixHoldPiece, mixJudgesPiece, mixLateJudgesPiece, mixPerformancePiece, mixSoundtrack, mixStageSoundtrack, pickFor, speakerGains, type StageSoundtrackFiles } from '../casting/mix.js';
import { wavLevels, wavSeconds } from '../routes/renders.js';
import { castingVideoInput, isLeadTake, isRapTake, judgeVrmPath, missingJudgeVrms, performedRap, rapParts, rappedSections, takeLevels } from '../casting/video.js';
import { cutLevels, cutOf, cutSongAudio, performanceCut, toSong } from '../casting/performanceCut.js';
import { PERFORMANCE_FADE } from '../casting/timeline.js';
import { CastingTimelineSchema, JUDGE_IDS, LAYOUTS, type CastingRenderRequest, type CastingVideoInput, type VideoPlan } from '@casperaki/video';
import { BROWSER_FILES_VERSION } from '../casting/browserFiles.js';
import { liveCastingKey, PERFORMANCE_PIECE, SOUNDTRACK, stageLiveCasting, type LiveCastingManifest } from '../casting/live.js';

/** Which engine stages live castings: where the brain's @casperaki/video link points (pnpm's folder for a git
 *  dependency holds its commit). */
const ENGINE_ID = realpathSync(fileURLToPath(new URL('../../node_modules/@casperaki/video', import.meta.url)));
/** The shared live files' folder name: one per engine and way of shrinking files for the browser (a shared file is
 *  never changed once there). src/retention.ts deletes the other engines' folders at start-up. */
export const ENGINE_KEY = createHash('sha256').update(ENGINE_ID).update(`\0browser-files-v${BROWSER_FILES_VERSION}`).digest('hex').slice(0, 16);
import { sectionDisplayName, songTiming } from '../video/videoInput.js';
import { checkDesign, RealisticDesignSchema, type RealisticDesign } from '../avatars/realisticDesign.js';
import { makeSpeakingVoice, SpeakingVoiceOptionsSchema, type SpeakingSinger, type SpeakingVoiceDeps } from '../singers/speakingVoiceTask.js';
import { newSingerId, type ReferenceChoice, type UserSingers } from '../singers/userSingers.js';
import type { SongsStore, TaskKind, TaskRow, TaskStep } from '../store.js';
import { musicVideoFacts } from '../musicVideo/facts.js';
import { musicVideoInput, shotsInSpan } from '../musicVideo/input.js';
import { checkShotList, ROLES, type AvatarRenderRequest, type RoleId, type ShotList } from '@casperaki/video';
import { writeShotList } from '../musicVideo/writer.js';
import { effectsAfterResing, NO_TAKES, placeInputProblem, playingLeadTakes, runVocalFx, VOCAL_FX_CHANGED, vocalFxInto, VocalFxOptionsSchema, type VocalFxOptions } from '../vocalFx/vocalFxTask.js';
import type { SingerVoiceFiles } from '../routes/singers.js';

export interface MusicVideoDeps {
  readonly chat: ChatModel;
  /** Where tasks keep their files (BRAIN_TASK_FILES_DIR): a shot list as <task id>/shot-list.json. */
  readonly filesDir: string;
  /** Rendering a span of a music video; without it, rendering answers 503. */
  readonly render?: MusicVideoRenderDeps;
}
export interface MusicVideoRenderDeps {
  readonly avatars: UserAvatars;
  /** The Character Studio packs (BRAIN_AVATAR_PACKS_DIR) and the dance clips (BRAIN_DANCE_CLIPS_DIR). */
  readonly packsDir: string;
  readonly danceClipsDir: string;
  /** The memory scenes' acting clips (BRAIN_ACTING_CLIPS_DIR): one folder of Mixamo FBX files per acting kind. */
  readonly actingClipsDir: string;
  /** The sung takes (BRAIN_VOCAL_TAKES_DIR): the singer's mouth follows them. */
  readonly vocalTakesDir: string;
  readonly ffmpegBin: string;
  /** One sub-directory per song (BRAIN_VIDEOS_DIR): the span as <songId>/shots-landscape-<quality>.mp4. */
  readonly videosDir: string;
  /** The owner's song exported with its mix, and its length. */
  readonly exportSong: (ownerId: string, songId: string) => Promise<{ path: string; seconds: number }>;
  /** The exported master's level per bin (measured from its wav). */
  readonly masterLevels: (songId: string, binSeconds: number) => number[];
  /** The engine's renderAvatarVideo (injected so tests need no Chrome). */
  readonly renderVideo: (request: AvatarRenderRequest) => Promise<void>;
  readonly renderConcurrency?: number | undefined;
}
export const MUSIC_VIDEO_RENDER_NOT_SET_UP = 'Music video rendering is not set up: the brain needs BRAIN_TASK_FILES_DIR, BRAIN_AVATAR_PACKS_DIR, BRAIN_DANCE_CLIPS_DIR, BRAIN_ACTING_CLIPS_DIR, BRAIN_VOCAL_TAKES_DIR, BRAIN_VIDEOS_DIR and rendering.';
const MusicVideoRenderOptionsSchema = z
  .object({
    shotListTaskId: z.string().min(1),
    span: z.object({ fromBar: z.number().int().nonnegative(), toBar: z.number().int().positive() }).strict(),
    dancerIds: z.array(z.string().min(1)).max(4),
    // The avatar who raps the rapped parts (when the filmed bars have the rapper), else none.
    rapperId: z.string().min(1).nullable().optional(),
    // The avatar who plays the love interest in the memory scenes (when the filmed bars have him), else none.
    loveInterestId: z.string().min(1).nullable().optional(),
    quality: z.enum(['full', 'preview']),
    singerAvatarId: z.string().min(1),
  })
  .strict();
type MusicVideoShotListResult = { treatment: unknown; shotList: ShotList; dancers: number; rapper?: boolean };
export const MUSIC_VIDEO_NOT_SET_UP = 'Music videos are not set up: the brain needs ASSISTANT_LLM_URL and BRAIN_TASK_FILES_DIR.';
/** The sections a music video films in this part: the choruses (docs/superpowers/specs/2026-11-29-music-video-shot-list-design.md). */
/** The sections the music video films: all of them (the whole song, 2026-11-29 design). */
export const filmsSection = (_s: { name: string; rapped?: boolean }): boolean => true;
/** The sections that are all dancing and singing, with no phone (owner 2026-11-29: "in the chorus we focus on the dancing"). */
export const performanceSection = (s: { name: string; rapped?: boolean }): boolean => /^chorus/iu.test(s.name) || s.rapped === true;
const MusicVideoShotListOptionsSchema = z.object({ dancers: z.number().int().min(0).max(4), title: z.string().min(1) }).strict();

/** The user-facing refusal while a song is being sung. */
export const ALREADY_SINGING = 'Already singing';
/** The step of a re-sing waiting for the sing (or vocal effects run) before it to go into the song. */
const WAIT_STEP = 'wait';
export const RESING_WAITS = 'Starts once the sing before it (and its vocal effects) is in the song';
export const NOTHING_LEFT_TO_RESING = 'Nothing left to re-sing: the sing before it sang these lines';
/** A re-sing waiting for the one before it (startJob): running, with only its wait step. */
const isWaiting = (t: TaskRow): boolean => t.kind === 'sing' && t.state === 'running' && t.steps.length === 1 && t.steps[0]!.id === WAIT_STEP;

/**
 * The lines a waiting re-sing sings once it starts on `now` (the song then), asked for on `asked` (the song when it was
 * asked for): the lines asked for (matched by their beats) unless they were out of date then and are not any more
 * (the sing before it sang them), and every line out of date now. Indexes into the sections' current parts (currentParts).
 */
export function linesNow(asked: Song, now: Song, choice: NonNullable<SingOptions['lines']>): { section: string; indexes: number[] }[] {
  const out: { section: string; indexes: number[] }[] = [];
  const same = (a: { startBeat: number; endBeat: number }, b: { startBeat: number; endBeat: number }) => Math.abs(a.startBeat - b.startBeat) < 1e-6 && Math.abs(a.endBeat - b.endBeat) < 1e-6;
  // the parts (currentParts) out of date: those no recording can be kept for (partStates)
  const staleOf = (song: Song, section: string) => {
    const take = song.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === section && a.attachedTo.instrument === 'Vocal');
    return take === undefined || take.lines === undefined ? [] : partStates(song, take).filter((p) => p.from === undefined);
  };
  for (const c of choice) {
    const before = currentParts(asked, c.section);
    const staleBefore = staleOf(asked, c.section);
    const lines = currentParts(now, c.section);
    const staleNow = staleOf(now, c.section);
    const indexes = lines.flatMap((l, i) => {
      if (staleNow.some((x) => same(x, l))) return [i];
      const k = before.findIndex((b) => same(b, l));
      return k >= 0 && c.indexes.includes(k) && !staleBefore.some((x) => same(x, l)) ? [i] : [];
    });
    if (indexes.length > 0) out.push({ section: c.section, indexes });
  }
  return out;
}
/** The refusal of Sing while a finished sing of the song waits to go in (it goes in when playback stops). */
export const SING_WAITING = 'A finished sing of this song is still waiting to go in: stop playback to let it in, then sing again';
/** The user-facing refusal while a recording is being transcribed for the song (Sing and Transcribe exclude each other). */
export const ALREADY_TRANSCRIBING = 'Already transcribing';
/** The user-facing refusal of Sing while the song's lyrics are being written (running or waiting their turn): new
 *  words would drop the sung melody of their sections. */
export const ALREADY_WRITING_LYRICS = 'Already writing lyrics';
/** Why a Sing (or Transcribe) that failed because the song changed is not started again: it would redo the old song. */
export const RETRY_SONG_CHANGED = 'The song changed since this sing started, so it cannot be started again: Sing again instead.';
export const RETRY_TRANSCRIBE_CHANGED = 'The song changed since this transcription started, so it cannot be started again: Transcribe melody again instead.';
export const RETRY_VOCAL_FX_CHANGED = 'The vocal was sung again since these effects were started, so they cannot be started again: run Add vocal FX again instead.';
/** Add vocal FX needs the vocals service and the folders Sing needs. */
/** Vocal effects belong to the produced-vocal genres only (owner 2026-12-05). */
export const VOCAL_FX_NOT_SET_UP = 'Add vocal FX is not set up: the brain needs VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.';

/** Why a task cannot start or be applied: an HTTP status, a code and a message for the user. */
export class TaskError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** A job the editor's buttons and the Studio assistant start on a song: the POST /api/tasks body without songId and
 *  song (Transcribe from a recording, which carries the user's audio, is started on its own). */
export type JobRequest =
  | { readonly kind: 'writeLyrics'; readonly types?: readonly string[]; readonly about?: string }
  | { readonly kind: 'sing'; readonly singerId: string; readonly sections?: readonly string[]; readonly lines?: SingOptions['lines'] }
  | { readonly kind: 'writeRapLyrics'; readonly style: string; readonly sections: readonly string[] }
  | { readonly kind: 'transcribeTrack'; readonly track: string }
  | { readonly kind: 'vocalFx'; readonly place?: VocalFxOptions['place']; readonly afterResing?: VocalFxOptions['afterResing']; readonly within?: VocalFxOptions['within'] }
  | { readonly kind: 'adlibs' }
  | ({ readonly kind: 'cleanTrack' } & CleanTrackOptions)
  | ({ readonly kind: 'aceLayer' } & Omit<AceLayerOptions, 'seed'>)
  | { readonly kind: 'aiMelody'; readonly types: readonly string[] };

export interface BackgroundTasksDeps {
  readonly store: SongsStore;
  readonly events: EventHub;
  /** Settles when a new song's naming is over (titles/songTitler.ts); words are written to its real title. */
  readonly naming?: (ownerId: string, songId: string) => Promise<void>;
  /** The language model that writes lyrics; without it, writeLyrics tasks cannot start. */
  readonly lyricModel?: ChatModel;
  readonly hash: (canonical: string) => string;
  readonly clock: () => string;
  /** A saved song was replaced by a new version. */
  readonly onSongReplaced?: (oldSongId: string) => void;
  /** Sing: the vocals service, the task files folder, the takes folder, ffmpeg and the poll interval; without it,
   *  sing tasks cannot start. */
  readonly sing?: SingDeps;
  /** Transcribe melody: the task files folder, the vocals service and the hum service (each needed for some
   *  recordings), ffmpeg and the poll interval. */
  readonly transcribe?: TranscribeDeps;
  /** ACE layer: the ace service, the task files folder, the takes folder, ffmpeg, the poll interval and a way to
   *  render the owner's song; without it, ACE layer tasks cannot start. */
  readonly ace?: AceDeps;
  /** Add a singer: the vocals service, the task files folder, the users' singers (BRAIN_SINGERS_DATA_DIR), ffmpeg and
   *  the poll interval; without it, Add a singer answers 503. */
  readonly addSinger?: AddSingerDeps;
  /** Singers' speaking voices: the speech service, the voices' folder, the language model, and how to find a singer
   *  of the owner's (an Error for an unknown one); without it, making speaking voices answers 503. */
  readonly speakingVoice?: SpeakingVoiceDeps & { readonly findSinger: (ownerId: string, singerId: string) => SpeakingSinger };
  /** Realistic avatars' builds: the avatar builder, the curated library and the builds' files folder; without it,
   *  building answers 503. */
  readonly avatarBuild?: AvatarBuildDeps;
  /** Casting scripts: the language model, the users' avatars and how to find a singer of the owner's (its name and
   *  what was written about the voice); without it, casting scripts answer 503. */
  readonly casting?: CastingDeps;
  /** Casting soundtracks: the speech service, the music and the song export; without it, they answer 503. */
  readonly castingSoundtrack?: CastingSoundtrackDeps;
  /** Casting videos: the video engine's renderer and the folders it reads; without it, they answer 503. */
  readonly castingVideo?: CastingVideoDeps;
  /** Music videos told shot by shot (src/musicVideo): the language model that writes the shot lists and the task
   *  files folder; without it, they answer 503. */
  readonly musicVideo?: MusicVideoDeps;
  /** New songs written with the AI (src/aiSong): ACE Music Flash, the title model and how to save a song; without it
   *  (or without lyricModel), they answer 503. */
  readonly aiSong?: Omit<AiSongDeps, 'writeLyrics' | 'recentOpenings'>;
}

export interface CastingDeps {
  readonly chat: ChatModel;
  readonly avatars: UserAvatars;
  readonly findSinger: (ownerId: string, singerId: string) => { name: string; description: string | null };
  /** The music-listening model (Music Flamingo) the judges' facts include, its answers' folder (kept per song
   *  version), and the song's export (the audio it listens to). */
  readonly listening: { readonly listener: MusicListener; readonly cacheDir: string; readonly exportSong: (ownerId: string, songId: string) => Promise<{ path: string; seconds: number }> };
}

export interface CastingSoundtrackDeps {
  /** The speech service. */
  readonly client: VocalsClient;
  /** Where soundtrack tasks keep their files (BRAIN_TASK_FILES_DIR). */
  readonly filesDir: string;
  readonly pollMs: number;
  readonly ffmpegBin: string;
  /** BRAIN_CASTING_MUSIC_DIR: "Poised and Ready.mp3" and "The Grand Entrance.mp3". */
  readonly musicDir: string;
  readonly avatars: UserAvatars;
  /** The singer's speaking voice (description and seed), or undefined when it has none yet. */
  readonly singerVoice: (ownerId: string, singerId: string) => { description: string; seed: number; line?: string } | undefined;
  /** The owner's song exported with its mix, and its length. */
  readonly exportSong: (ownerId: string, songId: string) => Promise<{ path: string; seconds: number }>;
}
export interface CastingVideoDeps {
  /** Where tasks keep their files (BRAIN_TASK_FILES_DIR): the soundtracks' (<id>/soundtrack/casting.wav) and the
   *  videos' (<id>/video/casting.mp4). */
  readonly filesDir: string;
  readonly avatars: UserAvatars;
  /** The Character Studio packs an anime singer is dressed from (BRAIN_AVATAR_PACKS_DIR). */
  readonly packsDir: string;
  /** The casting clips: one folder of Mixamo FBX files per kind (BRAIN_CASTING_CLIPS_DIR). */
  readonly clipsDir: string;
  /** The sets' Poly Haven furniture and HDRI (BRAIN_CASTING_ASSETS_DIR). */
  readonly assetsDir: string;
  /** The judges' people: <id>.vrm for ice, nicky, love and bob (BRAIN_JUDGES_VRM_DIR). */
  readonly judgesVrmDir: string;
  /** The music video's Mixamo dance clips (BRAIN_DANCE_CLIPS_DIR): the performers dance them. */
  readonly danceClipsDir: string;
  /** The sung and rapped takes (BRAIN_VOCAL_TAKES_DIR): the singer's and the rapper's mouths follow their own. */
  readonly vocalTakesDir: string;
  readonly ffmpegBin: string;
  /** Frames rendered in parallel (undefined: the engine's default). */
  readonly renderConcurrency?: number | undefined;
  /** The engine's renderCastingVideo (injected so tests need no Chrome). */
  readonly renderCastingVideo: (request: CastingRenderRequest) => Promise<string>;
  /** The engine's planCastingVideo: stages a casting's files for the live player (injected so tests need no packs). */
  readonly planCastingVideo: (request: Omit<CastingRenderRequest, 'outPath'>) => Promise<VideoPlan>;
  /** The engine's stageLiveFiles: the bundled assets (fonts, logo, lighting) and a plan's files into a folder. */
  readonly stageLiveFiles: (plan: VideoPlan, publicDir: string) => Promise<void>;
  /** Makes a staged file lighter for the browser in place (browserFiles.ts optimizeForBrowser; tests pass none). */
  readonly optimizeForBrowser: (file: string, cacheDir: string, ffmpegBin: string) => Promise<void>;
}
export const CASTING_VIDEO_NOT_SET_UP =
  'Casting videos are not set up: the brain needs BRAIN_TASK_FILES_DIR, BRAIN_SINGERS_DATA_DIR, BRAIN_AVATAR_PACKS_DIR, BRAIN_CASTING_CLIPS_DIR, BRAIN_CASTING_ASSETS_DIR, BRAIN_JUDGES_VRM_DIR, BRAIN_DANCE_CLIPS_DIR and BRAIN_VOCAL_TAKES_DIR.';
export const CastingVideoOptionsSchema = z
  .object({ soundtrackTaskId: z.string().min(1), orientation: z.enum(['landscape', 'portrait']), quality: z.enum(['full', 'preview']), dancerIds: z.array(z.string().min(1)).max(4), rapperId: z.string().min(1).nullable() })
  .strict();
export type CastingVideoOptions = z.infer<typeof CastingVideoOptionsSchema>;
/** Where a casting video task keeps its MP4 (stepFile(owner, id, CASTING_VIDEO_STAGE, CASTING_VIDEO_FILE)). */
export const CASTING_VIDEO_STAGE = 'video';
export const CASTING_VIDEO_FILE = 'casting.mp4';
export const CASTING_MUSIC = { poised: 'Poised and Ready.mp3', entrance: 'The Grand Entrance.mp3', outro: 'outro.mp3' } as const;
/** Folders in the music folder: applause clips after the song, music beds under the verdicts (one of each per video). */
export const CASTING_APPLAUSE_DIR = 'applause';
export const CASTING_BEDS_DIR = 'verdict-beds';
function wavsIn(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.wav')) : [];
}
/** Every voice's loudness in the soundtrack (LUFS), the narrator then sitting 3 dB lower. */
export const CASTING_VOICE_LUFS = -16;
/** The mouth levels' bin length (seconds). */
export const CASTING_BIN_SECONDS = 0.05;
export const CASTING_SOUNDTRACK_NOT_SET_UP = 'Casting soundtracks are not set up: the brain needs SPEECH_SERVICE_URL, BRAIN_CASTING_MUSIC_DIR, BRAIN_TASK_FILES_DIR, BRAIN_SINGERS_DATA_DIR and rendering.';
const CastingSoundtrackOptionsSchema = z
  .object({
    scriptTaskId: z.string().min(1),
    singerVoice: z.object({ description: z.string().min(1), seed: z.number().int(), referenceText: z.string().min(1) }).strict().optional(),
    /** The castingPerformance task whose performance this soundtrack reuses (a stage casting submitted since the
     *  performance is made at submit); absent: the soundtrack makes the performance itself. */
    performanceTaskId: z.string().min(1).optional(),
  })
  .strict();
/** A castingPerformance task's options: the script it was started beside (its picks are keyed by it). */
const CastingPerformanceOptionsSchema = z.object({ scriptTaskId: z.string().min(1) }).strict();
/** Where a castingPerformance task keeps its files: the cut song (performance.wav) and the performance's piece of the
 *  soundtrack (performance-piece.wav). */
export const CASTING_PERFORMANCE_STAGE = 'performance';
/** The castingPerformance task's mixes: the performance piece (from 0 s to the performance's end), the hold piece (the
 *  pending judges segment with no lines: mixHoldPiece) and the two end to end (the pending timeline's audio, as long as
 *  it, which the engine takes for the live player's pending scene). */
const PERFORMANCE_FILES = { piece: 'performance-piece.wav', hold: 'hold-piece.wav', pending: 'performance-and-hold.wav' } as const;
/** The judges' piece compressed for the live player, beside its WAV in a stage soundtrack made after a performance. */
const JUDGES_PIECE_MP3 = 'judges-piece.mp3';
/** The late judges' piece's MP3 (mixLateJudgesPiece): what the live player plays from the first line when the judges'
 *  part came late. */
const LATE_JUDGES_PIECE_MP3 = 'judges-late.mp3';
/** The whole stage soundtrack, as the final timeline plays it: what the browser's MP4 export encodes. */
const CASTING_WAV = 'casting.wav';
/** The files of a judges' part the page may fetch: the two pieces and the whole soundtrack. */
const JUDGES_FILES: ReadonlySet<string> = new Set([JUDGES_PIECE_MP3, LATE_JUDGES_PIECE_MP3, CASTING_WAV]);
/** The castingPerformance task's result: the judges-pending stage timeline and the music it picked. */
const PerformanceResultSchema = z
  .object({ judgesPending: z.literal(true), music: z.object({ applause: z.string().min(1), verdictBed: z.string().min(1) }).strict() })
  .passthrough();
/** The script a soundtrack task names (the one field every soundtrack ever stored has; older ones lack later fields). */
const SoundtrackScriptSchema = z.object({ scriptTaskId: z.string().min(1) });
/** The casting script a casting soundtrack task is made from (read from any soundtrack, old or new). */
export const soundtrackScriptId = (task: TaskRow): string => SoundtrackScriptSchema.parse(task.options).scriptTaskId;

const CastingOptionsSchema = z
  .object({
    avatarId: z.string().min(1),
    /** 'judged' (1 in 360, since 2026-12-07): the judges vote by their tastes on the listener's rating, after the
     *  listening; the others: the outcome chosen up front. */
    outcome: z.enum(['fourYes', 'threeOne', 'notThisTime', 'judged']),
    title: z.string().min(1),
    singerName: z.string().min(1),
    singerDescription: z.string().nullable(),
    avatarName: z.string().min(1),
    /** The singer's back story as the user wrote it; absent: the narrator makes one up. */
    backstory: z.string().min(1).max(1200).optional(),
    /** Submitted from 1 in 360: the soundtrack starts by itself once the script is written (the task runner chains
     *  it, so it survives a restart). */
    thenSoundtrack: z.literal(true).optional(),
    /** Submitted from 1 in 360: the avatar chosen to rap the performance's rap parts, null when it has none. */
    rapperId: z.string().min(1).nullable().optional(),
    /** Submitted from 1 in 360 (since 2026-12-06): the castingPerformance task started beside the script. */
    performanceTaskId: z.string().min(1).optional(),
  })
  .strict();
export type CastingOptions = z.infer<typeof CastingOptionsSchema>;
/** A casting script's options (what it was written for): the singer, the outcome, the chaining and the rapper. */
export const castingOptionsOf = (task: TaskRow): CastingOptions => CastingOptionsSchema.parse(task.options);
/** How a chained casting script's message starts when its soundtrack could not start. */
export const CASTING_SOUNDTRACK_NOT_STARTED = 'The script is written, but its soundtrack could not start: ';
export const CASTING_NOT_SET_UP = "Casting scripts are not set up: the brain needs the assistant's language model (ASSISTANT_LLM_URL) and BRAIN_SINGERS_DATA_DIR.";
/** Kinds on a song whose result goes into nothing: done when written, not ready to apply. */
const NOTHING_TO_APPLY: ReadonlySet<TaskKind> = new Set(['castingScript', 'castingPerformance', 'castingSoundtrack', 'castingVideo', 'musicVideoShotList', 'musicVideoRender']);

export interface AddSingerDeps {
  readonly client: VocalsClient;
  readonly filesDir: string;
  readonly singers: UserSingers;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  /** Set when speaking voices are set up: a new singer's speaking voice is made last. */
  readonly speaking?: SpeakingVoiceDeps;
}

/** The kinds of voice a singer is added as. */
export const SINGER_VOICES = ['female', 'male'] as const;
export type SingerVoice = (typeof SINGER_VOICES)[number];
const VOICE_LABELS: Readonly<Record<SingerVoice, string>> = { female: 'Female', male: 'Male' };

/** The name a new singer of this voice gets: "<Female|Male> singer <n>", n one past the highest of the names given
 *  (the owner's singers and the Add a singer tasks still running), 1 when there is none. */
export function nextSingerName(voice: SingerVoice, names: readonly string[]): string {
  const label = VOICE_LABELS[voice];
  const pattern = new RegExp(`^${label} singer (\\d+)$`, 'iu');
  const highest = names.reduce((m, n) => Math.max(m, Number(pattern.exec(n.trim())?.[1] ?? 0)), 0);
  return `${label} singer ${highest + 1}`;
}

/** What Add a singer starts with: the upload and the user's choices (checked by startAddSinger). */
export interface AddSingerStart {
  readonly recording: Buffer;
  /** The upload's file name extension (lowercase letters and digits), kept on the stored file. */
  readonly extension: string;
  /** The kind of voice: the singer is named after it, "Female singer 3" (owner 2026-11-28). */
  readonly voice: SingerVoice;
  readonly rightToUse: boolean;
  readonly separate: boolean;
  readonly reference: ReferenceChoice;
}

/** The user-facing refusals of Add a singer. */
export const NO_CONSENT = 'Tick "I have the right to use this voice" to add a singer: only voices you may use can become singers.';
export const SPEAKING_NOT_SET_UP = "Speaking voices are not set up: the brain needs SPEECH_SERVICE_URL, the assistant's language model (ASSISTANT_LLM_URL), BRAIN_TASK_FILES_DIR and BRAIN_SINGERS_DATA_DIR.";
export const AVATAR_BUILD_NOT_SET_UP = "Realistic avatars are not set up: the brain needs AVATAR_BUILDER_URL, AVATAR_LIBRARY_FILE, BRAIN_TASK_FILES_DIR and BRAIN_SINGERS_DATA_DIR.";
export const ADD_SINGER_NOT_SET_UP = 'Adding singers is not set up: the brain needs VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_SINGERS_DATA_DIR.';
export const AI_SONG_NOT_SET_UP = 'Writing songs with the AI is not set up: the brain needs ACE_MUSIC_URL (ACE Music Flash, through the tunnel to the Spark) and a language model (ASSISTANT_LLM_URL).';

/** "4 min 5 s" */
function minutes(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m > 0 ? (s % 60 > 0 ? `${m} min ${s % 60} s` : `${m} min`) : `${s} s`;
}

export interface AceDeps {
  readonly client: VocalsClient;
  readonly filesDir: string;
  readonly takesDir: string;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  /** Renders the song with the project's mix (unmastered) into the task's files folder: the WAV's path. */
  readonly renderWav: (ownerId: string, songId: string, song: Song, taskId: string) => Promise<string>;
}

export interface TranscribeDeps {
  /** BRAIN_TASK_FILES_DIR (required to transcribe: the recording is kept there). */
  readonly filesDir: string | undefined;
  readonly client: VocalsClient | undefined;
  /** HUM_SERVICE_URL. */
  readonly humServiceUrl: string | undefined;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  /** BRAIN_VOCAL_TAKES_DIR (an uploaded vocal's take, for transcribeTrack). */
  readonly takesDir?: string | undefined;
}

/** A transcribe task's start: the section, the recording and whether music plays behind the voice. */
export interface TranscribeStart {
  readonly segment: string;
  readonly recording: Buffer;
  readonly hasBacking: boolean;
}

/** Sing's options: the singer it sings with, and the sections it sings (none: every section with a melody; a sing
 *  started before sections could be chosen). `lines`: a lines re-sing (docs/superpowers/specs/2026-12-11-line-takes-design.md),
 *  only these lines (indexes into each section's current sung lines) sung again; `sections` then names exactly its
 *  sections. */
export const SingOptionsSchema = z
  .object({
    singerId: z.string().min(1),
    sections: z.array(z.string().min(1)).min(1).optional(),
    lines: z
      .array(
        z
          .object({ section: z.string().min(1), indexes: z.array(z.number().int().nonnegative()).min(1, 'choose a line to sing').refine((xs) => new Set(xs).size === xs.length, 'each line once') })
          .strict(),
      )
      .min(1, 'choose a section to sing')
      .optional(),
  })
  .strict()
  .refine((o) => o.lines === undefined || new Set(o.lines.map((l) => l.section)).size === o.lines.length, 'each section of the lines once')
  .refine(
    (o) => o.lines === undefined || (o.sections !== undefined && [...o.sections].sort().join('\n') === o.lines.map((l) => l.section).sort().join('\n')),
    'a lines re-sing names exactly the sections of its lines',
  );
export type SingOptions = z.infer<typeof SingOptionsSchema>;

/** The singer of a sing task (one started before singers could be chosen has none: an error saying to sing again). */
function singOptionsOf(task: TaskRow): SingOptions {
  const parsed = SingOptionsSchema.safeParse(task.options);
  if (!parsed.success) throw new Error('this sing was started before a singer could be chosen: sing again');
  return parsed.data;
}

/** Write rap lyrics' options (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): the rap's style and the
 *  sections to write words for. */
export const WriteRapLyricsOptionsSchema = z
  .object({ style: z.string().trim().min(1).max(200), sections: z.array(z.string().min(1)).min(1) })
  .strict()
  .refine((o) => new Set(o.sections).size === o.sections.length, 'each section once');
export type WriteRapLyricsOptions = z.infer<typeof WriteRapLyricsOptionsSchema>;
/** Write lyrics of some section kinds only (owner 2026-11-28: "All of these functions should ask"); none: all.
 *  `about`: what the song is about, in the user's words (owner 2026-12-08: "a small child that dreams of running his
 *  dad's company"), instead of a drawn situation. */
export const LYRICS_ABOUT_MAX = 300;
export const WriteLyricsOptionsSchema = z
  .object({ types: z.array(z.string().min(1)).min(1).optional(), about: z.string().trim().min(1).max(LYRICS_ABOUT_MAX).optional() })
  .strict()
  .refine((o) => o.types !== undefined || o.about !== undefined, 'section kinds or what the song is about');
export type WriteLyricsOptions = z.infer<typeof WriteLyricsOptionsSchema>;
export const WriteRapLyricsResultSchema = z.object({ rapLyrics: z.record(z.string(), z.array(z.string().min(1)).min(1)) }).strict();

/** The checks of a start or retry that depend on the task's options. */
interface StartOptions {
  readonly transcribe?: TranscribeOptions;
  readonly transcribeTrack?: TranscribeTrackOptions;
  readonly cleanTrack?: CleanTrackOptions;
  readonly lyrics?: WriteLyricsOptions;
  readonly ace?: AceLayerOptions;
  readonly sing?: SingOptions;
  readonly rapLyrics?: WriteRapLyricsOptions;
  readonly vocalFx?: VocalFxOptions;
}

export interface SingDeps {
  readonly client: VocalsClient;
  /** BRAIN_TASK_FILES_DIR: each task's step files in <dir>/<task id>/. */
  readonly filesDir: string;
  /** BRAIN_VOCAL_TAKES_DIR: takes as <sha256>.ogg. */
  readonly takesDir: string;
  readonly ffmpegBin: string;
  /** How often a running service job is polled (ms). */
  readonly pollMs: number;
  /** A singer's voice, among the built-in singers and the owner's own (src/routes/singers.ts): an Error for an
   *  unknown singer. */
  readonly singerVoice: (ownerId: string, singerId: string) => SingerVoiceFiles;
}

export class BackgroundTasks {
  /** Per kind, the end of its queue. */
  private readonly queues = new Map<TaskKind, Promise<void>>();
  private readonly running = new Set<Promise<void>>();
  /** Per running task, the signal that cancels it. */
  private readonly aborts = new Map<string, AbortController>();

  constructor(private readonly deps: BackgroundTasksDeps) {}

  /** Starts a task on the owner's project `songId` from the posted working song (transcribe: with its recording). */
  start(ownerId: string, songId: string, kind: TaskKind, song: Song, transcribe?: TranscribeStart): TaskRow {
    const { store } = this.deps;
    if (kind === 'sing') throw new Error('start: Sing needs its singer (startSing)');
    if ((kind === 'transcribe') !== (transcribe !== undefined)) throw new Error(`start: a ${kind} task ${transcribe ? 'takes no' : 'needs a'} recording`);
    const options: TranscribeOptions | undefined = transcribe ? { segment: transcribe.segment, recording: 'upload', hasBacking: transcribe.hasBacking } : undefined;
    this.checkCanStart(ownerId, songId, kind, song, options ? { transcribe: options } : {});
    const id = randomUUID();
    if (transcribe) {
      // checkCanStart made sure the folder is set
      const name = keepRecording(join(resolve(this.deps.transcribe!.filesDir!), id), transcribe.recording);
      if (name !== options!.recording) throw new Error(`start: the recording was kept as ${name}, not ${options!.recording}`);
    }
    store.insertTask({ id, ownerId, songId, kind, input: canonicalStringifySong(song, 2), startedAt: this.deps.clock(), ...(options ? { options } : {}) });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, kind);
    return store.getTask(ownerId, id)!;
  }

  /** The range (MIDI) the singer `singerId` sings ad-libs in, measured on their voice reference (adlibRangeOf). A
   *  TaskError when singing is not set up or there is no such singer. */
  adlibRange(ownerId: string, singerId: string): AdlibRange {
    if (!this.deps.sing) throw new TaskError(503, 'no_vocals_service', 'Ad-libs are not set up: the brain needs VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
    let voice: SingerVoiceFiles;
    try {
      voice = this.deps.sing.singerVoice(ownerId, singerId);
    } catch (err) {
      throw new TaskError(400, 'unknown_singer', err instanceof Error ? err.message : String(err));
    }
    return adlibRangeOf(voice.meta);
  }

  /** Starts Sing ad-libs: the song's Ad-libs lane sung by the singer its ad-libs settings name. */
  startAdlibs(ownerId: string, songId: string, song: Song): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'adlibs' });
  }

  /** Starts cleaning up an uploaded track (the vocals service's clean stage, with the ticked steps). */
  startCleanTrack(ownerId: string, songId: string, song: Song, o: CleanTrackOptions): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'cleanTrack', ...o });
  }

  /** Starts Add vocal FX on the owner's project `songId` from the posted working song (its sung lead takes): a run
   *  that suggests, or with `o.place` one that renders exactly the moments a person placed (owner 2026-11-29). */
  startVocalFx(ownerId: string, songId: string, song: Song, o?: VocalFxOptions): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'vocalFx', ...(o?.place !== undefined ? { place: o.place } : {}), ...(o?.afterResing !== undefined ? { afterResing: o.afterResing } : {}), ...(o?.within !== undefined ? { within: o.within } : {}) });
  }

  /** Starts transcribing an uploaded vocal (its notes from the hum service). */
  startTranscribeTrack(ownerId: string, songId: string, song: Song, track: string): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'transcribeTrack', track });
  }

  /** Starts Write melody with the AI for these section kinds (docs/superpowers/specs/2026-12-19-write-melody-three-ways-design.md). */
  startAiMelody(ownerId: string, songId: string, song: Song, types: readonly string[]): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'aiMelody', types });
  }

  /** Starts Write lyrics for these section kinds only (the others keep their words). */
  startWriteLyrics(ownerId: string, songId: string, song: Song, types: readonly string[] | undefined, about?: string): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'writeLyrics', ...(types ? { types } : {}), ...(about !== undefined ? { about } : {}) });
  }

  /** Starts Sing on the owner's project `songId` from the posted working song, with the chosen singer. */
  startSing(ownerId: string, songId: string, song: Song, singerId: string, sections?: readonly string[], lines?: SingOptions['lines']): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'sing', singerId, ...(sections ? { sections } : {}), ...(lines !== undefined ? { lines } : {}) });
  }

  /** Starts an ACE layer task on the owner's project `songId` from the posted working song. */
  startAceLayer(ownerId: string, songId: string, song: Song, request: Omit<AceLayerOptions, 'seed'>): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'aceLayer', ...request });
  }

  /** Starts Write rap lyrics on the owner's project `songId` from the posted working song. */
  startWriteRapLyrics(ownerId: string, songId: string, song: Song, request: WriteRapLyricsOptions): TaskRow {
    return this.startJob(ownerId, songId, song, { kind: 'writeRapLyrics', ...request });
  }

  /** Whether `job` could start on the owner's song now: throws the TaskError its start would, starts nothing (the
   *  Studio assistant checks a job before asking the page to start it). */
  check(ownerId: string, songId: string, song: Song, job: JobRequest): void {
    this.prepareJob(ownerId, songId, song, job);
  }

  /** Starts one of the song's jobs (the editor's buttons and the assistant), checked as `check` does. */
  startJob(ownerId: string, songId: string, song: Song, job: JobRequest): TaskRow {
    const prepared = this.prepareJob(ownerId, songId, song, job);
    const { kind } = prepared;
    const id = randomUUID();
    const { store } = this.deps;
    const options = kind === 'writeLyrics' ? this.lyricsAbout(ownerId, songId, prepared.options as WriteLyricsOptions | undefined) : prepared.options;
    store.insertTask({ id, ownerId, songId, kind, input: canonicalStringifySong(song, 2), startedAt: this.deps.clock(), ...(options !== undefined ? { options } : {}) });
    if (kind === 'sing' && (options as SingOptions).lines !== undefined && this.singMustWait(ownerId, songId, id)) {
      store.setTaskSteps(id, [{ id: WAIT_STEP, label: 'Wait for the sing before it', state: 'running', startedAt: this.deps.clock(), text: RESING_WAITS }]);
      this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
      return store.getTask(ownerId, id)!;
    }
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, kind);
    return store.getTask(ownerId, id)!;
  }

  /** The owner's open tasks (running or ready) of these kinds on the project of `songId`, whichever version of it they
   *  were started on. */
  private openOnProject(ownerId: string, songId: string, kinds: readonly TaskKind[]): TaskRow[] {
    const { store } = this.deps;
    const project = store.findProject(ownerId, songId);
    if (!project) return [];
    return store
      .listTasks(ownerId, this.deps.clock())
      .filter((t) => (t.state === 'running' || t.state === 'ready') && kinds.includes(t.kind) && t.songId !== null && store.findProject(ownerId, t.songId)?.id === project.id);
  }

  /** Whether a lines re-sing on the song (other than `self`) must wait: another sing of it is running or waiting to go
   *  in, or a vocal effects run is (applying a re-sing starts one, which an open one would refuse). */
  private singMustWait(ownerId: string, songId: string, self: string | undefined): boolean {
    return this.openOnProject(ownerId, songId, ['sing', 'vocalFx']).some((t) => t.id !== self);
  }

  /**
   * Starts the oldest re-sing waiting on the song's project once nothing it waits for is open (owner 2026-12-12: queue
   * re-sings). It starts from the song as it is now: the lines it asked for, less those that were out of date when it
   * was asked and were sung by the sing before it, plus every line out of date now (a changed line cannot be kept). One
   * that cannot start fails with the reason, and the next one is tried.
   */
  private startWaiting(ownerId: string, songId: string): void {
    const { store, clock, events } = this.deps;
    for (;;) {
      const open = this.openOnProject(ownerId, songId, ['sing', 'vocalFx']);
      const waiting = open.filter(isWaiting).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      if (waiting.length === 0 || open.some((t) => !isWaiting(t))) return;
      const task = waiting[0]!;
      const project = store.findProject(ownerId, songId);
      const current = project ? store.get(project.songId) : undefined;
      if (!project || !current) return;
      const fail = (message: string) => {
        store.setTaskSteps(task.id, [{ ...task.steps[0]!, state: 'failed', finishedAt: clock(), text: message }]);
        store.setTaskState(task.id, { state: 'failed', result: null, message, finishedAt: clock() });
        events.publish(ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'failed' });
      };
      const asked = SingOptionsSchema.parse(task.options);
      const lines = linesNow(parseSong(JSON.parse(task.input)), current.song, asked.lines!);
      if (lines.length === 0) {
        fail(NOTHING_LEFT_TO_RESING);
        continue;
      }
      const options: SingOptions = { ...asked, sections: lines.map((l) => l.section), lines };
      try {
        this.checkCanStart(ownerId, project.songId, 'sing', current.song, { sing: options });
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err));
        continue;
      }
      store.restartTask(task.id, { songId: project.songId, input: canonicalStringifySong(current.song, 2), options });
      store.setTaskSteps(task.id, []);
      events.publish(ownerId, { type: 'task', taskId: task.id, songId: project.songId, state: 'running' });
      this.enqueue(ownerId, task.id, 'sing');
      return;
    }
  }

  /** Write lyrics remembers what the song is about (owner 2026-12-11: a rewrite without it drew a new story): a topic
   *  given is kept on the project; without one, the project's kept topic is the task's. */
  private lyricsAbout(ownerId: string, songId: string, options: WriteLyricsOptions | undefined): WriteLyricsOptions | undefined {
    const { store } = this.deps;
    if (options?.about !== undefined) {
      if (!store.setProjectLyricsAbout({ ownerId, songId, about: options.about })) throw new Error(`write lyrics: no project ${songId} to keep the topic on`);
      return options;
    }
    const project = store.getProject(ownerId, songId);
    if (!project) throw new Error(`write lyrics: no project ${songId}`);
    return project.lyricsAbout === null ? options : { ...options, about: project.lyricsAbout };
  }

  /** A job's options, parsed and checked against the song and what runs (TaskError when it cannot start). */
  private prepareJob(ownerId: string, songId: string, song: Song, job: JobRequest): { kind: TaskKind; options?: unknown } {
    const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw new TaskError(400, 'invalid_options', parsed.error.issues[0]?.message ?? 'invalid options');
      return parsed.data;
    };
    switch (job.kind) {
      case 'writeLyrics': {
        if (job.types === undefined && job.about === undefined) {
          this.checkCanStart(ownerId, songId, 'writeLyrics', song, {});
          return { kind: 'writeLyrics' };
        }
        const options: WriteLyricsOptions = parse(WriteLyricsOptionsSchema, { ...(job.types ? { types: [...job.types] } : {}), ...(job.about !== undefined ? { about: job.about } : {}) });
        this.checkCanStart(ownerId, songId, 'writeLyrics', song, { lyrics: options });
        return { kind: 'writeLyrics', options };
      }
      case 'sing': {
        if (!this.deps.sing) throw new TaskError(503, 'no_vocal_service', 'Sing is not set up: the brain needs VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
        try {
          this.deps.sing.singerVoice(ownerId, job.singerId);
        } catch (err) {
          throw new TaskError(400, 'unknown_singer', err instanceof Error ? err.message : String(err));
        }
        const options = parse(SingOptionsSchema, { singerId: job.singerId, ...(job.sections ? { sections: [...job.sections] } : {}), ...(job.lines !== undefined ? { lines: job.lines } : {}) });
        this.checkCanStart(ownerId, songId, 'sing', song, { sing: options });
        return { kind: 'sing', options };
      }
      case 'aiMelody': {
        if (!this.deps.aiSong || !this.deps.lyricModel) throw new TaskError(503, 'no_ai_songwriter', AI_SONG_NOT_SET_UP);
        const options = parse(AiMelodyOptionsSchema, { types: [...job.types] });
        if (!this.deps.store.getProject(ownerId, songId)) throw new TaskError(404, 'not_found', 'There is no such song.');
        if (this.deps.store.runningTask(ownerId, songId, 'aiMelody')) throw new TaskError(409, 'already_writing_melody', 'The AI is already writing a melody for this song.');
        if (this.deps.store.runningTask(ownerId, songId, 'writeLyrics')) throw new TaskError(409, 'already_writing_lyrics', ALREADY_WRITING_LYRICS);
        for (const t of options.types) if (!song.songStructure.some((s) => segmentType(s.name) === t)) throw new TaskError(400, 'not_sung', `The song has no ${t} section.`);
        return { kind: 'aiMelody', options };
      }
      case 'writeRapLyrics': {
        const options = parse(WriteRapLyricsOptionsSchema, { style: job.style, sections: [...job.sections] });
        this.checkCanStart(ownerId, songId, 'writeRapLyrics', song, { rapLyrics: options });
        return { kind: 'writeRapLyrics', options };
      }
      case 'transcribeTrack': {
        const options: TranscribeTrackOptions = { track: job.track };
        this.checkCanStart(ownerId, songId, 'transcribeTrack', song, { transcribeTrack: options });
        return { kind: 'transcribeTrack', options };
      }
      case 'vocalFx': {
        const options =
          job.place !== undefined || job.within !== undefined
            ? parse(VocalFxOptionsSchema, { ...(job.place !== undefined ? { place: job.place } : {}), ...(job.afterResing !== undefined ? { afterResing: job.afterResing } : {}), ...(job.within !== undefined ? { within: job.within } : {}) })
            : undefined;
        this.checkCanStart(ownerId, songId, 'vocalFx', song, options ? { vocalFx: options } : {});
        return { kind: 'vocalFx', ...(options ? { options } : {}) };
      }
      case 'adlibs': {
        this.checkCanStart(ownerId, songId, 'adlibs', song, {});
        return { kind: 'adlibs' };
      }
      case 'cleanTrack': {
        const { kind: _kind, ...o } = job;
        const options = parse(CleanTrackOptionsSchema, o);
        this.checkCanStart(ownerId, songId, 'cleanTrack', song, { cleanTrack: options });
        return { kind: 'cleanTrack', options };
      }
      case 'aceLayer': {
        const { kind: _kind, ...request } = job;
        const options = parse(AceLayerOptionsSchema, { ...request, seed: randomInt(0, 2 ** 31 - 1) });
        this.checkCanStart(ownerId, songId, 'aceLayer', song, { ace: options });
        return { kind: 'aceLayer', options };
      }
    }
  }

  /** Starts a new song written with the AI (src/aiSong/aiSongTask.ts): a task on no song whose result is the new
   *  song's id. 400 for options that are not a song's (genre, key, tempo in the genre's range, seed, title). */
  startAiSong(ownerId: string, raw: unknown): TaskRow {
    if (!this.deps.aiSong) throw new TaskError(503, 'no_ai_songwriter', AI_SONG_NOT_SET_UP);
    if (!this.deps.lyricModel) throw new TaskError(503, 'no_lyric_model', 'An AI song cannot be written: the brain has no language model for its lyrics (ASSISTANT_LLM_URL).');
    const parsed = AiSongOptionsSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new TaskError(400, 'invalid_options', `${issue?.path.join('.') || 'the options'}: ${issue?.message ?? 'invalid'}`);
    }
    const id = randomUUID();
    this.deps.store.insertTask({ id, ownerId, songId: null, kind: 'aiSong', input: '', startedAt: this.deps.clock(), options: parsed.data });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: null, state: 'running' });
    this.enqueue(ownerId, id, 'aiSong');
    return this.deps.store.getTask(ownerId, id)!;
  }

  /** Starts Add a singer for the owner: the recording is checked (the consent box, female or male, readable
   *  audio of at most MAX_RECORDING_SECONDS) and kept in the new singer's folder before the task is queued. */
  async startAddSinger(ownerId: string, start: AddSingerStart): Promise<TaskRow> {
    const a = this.deps.addSinger;
    if (!a) throw new TaskError(503, 'no_singer_service', ADD_SINGER_NOT_SET_UP);
    if (!start.rightToUse) throw new TaskError(400, 'no_consent', NO_CONSENT);
    if (start.recording.length === 0) throw new TaskError(400, 'no_recording', 'The recording is empty.');
    const singerId = newSingerId();
    const options: AddSingerOptions = (() => {
      if (!(SINGER_VOICES as readonly string[]).includes(start.voice)) throw new TaskError(400, 'invalid_singer', 'Choose a female or a male voice.');
      // Named after its voice (owner 2026-11-28); its description starts as the voice and is edited on the Singers page.
      const adding = this.deps.store
        .listRunningTasks()
        .filter((t) => t.ownerId === ownerId && t.kind === 'addSinger')
        .map((t) => (t.options as { name?: unknown } | null)?.name)
        .filter((n): n is string => typeof n === 'string');
      const name = nextSingerName(start.voice, [...a.singers.list(ownerId).map((x) => x.name), ...adding]);
      const parsed = AddSingerOptionsSchema.safeParse({ singerId, name, description: `${VOICE_LABELS[start.voice]} voice.`, separate: start.separate, reference: start.reference, upload: `original.${start.extension}` });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new TaskError(400, 'invalid_singer', `${issue?.path.join('.') ?? 'the form'}: ${issue?.message ?? 'invalid'}`);
      }
      return parsed.data;
    })();
    a.singers.keepUpload(ownerId, singerId, start.recording, start.extension);
    const upload = join(a.singers.dir(ownerId, singerId), options.upload);
    let seconds: number;
    try {
      seconds = await recordingSeconds(a.ffmpegBin, upload);
    } catch (err) {
      a.singers.discard(ownerId, singerId);
      throw new TaskError(400, 'not_audio', err instanceof Error ? err.message : String(err));
    }
    if (seconds > MAX_RECORDING_SECONDS) {
      a.singers.discard(ownerId, singerId);
      throw new TaskError(400, 'recording_too_long', `The recording is ${minutes(seconds)} long: a singer's recording can be at most ${minutes(MAX_RECORDING_SECONDS)}.`);
    }
    const id = randomUUID();
    this.deps.store.insertTask({ id, ownerId, songId: null, kind: 'addSinger', input: '', startedAt: this.deps.clock(), options });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: null, state: 'running' });
    this.enqueue(ownerId, id, 'addSinger');
    return this.deps.store.getTask(ownerId, id)!;
  }

  /** Makes a speaking voice for one of the owner's singers: described from the singing and matched, or from the
   *  user's own description (used as is). 400 for a blank description, 404 for an unknown singer, 409 while one is
   *  being made for that singer. */
  startSpeakingVoice(ownerId: string, start: { singerId: string; description?: string }): TaskRow {
    const sv = this.deps.speakingVoice;
    if (start.description !== undefined && !start.description.trim()) throw new TaskError(400, 'no_description', 'Describe the voice.');
    if (!sv) throw new TaskError(503, 'no_speech_service', SPEAKING_NOT_SET_UP);
    let singer: SpeakingSinger;
    try {
      singer = sv.findSinger(ownerId, start.singerId);
    } catch (err) {
      throw new TaskError(404, 'not_found', err instanceof Error ? err.message : String(err));
    }
    this.checkNoSpeakingVoiceRunning(ownerId, singer.id);
    const description = start.description?.trim();
    const parsed = SpeakingVoiceOptionsSchema.safeParse({ singerId: singer.id, name: singer.name, ...(description ? { description } : {}) });
    if (!parsed.success) throw new TaskError(400, 'invalid_description', 'Describe the voice in at most 300 characters.');
    const id = randomUUID();
    this.deps.store.insertTask({ id, ownerId, songId: null, kind: 'speakingVoice', input: '', startedAt: this.deps.clock(), options: parsed.data });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: null, state: 'running' });
    this.enqueue(ownerId, id, 'speakingVoice');
    return this.deps.store.getTask(ownerId, id)!;
  }

  /** Starts building a realistic avatar from `design` (checked against the library first: 400 naming the problem). */
  startAvatarBuild(ownerId: string, design: unknown): TaskRow {
    const ab = this.deps.avatarBuild;
    if (!ab) throw new TaskError(503, 'no_avatar_builder', AVATAR_BUILD_NOT_SET_UP);
    const parsed = RealisticDesignSchema.safeParse(design);
    if (!parsed.success) {
      const i = parsed.error.issues[0]!;
      throw new TaskError(400, 'invalid_design', `design.${i.path.join('.')}: ${i.message}`);
    }
    try {
      checkDesign(parsed.data, ab.library);
    } catch (err) {
      throw new TaskError(400, 'invalid_design', err instanceof Error ? err.message : String(err));
    }
    const id = randomUUID();
    this.deps.store.insertTask({ id, ownerId, songId: null, kind: 'avatarBuild', input: '', startedAt: this.deps.clock(), options: { design: parsed.data } });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: null, state: 'running' });
    this.enqueue(ownerId, id, 'avatarBuild');
    return this.deps.store.getTask(ownerId, id)!;
  }

  /** Starts writing a casting script for the owner's song, performed by one of their avatars (its singer must have
   *  sung the song's latest finished Sing), with the outcome the user chose. */
  startCastingScript(ownerId: string, songId: string, start: { avatarId: unknown; outcome: unknown; backstory?: unknown; rapperId?: unknown; thenSoundtrack?: true }): TaskRow {
    const c = this.deps.casting;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_NOT_SET_UP);
    const { store } = this.deps;
    const project = store.getProject(ownerId, songId);
    const stored = project ? store.get(songId) : undefined;
    if (!project || !stored) throw new TaskError(404, 'not_found', 'There is no such song.');
    const outcome = z.enum(['fourYes', 'threeOne', 'notThisTime', 'judged']).safeParse(start.outcome);
    if (!outcome.success) throw new TaskError(400, 'invalid_outcome', 'Choose the outcome: fourYes, threeOne, notThisTime or judged.');
    const avatar = typeof start.avatarId === 'string' ? c.avatars.get(ownerId, start.avatarId) : undefined;
    if (!avatar) throw new TaskError(400, 'unknown_avatar', `You have no avatar "${String(start.avatarId)}".`);
    const singerId = songSinger(store, ownerId, songId);
    if (singerId === undefined) throw new TaskError(400, 'not_sung', "Sing this song with one of your avatars' singers first.");
    if (avatar.singerId !== singerId) throw new TaskError(400, 'wrong_singer', `${avatar.name} does not have the voice that sang this song: choose the avatar whose singer sang it.`);
    const song = parseSong(JSON.parse(stored.canonical));
    if (!songTiming(song).sections.some((x) => isChorus(x.name))) throw new TaskError(400, 'no_chorus', 'The song has no chorus, which a casting performance ends with.');
    if (store.runningTask(ownerId, songId, 'castingScript')) throw new TaskError(409, 'already_running', 'A casting script for this song is already being written.');
    let singer: { name: string; description: string | null };
    try {
      singer = c.findSinger(ownerId, singerId);
    } catch (err) {
      throw new TaskError(400, 'unknown_singer', err instanceof Error ? err.message : String(err));
    }
    // A singer still called by the name Add a singer gave them ("Female singer 3") is no stage name: the contestant is
    // then called by the avatar's name.
    const stageName = /^(female|male) singer \d+$/iu.test(singer.name.trim()) ? avatar.name : singer.name;
    if (castNames().includes(stageName.trim().toLowerCase())) {
      throw new TaskError(400, 'name_clash', `The contestant would be called "${stageName}", like someone in the casting cast (the narrator and the judges Ice, Nicky, Love and Bob): rename the ${stageName === singer.name ? 'singer' : 'avatar'} first.`);
    }
    if (start.backstory !== undefined && (typeof start.backstory !== 'string' || start.backstory.length > 1200)) {
      throw new TaskError(400, 'invalid_backstory', 'The back story must be text of at most 1200 characters.');
    }
    const backstory = typeof start.backstory === 'string' && start.backstory.trim() ? start.backstory.trim() : undefined;
    // Submitted from 1 in 360: the rapper the recut performance needs, and everything the soundtrack will need, are
    // checked now (the soundtrack starts by itself when the script is written).
    let rapperId: string | null | undefined;
    if (start.thenSoundtrack) {
      rapperId = this.castingRapper(ownerId, song, avatar.id, start.rapperId);
      if (store.runningTask(ownerId, songId, 'castingSoundtrack')) throw new TaskError(409, 'already_running', 'A casting soundtrack for this song is already being made.');
      if (store.runningTask(ownerId, songId, 'castingPerformance')) throw new TaskError(409, 'already_running', "A casting performance for this song is already being made.");
      this.soundtrackReady(ownerId, avatar.id, stageName, true);
    } else if (start.rapperId !== undefined) throw new TaskError(400, 'invalid_rapper', 'A rapper is chosen with the casting video, not with the script.');
    const performanceTaskId = start.thenSoundtrack ? randomUUID() : undefined;
    const options = CastingOptionsSchema.parse({
      avatarId: avatar.id,
      outcome: outcome.data,
      title: project.title,
      singerName: stageName,
      singerDescription: singer.description,
      avatarName: avatar.name,
      ...(backstory ? { backstory } : {}),
      ...(start.thenSoundtrack ? { thenSoundtrack: true, rapperId } : {}),
      // Submitted from 1 in 360: the performance is made beside the script, so the song can play before the judges'
      // part is written.
      ...(performanceTaskId ? { performanceTaskId } : {}),
    });
    const id = randomUUID();
    store.insertTask({ id, ownerId, songId, kind: 'castingScript', input: stored.canonical, startedAt: this.deps.clock(), options });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, 'castingScript');
    if (performanceTaskId) {
      store.insertTask({ id: performanceTaskId, ownerId, songId, kind: 'castingPerformance', input: stored.canonical, startedAt: this.deps.clock(), options: CastingPerformanceOptionsSchema.parse({ scriptTaskId: id }) });
      this.deps.events.publish(ownerId, { type: 'task', taskId: performanceTaskId, songId, state: 'running' });
      this.enqueue(ownerId, performanceTaskId, 'castingPerformance');
    }
    return store.getTask(ownerId, id)!;
  }

  /** Starts DeepSeek writing a music video's treatment and the shot list of its choruses (kind musicVideoShotList). */
  startMusicVideoShotList(ownerId: string, songId: string, start: { dancers: unknown }): TaskRow {
    if (!this.deps.musicVideo) throw new TaskError(503, 'no_music_video', MUSIC_VIDEO_NOT_SET_UP);
    const { store } = this.deps;
    const project = store.getProject(ownerId, songId);
    const stored = project ? store.get(songId) : undefined;
    if (!project || !stored) throw new TaskError(404, 'not_found', 'There is no such song.');
    const dancers = start.dancers;
    if (typeof dancers !== 'number' || !Number.isInteger(dancers) || dancers < 0 || dancers > 4) throw new TaskError(400, 'invalid_dancers', 'Choose 0 to 4 backup dancers.');
    const song = parseSong(JSON.parse(stored.canonical));
    if (!song.songStructure.some((s) => /^chorus/iu.test(s.name))) throw new TaskError(400, 'no_chorus', 'The song has no chorus, which the music video films first.');
    if (store.runningTask(ownerId, songId, 'musicVideoShotList')) throw new TaskError(409, 'already_running', 'A shot list for this song is already being written.');
    const options = MusicVideoShotListOptionsSchema.parse({ dancers, title: project.title });
    const id = randomUUID();
    store.insertTask({ id, ownerId, songId, kind: 'musicVideoShotList', input: stored.canonical, startedAt: this.deps.clock(), options });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, 'musicVideoShotList');
    return store.getTask(ownerId, id)!;
  }

  /** Starts rendering a span of bars of the owner's song as a music video from a written shot list (kind
   *  musicVideoRender), the singer the avatar whose voice sang the song's latest Sing, the dancers in role order. */
  startMusicVideoRender(ownerId: string, songId: string, start: { shotListTaskId: unknown; span: unknown; dancerIds: unknown; rapperId?: unknown; loveInterestId?: unknown; quality: unknown }): TaskRow {
    const r = this.deps.musicVideo?.render;
    if (!r) throw new TaskError(503, 'no_music_video', MUSIC_VIDEO_RENDER_NOT_SET_UP);
    const { store } = this.deps;
    const project = store.getProject(ownerId, songId);
    const stored = project ? store.get(songId) : undefined;
    if (!project || !stored) throw new TaskError(404, 'not_found', 'There is no such song.');
    const body = MusicVideoRenderOptionsSchema.omit({ singerAvatarId: true }).safeParse(start);
    if (!body.success) throw new TaskError(400, 'invalid_body', `The request is not right: ${body.error.issues[0]!.path.join('.')}: ${body.error.issues[0]!.message}.`);
    const list = store.getTask(ownerId, body.data.shotListTaskId);
    if (!list || list.kind !== 'musicVideoShotList' || list.state !== 'done') {
      throw new TaskError(400, 'no_shot_list', 'There is no finished shot list of this song with that id: write the shot list first.');
    }
    // A list written for an earlier version of the song films a newer one with the same sections and bars (owner
    // 2026-11-29: "only minor sound changes ... use the same shot list").
    if (list.songId !== songId) {
      const written = list.songId ? store.get(list.songId) : undefined;
      const shape = (s: Song) => s.songStructure.map((x) => `${x.name}:${x.lengthInBars ?? x.bars.length}`).join(',');
      const now = parseSong(JSON.parse(stored.canonical));
      if (!written || shape(parseSong(JSON.parse(written.canonical))) !== shape(now)) {
        throw new TaskError(400, 'no_shot_list', 'The shot list was written for a version of the song whose sections or bars differ from this one: write the shot list again.');
      }
    }
    const singerId = songSinger(store, ownerId, songId);
    if (singerId === undefined) throw new TaskError(400, 'not_sung', 'The song has no sung lead take: Sing it first.');
    const singerAvatar = r.avatars.list(ownerId).find((a) => a.singerId === singerId);
    if (!singerAvatar) throw new TaskError(400, 'no_singer_avatar', 'None of your avatars has the voice that sang this song: give one of them that singer first.');
    for (const id of body.data.dancerIds) if (!r.avatars.get(ownerId, id)) throw new TaskError(400, 'unknown_avatar', `You have no avatar "${id}" to dance.`);
    if (body.data.dancerIds.includes(singerAvatar.id)) throw new TaskError(400, 'invalid_body', `${singerAvatar.name} sings, so cannot also dance.`);
    const { shotList } = list.result as MusicVideoShotListResult;
    const rapperId = body.data.rapperId ?? null;
    if (rapperId !== null) {
      if (!r.avatars.get(ownerId, rapperId)) throw new TaskError(400, 'invalid_rapper', `You have no avatar "${rapperId}" to rap.`);
      if (rapperId === singerAvatar.id || body.data.dancerIds.includes(rapperId)) throw new TaskError(400, 'invalid_rapper', 'The rapper cannot also be the singer or a dancer.');
      const raps = shotsInSpan(shotList, body.data.span).shots.some((s) => s.cast.some((c) => c.who === 'rapper'));
      if (!raps) throw new TaskError(400, 'invalid_rapper', `The shot list has no rapper in bars ${body.data.span.fromBar} to ${body.data.span.toBar}: choose no rapper.`);
    }
    const loveInterestId = body.data.loveInterestId ?? null;
    if (loveInterestId !== null) {
      if (!r.avatars.get(ownerId, loveInterestId)) throw new TaskError(400, 'invalid_love_interest', `You have no avatar "${loveInterestId}" to play the love interest.`);
      if ([singerAvatar.id, rapperId, ...body.data.dancerIds].includes(loveInterestId)) throw new TaskError(400, 'invalid_love_interest', 'The love interest cannot also be the singer, the rapper or a dancer.');
    }
    const roles = [...ROLES.slice(0, 1 + body.data.dancerIds.length), ...(rapperId !== null ? ['rapper'] : []), ...(loveInterestId !== null ? ['loveInterest'] : [])] as RoleId[];
    try {
      checkShotList(shotsInSpan(shotList, body.data.span), { beatsPerBar: beatsPerBar(timeSignatureOf(stored.song)), span: body.data.span, boundRoles: roles });
    } catch (err) {
      throw new TaskError(400, 'invalid_span', `The shot list does not film bars ${body.data.span.fromBar} to ${body.data.span.toBar} with these people: ${(err as Error).message}`);
    }
    if (store.runningTask(ownerId, songId, 'musicVideoRender')) throw new TaskError(409, 'already_running', 'A music video of this song is already being rendered.');
    const options = MusicVideoRenderOptionsSchema.parse({ ...body.data, singerAvatarId: singerAvatar.id });
    const id = randomUUID();
    store.insertTask({ id, ownerId, songId, kind: 'musicVideoRender', input: stored.canonical, startedAt: this.deps.clock(), options });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, 'musicVideoRender');
    return store.getTask(ownerId, id)!;
  }

  /** The rapper of a casting submitted from 1 in 360 (TaskError 400 naming the problem): another of the owner's avatars
   *  with a voice when the recut performance keeps a rap part, none otherwise. */
  private castingRapper(ownerId: string, song: Song, singerAvatarId: string, rapperId: unknown): string | null {
    const c = this.deps.casting;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_NOT_SET_UP);
    const rap = performedRap(song, performanceCut(songTiming(song).sections, rappedSections(song)));
    if (rap.length === 0) {
      if (rapperId !== undefined && rapperId !== null) throw new TaskError(400, 'invalid_rapper', 'The performed part of the song has no rap: choose no rapper.');
      return null;
    }
    if (rapperId === undefined || rapperId === null) throw new TaskError(400, 'needs_rapper', `The performance is rapped in ${rap.map((r) => sectionDisplayName(r.name)).join(', ')}: choose a rapper.`);
    const rapper = typeof rapperId === 'string' ? c.avatars.get(ownerId, rapperId) : undefined;
    if (!rapper) throw new TaskError(400, 'invalid_rapper', `You have no singer "${String(rapperId)}" to rap.`);
    if (rapper.id === singerAvatarId) throw new TaskError(400, 'invalid_rapper', 'The rapper cannot also be the singer: choose another of your singers.');
    if (rapper.singerId === null) throw new TaskError(400, 'invalid_rapper', `${rapper.name} has no voice: give them one, or choose another of your singers to rap.`);
    return rapper.id;
  }

  /** What a casting soundtrack for this avatar needs, checked (TaskError naming what is missing): the avatar's
   *  speaking voice (made with its words), the casting music and the judges' voices. */
  private soundtrackReady(ownerId: string, avatarId: string, singerName: string, stage: boolean): { description: string; seed: number; line: string } | null {
    const c = this.deps.castingSoundtrack;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_SOUNDTRACK_NOT_SET_UP);
    // A stage casting has no speaking singer: only the judges speak, so it needs no voice of the singer's, and not the
    // backstage, door and closing music of the show.
    const speaker = stage ? null : this.speakingVoice(c, ownerId, avatarId, singerName);
    for (const f of stage ? [] : Object.values(CASTING_MUSIC)) {
      if (!existsSync(join(c.musicDir, f))) throw new TaskError(503, 'music_missing', `The casting music "${f}" is missing from ${c.musicDir}.`);
    }
    for (const j of JUDGES) {
      if (j.voice.referenceAudio === undefined) continue;
      const f = join(c.musicDir, JUDGE_VOICES_DIR, j.voice.referenceAudio);
      if (!existsSync(f)) throw new TaskError(503, 'voice_missing', `${j.name}'s recorded voice is missing: ${f}.`);
    }
    // Two applause clips (after the song, at the very end); music beds (a stage has one under the judges; a show another
    // under the meeting).
    for (const [folder, needed] of [[CASTING_APPLAUSE_DIR, 2], [CASTING_BEDS_DIR, stage ? 1 : 2]] as const) {
      if (wavsIn(join(c.musicDir, folder)).length < needed) throw new TaskError(503, 'music_missing', `${join(c.musicDir, folder)} needs at least ${needed} WAV file${needed > 1 ? 's' : ''}.`);
    }
    return speaker;
  }

  /** A show casting's singer's speaking voice (TaskError naming what is missing). */
  private speakingVoice(c: CastingSoundtrackDeps, ownerId: string, avatarId: string, singerName: string): { description: string; seed: number; line: string } {
    const avatar = c.avatars.get(ownerId, avatarId);
    if (!avatar || avatar.singerId === null) throw new TaskError(400, 'avatar_gone', `The avatar the script was written for is gone or has no voice: write the script again.`);
    const voice = c.singerVoice(ownerId, avatar.singerId);
    if (!voice) throw new TaskError(400, 'no_speaking_voice', `Make ${singerName}'s speaking voice on the Singers page first.`);
    // The singer's reference says the exact line their speaking voice was chosen with: it reproduces that voice.
    if (!voice.line) throw new TaskError(400, 'remake_speaking_voice', `${singerName}'s speaking voice was made before it kept its words: make it again on the Singers page.`);
    return { description: voice.description, seed: voice.seed, line: voice.line };
  }

  /** Starts making the casting soundtrack of the owner's song from a finished casting script: `scriptTaskId`'s (a
   *  chained start), else the latest. */
  startCastingSoundtrack(ownerId: string, songId: string, scriptTaskId?: string): TaskRow {
    const c = this.deps.castingSoundtrack;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_SOUNDTRACK_NOT_SET_UP);
    const { store } = this.deps;
    const stored = store.getProject(ownerId, songId) ? store.get(songId) : undefined;
    if (!stored) throw new TaskError(404, 'not_found', 'There is no such song.');
    const script = scriptTaskId === undefined ? latestDone(store, ownerId, songId, 'castingScript') : store.getTask(ownerId, scriptTaskId);
    if (!script || script.kind !== 'castingScript' || script.state !== 'done') throw new TaskError(400, 'no_script', 'Write the casting script first.');
    const o = CastingOptionsSchema.parse(script.options);
    const voice = this.soundtrackReady(ownerId, o.avatarId, o.singerName, 'format' in storedCastingScript(script.result));
    if (store.runningTask(ownerId, songId, 'castingSoundtrack')) throw new TaskError(409, 'already_running', 'A casting soundtrack for this song is already being made.');
    const options = CastingSoundtrackOptionsSchema.parse({
      scriptTaskId: script.id,
      ...(voice === null ? {} : { singerVoice: { description: voice.description, seed: voice.seed, referenceText: voice.line } }),
      ...(o.performanceTaskId ? { performanceTaskId: o.performanceTaskId } : {}),
    });
    const id = randomUUID();
    store.insertTask({ id, ownerId, songId, kind: 'castingSoundtrack', input: stored.canonical, startedAt: this.deps.clock(), options });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, 'castingSoundtrack');
    return store.getTask(ownerId, id)!;
  }

  /** Starts rendering the casting video of the owner's song from its latest finished casting soundtrack. */
  startCastingVideo(ownerId: string, songId: string, start: { orientation: unknown; quality: unknown; dancerIds: unknown; rapperId: unknown }): TaskRow {
    const c = this.deps.castingVideo;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_VIDEO_NOT_SET_UP);
    const { store } = this.deps;
    const stored = store.getProject(ownerId, songId) ? store.get(songId) : undefined;
    if (!stored) throw new TaskError(404, 'not_found', 'There is no such song.');
    if (!z.enum(['landscape', 'portrait']).safeParse(start.orientation).success) throw new TaskError(400, 'invalid_orientation', 'Choose the orientation: landscape or portrait.');
    const quality = z.enum(['full', 'preview']).safeParse(start.quality);
    if (!quality.success) throw new TaskError(400, 'invalid_quality', 'Choose the quality: full or preview.');
    const { soundtrack, orientation, dancerIds, rapperId } = this.castingChoice(ownerId, songId, start);
    if (store.runningTask(ownerId, songId, 'castingVideo')) throw new TaskError(409, 'already_running', 'A casting video for this song is already being made.');
    const options = CastingVideoOptionsSchema.parse({ soundtrackTaskId: soundtrack.id, orientation, quality: quality.data, dancerIds, rapperId });
    const id = randomUUID();
    store.insertTask({ id, ownerId, songId, kind: 'castingVideo', input: soundtrack.input, startedAt: this.deps.clock(), options });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId, state: 'running' });
    this.enqueue(ownerId, id, 'castingVideo');
    return store.getTask(ownerId, id)!;
  }

  /** A casting video's choices checked against the owner's latest finished soundtrack (shared by the MP4 task and the
   *  live player): TaskError 400 naming what is wrong. */
  /** The song's title for words written to it: once its naming is over, and never its placeholder ("Dance in A"), which
   *  the writer would sing in the chorus (owner 2026-12-05: "The lyric writer should definitely wait for the song's
   *  real name"). */
  private async namedTitle(ownerId: string, songId: string, params: { readonly genre: string; readonly key: string }): Promise<string> {
    await this.deps.naming?.(ownerId, songId);
    const project = this.deps.store.getProject(ownerId, songId);
    if (!project) throw new Error(`the owner has no project for song ${songId}`);
    const placeholder = defaultTitle(params.genre, params.key);
    if (project.title === placeholder) throw new Error(`the song still has its placeholder title "${placeholder}" (naming it failed): give it a title first`);
    return project.title;
  }

  private castingChoice(
    ownerId: string,
    songId: string,
    start: { orientation: unknown; dancerIds: unknown; rapperId: unknown },
  ): { soundtrack: TaskRow; orientation: 'landscape' | 'portrait'; dancerIds: string[]; rapperId: string | null } {
    const c = this.deps.castingVideo;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_VIDEO_NOT_SET_UP);
    const orientation = this.castingOrientation(start.orientation);
    const soundtrack = latestDone(this.deps.store, ownerId, songId, 'castingSoundtrack');
    if (!soundtrack) throw new TaskError(400, 'no_soundtrack', 'Make the casting soundtrack first.');
    const { singer } = this.castingSinger(ownerId, soundtrackScriptId(soundtrack));
    const performers = this.castingPerformers(ownerId, start, singer.avatarId, parseSong(JSON.parse(soundtrack.input)), storedCastingTimeline(soundtrack.result).songSpans);
    if (!existsSync(this.soundtrackWav(soundtrack.id))) throw new TaskError(400, 'soundtrack_gone', 'The casting soundtrack\'s file is gone: make the soundtrack again.');
    return { soundtrack, orientation, ...performers };
  }

  private castingOrientation(orientation: unknown): 'landscape' | 'portrait' {
    const parsed = z.enum(['landscape', 'portrait']).safeParse(orientation);
    if (!parsed.success) throw new TaskError(400, 'invalid_orientation', 'Choose the orientation: landscape or portrait.');
    return parsed.data;
  }

  /** The chosen dancers and rapper checked against the singer and the performed part of the song (its cut, `songSpans`),
   *  and the judges' people present: TaskError naming what is wrong. */
  private castingPerformers(
    ownerId: string,
    start: { dancerIds: unknown; rapperId: unknown },
    singerAvatarId: string,
    song: Song,
    songSpans: CastingTimeline['songSpans'],
  ): { dancerIds: string[]; rapperId: string | null } {
    const c = this.deps.castingVideo;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_VIDEO_NOT_SET_UP);
    const dancerIds = z.array(z.string().min(1)).max(4).safeParse(start.dancerIds);
    if (!dancerIds.success) throw new TaskError(400, 'invalid_dancers', 'Choose the backing dancers: a list of at most four of your avatars (it may be empty).');
    if (new Set(dancerIds.data).size !== dancerIds.data.length) throw new TaskError(400, 'invalid_dancers', 'A dancer was chosen twice.');
    if (dancerIds.data.includes(singerAvatarId)) throw new TaskError(400, 'invalid_dancers', 'The singer cannot also be a backing dancer.');
    this.castingDancers(ownerId, dancerIds.data);
    const rapperId = z.string().min(1).nullable().safeParse(start.rapperId);
    if (!rapperId.success) throw new TaskError(400, 'invalid_rapper', 'Choose the rapper: one of your avatars, or null for a song without rap.');
    if (rapperId.data !== null) {
      if (rapperId.data === singerAvatarId || dancerIds.data.includes(rapperId.data)) throw new TaskError(400, 'invalid_rapper', 'The rapper cannot also be the singer or a dancer.');
      this.castingDancers(ownerId, [rapperId.data]);
    }
    const rap = performedRap(song, cutOf(songSpans));
    if (rap.length > 0 && rapperId.data === null) throw new TaskError(400, 'needs_rapper', `The song is rapped in ${rap.map((r) => r.name).join(', ')}: choose a rapper.`);
    if (rap.length === 0 && rapperId.data !== null) throw new TaskError(400, 'invalid_rapper', 'The performed part of the song has no rap: choose no rapper.');
    const missing = missingJudgeVrms(c.judgesVrmDir);
    if (missing.length) throw new TaskError(503, 'judge_missing', `The judges' people are missing: ${missing.join(', ')}.`);
    return { dancerIds: dancerIds.data, rapperId: rapperId.data };
  }

  /** The song's casting when it was submitted since the performance is made at submit: its latest casting script and
   *  that script's castingPerformance task. Null for an older casting (its latest script names no performance), which
   *  plays from one soundtrack. */
  private livePerformance(ownerId: string, songId: string): { script: TaskRow; performance: TaskRow } | null {
    const script = this.deps.store
      .listTasks(ownerId, '')
      .filter((t) => t.kind === 'castingScript' && t.songId === songId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    if (!script) return null;
    const performanceTaskId = CastingOptionsSchema.parse(script.options).performanceTaskId;
    if (performanceTaskId === undefined) return null;
    const performance = this.deps.store.getTask(ownerId, performanceTaskId);
    if (!performance || performance.kind !== 'castingPerformance') throw new TaskError(409, 'performance_gone', `The casting's performance (task ${performanceTaskId}) is gone: submit the casting again.`);
    return { script, performance };
  }

  /** A failed task's own message (a failed task always has one). */
  private failedMessage(task: TaskRow): string {
    if (task.message === null) throw new Error(`the ${task.kind} task ${task.id} failed without a message`);
    return task.message;
  }

  /** The live player's casting (docs/superpowers/specs/2026-12-05-realtime-casting-design.md): its files staged once
   *  (reused while the engine input is unchanged) and its manifest.
   *  - A casting submitted since the performance is made at submit (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md):
   *    once its performance task is done, the judges-pending scene with the performance piece as its sound and the hold
   *    piece beside it ({state: 'pending'} while the performance is made; TaskError 409 with its message when it failed).
   *    The judges' part comes later (liveJudges).
   *  - An older casting: the latest finished soundtrack, whole (TaskError 404 when there is none). */
  async liveCasting(ownerId: string, songId: string, start: { orientation: unknown; dancerIds: unknown; rapperId: unknown }): Promise<LiveCastingManifest | { state: 'pending' }> {
    const c = this.deps.castingVideo;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_VIDEO_NOT_SET_UP);
    if (!this.deps.store.getProject(ownerId, songId)) throw new TaskError(404, 'not_found', 'There is no such song.');
    const live = this.livePerformance(ownerId, songId);
    if (live) {
      const { performance } = live;
      if (performance.state === 'running') return { state: 'pending' };
      if (performance.state === 'failed') throw new TaskError(409, 'performance_failed', this.failedMessage(performance));
      if (performance.state !== 'done') throw new Error(`casting performance ${performance.id} is ${performance.state}, which a casting performance never is`);
      const orientation = this.castingOrientation(start.orientation);
      const scriptTaskId = CastingPerformanceOptionsSchema.parse(performance.options).scriptTaskId;
      const { singer } = this.castingSinger(ownerId, scriptTaskId);
      const timeline = pendingTimelineOf(performance);
      const { dancerIds, rapperId } = this.castingPerformers(ownerId, start, singer.avatarId, parseSong(JSON.parse(performance.input)), timeline.songSpans);
      for (const f of Object.values(PERFORMANCE_FILES)) {
        if (!existsSync(this.performanceFile(performance.id, f))) throw new TaskError(400, 'performance_gone', `The casting performance's file ${f} is gone: submit the casting again.`);
      }
      const hold = this.performanceFile(performance.id, PERFORMANCE_FILES.hold);
      const piece = this.performanceFile(performance.id, PERFORMANCE_FILES.piece);
      return this.stageLive(ownerId, songId, { made: ['performance', performance.id], orientation, dancerIds, rapperId, singerAvatarId: singer.avatarId }, () => this.pendingCastingVideoInputFor(ownerId, performance.id, dancerIds, rapperId), {
        audio: { name: PERFORMANCE_PIECE, encode: (out) => encodeMp3(c.ffmpegBin, piece, out) },
        hold: { encode: (out) => encodeMp3(c.ffmpegBin, hold, out), loopFromSeconds: holdLoopFromSeconds(timeline) },
      });
    }
    if (!latestDone(this.deps.store, ownerId, songId, 'castingSoundtrack')) throw new TaskError(404, 'not_found', 'No casting soundtrack has been made for this song yet.');
    const { soundtrack, orientation, dancerIds, rapperId } = this.castingChoice(ownerId, songId, start);
    const { singer } = this.castingSinger(ownerId, soundtrackScriptId(soundtrack));
    const wav = this.soundtrackWav(soundtrack.id);
    return this.stageLive(ownerId, songId, { made: ['soundtrack', soundtrack.id], orientation, dancerIds, rapperId, singerAvatarId: singer.avatarId }, () => this.castingVideoInputFor(ownerId, soundtrack.id, dancerIds, rapperId), {
      audio: { name: SOUNDTRACK, encode: (out) => encodeMp3(c.ffmpegBin, wav, out) },
    });
  }

  /** Stages a live casting made from `made` (its kind and task) with these choices, and gives its manifest. Measuring
   *  the engine input (`inputOf`) takes seconds (the soundtrack's and the takes' levels): a casting asked for again with
   *  nothing changed (the same task and choices, the people's avatars and files unchanged) is answered from memory. */
  private async stageLive(
    ownerId: string,
    songId: string,
    choice: { made: readonly [string, string]; orientation: 'landscape' | 'portrait'; dancerIds: readonly string[]; rapperId: string | null; singerAvatarId: string },
    inputOf: () => CastingVideoInput,
    sound: Pick<Parameters<typeof stageLiveCasting>[0], 'audio' | 'hold'>,
  ): Promise<LiveCastingManifest> {
    const c = this.deps.castingVideo;
    if (!c) throw new TaskError(503, 'no_casting', CASTING_VIDEO_NOT_SET_UP);
    const { orientation, dancerIds, rapperId } = choice;
    const stamp = (path: string) => (existsSync(path) ? statSync(path).mtimeMs : 'none');
    const people = [choice.singerAvatarId, ...dancerIds, ...(rapperId === null ? [] : [rapperId])].map((id) => [id, c.avatars.get(ownerId, id)?.updatedAt, stamp(c.avatars.vrmPath(ownerId, id))]);
    const memoKey = JSON.stringify([ownerId, ...choice.made, orientation, dancerIds, rapperId, ENGINE_KEY, people, JUDGE_IDS.map((j) => stamp(judgeVrmPath(c.judgesVrmDir, j)))]);
    const known = this.liveManifests.get(memoKey);
    if (known) return known;
    const input = inputOf();
    // The engine's own folder names its commit (a git dependency); the people's VRM files can be rebuilt in place.
    const vrms = [input.singer.vrm, ...input.judges.map((j) => j.vrm), ...input.dancers.map((d) => d.vrm), input.rapper?.vrm].filter((v): v is string => v !== undefined);
    const salt = [ENGINE_KEY, ...vrms.map((f) => `${f}@${statSync(f).mtimeMs}`)].join('\n');
    const key = liveCastingKey(input, orientation, salt);
    const { width, height } = LAYOUTS[orientation];
    const manifest = await stageLiveCasting({
      dir: this.liveCastingDir(ownerId, key),
      sharedDir: this.liveSharedDir(ENGINE_KEY),
      // Every file of the scene is staged, the judges' people and clips included (the engine stages them whatever the
      // timeline's lines), so a judges' part arriving later needs no new files.
      stage: (plan, dir) => c.stageLiveFiles(plan, dir),
      optimize: (file) => c.optimizeForBrowser(file, join(resolve(c.filesDir), 'live', 'optimized'), c.ffmpegBin),
      plan: () => c.planCastingVideo({ input, orientation, packsDir: c.packsDir, clipsDir: c.clipsDir, assetsDir: c.assetsDir, danceClipsDir: c.danceClipsDir, crowdSprites: true }),
      ...sound,
      manifest: { key, width, height, durationSeconds: input.timeline.durationSeconds, filesBase: `/api/songs/${songId}/casting/live/${key}/files/`, sharedBase: `/api/live-files/${ENGINE_KEY}/` },
    });
    this.liveManifests.set(memoKey, manifest);
    return manifest;
  }

  /** The judges' part of a casting submitted since the performance is made at submit, for the live player: its final
   *  timeline (the engine's schema, without the soundtrack's music picks), the judges' piece as an MP3 and where it
   *  starts in the show (the judges segment's start), and the late judges' piece (from the first line, the verdict music at
   *  its level, no applause: the player hands the hold over to it when the judges came late) and where it starts (the
   *  first line); {state: 'pending'} while the script or the soundtrack is being
   *  made; {state: 'failed'} with the task's own message when one failed (or the soundtrack could not start). TaskError
   *  404 for a song without such a casting. */
  liveJudges(
    ownerId: string,
    songId: string,
  ): { timeline: unknown; verdict: Pick<CastingVideoInput, 'outcome' | 'votes'>; audioUrl: string; startSeconds: number; lateAudioUrl: string; lateStartSeconds: number; soundtrackUrl: string } | { state: 'pending' } | { state: 'failed'; message: string } {
    if (!this.deps.store.getProject(ownerId, songId)) throw new TaskError(404, 'not_found', 'There is no such song.');
    const live = this.livePerformance(ownerId, songId);
    if (!live) throw new TaskError(404, 'not_found', "This song's casting has no judges' part of its own: it plays from one soundtrack.");
    const { script } = live;
    const soundtrack = this.deps.store
      .listTasks(ownerId, '')
      .filter((t) => t.kind === 'castingSoundtrack' && soundtrackScriptId(t) === script.id)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    if (soundtrack) {
      if (soundtrack.state === 'running') return { state: 'pending' };
      if (soundtrack.state === 'failed') return { state: 'failed', message: this.failedMessage(soundtrack) };
      if (soundtrack.state !== 'done') throw new Error(`casting soundtrack ${soundtrack.id} is ${soundtrack.state}, which a casting soundtrack never is`);
      if (typeof soundtrack.result !== 'object' || soundtrack.result === null) throw new Error(`casting soundtrack ${soundtrack.id} is done but has no timeline`);
      const { music: _music, ...stored } = soundtrack.result as Record<string, unknown>;
      const timeline = CastingTimelineSchema.parse(stored);
      if (timeline.format !== 'stage' || timeline.judgesPending) throw new Error(`casting soundtrack ${soundtrack.id} has no final stage timeline`);
      const judges = timeline.segments.find((x) => x.kind === 'judges');
      if (!judges) throw new Error(`casting soundtrack ${soundtrack.id}'s timeline has no judges segment`);
      this.liveJudgesFile(ownerId, songId, soundtrack.id, JUDGES_PIECE_MP3);
      this.liveJudgesFile(ownerId, songId, soundtrack.id, LATE_JUDGES_PIECE_MP3);
      this.liveJudgesFile(ownerId, songId, soundtrack.id, CASTING_WAV);
      const base = `/api/songs/${songId}/casting/live/judges/${soundtrack.id}`;
      // The verdict the script was written with (the judges-pending scene had none to show).
      const { outcome, votes } = storedCastingScript(script.result);
      return {
        timeline,
        verdict: { outcome, votes },
        audioUrl: `${base}/${JUDGES_PIECE_MP3}`,
        startSeconds: judges.startSeconds,
        lateAudioUrl: `${base}/${LATE_JUDGES_PIECE_MP3}`,
        lateStartSeconds: lateJudgesFromSeconds(timeline),
        soundtrackUrl: `${base}/${CASTING_WAV}`,
      };
    }
    if (script.state === 'running') return { state: 'pending' };
    if (script.state === 'failed') return { state: 'failed', message: this.failedMessage(script) };
    if (script.state === 'done' && script.message?.startsWith(CASTING_SOUNDTRACK_NOT_STARTED)) return { state: 'failed', message: script.message };
    throw new Error(`casting script ${script.id} is ${script.state} and its soundtrack should have started, but there is none`);
  }

  /** A judges' part's file (`name`: the judges' piece's MP3, the late one's, or the whole soundtrack's WAV) of the owner's
   *  soundtrack task `taskId` on the song (TaskError 404 for another song's task, another file, or a task without it). */
  liveJudgesFile(ownerId: string, songId: string, taskId: string, name: string): string {
    if (!JUDGES_FILES.has(name)) throw new TaskError(404, 'not_found', `A casting's judges' part has no file ${name}.`);
    const t = this.deps.store.getTask(ownerId, taskId);
    if (!t || t.kind !== 'castingSoundtrack' || t.songId !== songId) throw new TaskError(404, 'not_found', "There is no such casting's judges' part.");
    const file = this.soundtrackFile(taskId, name);
    if (!existsSync(file)) throw new TaskError(404, 'no_file', `The casting soundtrack ${taskId} has no ${name}.`);
    return file;
  }

  /** Live castings' manifests by what they were made from (liveCasting). */
  private readonly liveManifests = new Map<string, LiveCastingManifest>();

  /** The folder shared by every owner's live castings staged by one engine (its key). */
  liveSharedDir(engineKey: string): string {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    if (!/^[0-9a-f]{16}$/u.test(engineKey)) throw new TaskError(400, 'invalid_key', 'That is not a live files key.');
    return join(resolve(c.filesDir), 'live', 'shared', engineKey);
  }

  /** Where a live casting's files are staged: per owner (a hash of the id), per key. */
  liveCastingDir(ownerId: string, key: string): string {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    if (!/^[0-9a-f]{16}$/u.test(key)) throw new TaskError(400, 'invalid_key', 'That is not a live casting key.');
    return join(resolve(c.filesDir), 'live', createHash('sha256').update(ownerId).digest('hex').slice(0, 16), key);
  }

  /** A casting soundtrack's mixed WAV (soundtracks keep their files in the same task files folder as videos). */
  private soundtrackWav(soundtrackTaskId: string): string {
    return this.soundtrackFile(soundtrackTaskId, 'casting.wav');
  }

  /** A casting soundtrack's file. */
  private soundtrackFile(soundtrackTaskId: string, name: string): string {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    return join(resolve(c.filesDir), soundtrackTaskId, 'soundtrack', name);
  }

  /** A castingPerformance task's file (PERFORMANCE_FILES; in the same task files folder as videos). */
  private performanceFile(performanceTaskId: string, name: string): string {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    return join(resolve(c.filesDir), performanceTaskId, CASTING_PERFORMANCE_STAGE, name);
  }

  /** The singer of a casting: the avatar its script (`scriptTaskId`, written or still being written) was made for, with
   *  the script's options (the singer's name, the title and the outcome). TaskError 400 avatar_gone when the avatar was
   *  deleted, or its person is. */
  private castingSinger(ownerId: string, scriptTaskId: string): { scriptTask: TaskRow; script: z.infer<typeof CastingOptionsSchema>; singer: Parameters<typeof castingVideoInput>[0]['singer'] } {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    const scriptTask = this.deps.store.getTask(ownerId, scriptTaskId);
    if (!scriptTask) throw new TaskError(400, 'script_gone', 'The casting script this soundtrack was made from is gone: write it again.');
    const o = CastingOptionsSchema.parse(scriptTask.options);
    const avatar = c.avatars.get(ownerId, o.avatarId);
    if (!avatar) throw new TaskError(400, 'avatar_gone', `The avatar "${o.avatarName}" the casting was made for is gone: write the script again with another avatar.`);
    if (avatar.style === 'anime') return { scriptTask, script: o, singer: { avatarId: avatar.id, name: o.singerName, recipe: avatar.recipe } };
    const vrm = c.avatars.vrmPath(ownerId, avatar.id);
    if (!existsSync(vrm)) throw new TaskError(400, 'avatar_gone', `The avatar "${avatar.name}" has no built person (${vrm}): build it again.`);
    return { scriptTask, script: o, singer: { avatarId: avatar.id, name: o.singerName, vrm } };
  }

  /** The owner's avatars by id as the video's backing dancers (TaskError 400 unknown_avatar for one they do not have,
   *  or a realistic one whose person is missing). */
  private castingDancers(ownerId: string, ids: readonly string[]): Parameters<typeof castingVideoInput>[0]['dancers'][number][] {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    return ids.map((id) => {
      const a = c.avatars.get(ownerId, id);
      if (!a) throw new TaskError(400, 'unknown_avatar', `You have no avatar "${id}" to dance.`);
      if (a.style === 'anime') return { avatarId: a.id, name: a.name, recipe: a.recipe };
      const vrm = c.avatars.vrmPath(ownerId, a.id);
      if (!existsSync(vrm)) throw new TaskError(400, 'unknown_avatar', `The avatar "${a.name}" has no built person (${vrm}): build it again.`);
      return { avatarId: a.id, name: a.name, vrm };
    });
  }

  /** The video engine's input for the owner's casting soundtrack task (the soundtrack's levels measured here), with the
   *  owner's avatars `dancerIds` dancing behind the singer during the performance. */
  castingVideoInputFor(ownerId: string, soundtrackTaskId: string, dancerIds: readonly string[], rapperId: string | null): CastingVideoInput {
    const soundtrack = this.deps.store.getTask(ownerId, soundtrackTaskId);
    if (!soundtrack || soundtrack.kind !== 'castingSoundtrack' || soundtrack.state !== 'done') {
      throw new Error(`the casting soundtrack ${soundtrackTaskId} is gone or not finished: make the soundtrack again`);
    }
    const { scriptTask, script, singer } = this.castingSinger(ownerId, soundtrackScriptId(soundtrack));
    const { votes, outcome } = storedCastingScript(scriptTask.result);
    const wav = this.soundtrackWav(soundtrack.id);
    if (!existsSync(wav)) throw new Error(`the casting soundtrack's file is gone (${wav}): make the soundtrack again`);
    return this.videoInputOf(ownerId, { timeline: storedCastingTimeline(soundtrack.result), song: parseSong(JSON.parse(soundtrack.input)), script, outcome, votes, singer, audio: wav, dancerIds, rapperId });
  }

  /** The video engine's input for the live player's judges-pending scene of the owner's castingPerformance task: the
   *  pending timeline, and as its audio the performance and the hold end to end (PERFORMANCE_FILES.pending: as long as
   *  the pending timeline, which the engine requires; the player itself plays the two pieces' MP3s). The votes are the
   *  ones drawn at submit (verdictVotes of the outcome: the script writes the same). */
  pendingCastingVideoInputFor(ownerId: string, performanceTaskId: string, dancerIds: readonly string[], rapperId: string | null): CastingVideoInput {
    const performance = this.deps.store.getTask(ownerId, performanceTaskId);
    if (!performance || performance.kind !== 'castingPerformance' || performance.state !== 'done') {
      throw new Error(`the casting performance ${performanceTaskId} is gone or not finished: submit the casting again`);
    }
    const { script, singer } = this.castingSinger(ownerId, CastingPerformanceOptionsSchema.parse(performance.options).scriptTaskId);
    const audio = this.performanceFile(performance.id, PERFORMANCE_FILES.pending);
    if (!existsSync(audio)) throw new Error(`the casting performance's file is gone (${audio}): submit the casting again`);
    // The judges-pending scene has no verdicts: its votes are never shown, and a judged casting's are not decided yet.
    return this.videoInputOf(ownerId, { timeline: pendingTimelineOf(performance), song: parseSong(JSON.parse(performance.input)), script, ...PENDING_VERDICT, singer, audio, dancerIds, rapperId });
  }

  /** The engine's input from a casting's timeline and audio (its levels and the voices' measured here). */
  private videoInputOf(
    ownerId: string,
    a: {
      timeline: CastingTimeline | PendingStageTimeline;
      song: Song;
      script: z.infer<typeof CastingOptionsSchema>;
      outcome: CastingVideoInput['outcome'];
      votes: CastingVideoInput['votes'];
      singer: Parameters<typeof castingVideoInput>[0]['singer'];
      audio: string;
      dancerIds: readonly string[];
      rapperId: string | null;
    },
  ): CastingVideoInput {
    const c = this.deps.castingVideo;
    if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
    const { timeline, song } = a;
    // The voices are measured in song time and heard through the cut (performance time), the fade included.
    const cut = cutOf(timeline.songSpans);
    const seconds = timeline.performance.songToSeconds + timeline.performance.fadeSeconds;
    const toSeconds = toSong(cut, seconds) + timeline.binSeconds;
    const measure = (isVoice: typeof isLeadTake) => cutLevels(cut, takeLevels(song, isVoice, { takesDir: c.vocalTakesDir, ffmpegBin: c.ffmpegBin, binSeconds: timeline.binSeconds, toSeconds }), timeline.binSeconds, seconds);
    return castingVideoInput({
      timeline,
      song,
      title: a.script.title,
      // The casting's artist is its singer (the narrator and the judges call them by this name).
      artist: a.script.singerName,
      outcome: a.outcome,
      votes: a.votes,
      soundtrack: { path: a.audio, seconds: wavSeconds(a.audio), levels: wavLevels(a.audio, timeline.binSeconds) },
      singer: a.singer,
      dancers: this.castingDancers(ownerId, a.dancerIds),
      rapper: a.rapperId === null ? null : this.castingDancers(ownerId, [a.rapperId])[0]!,
      judgesVrmDir: c.judgesVrmDir,
      voices: { singer: measure(isLeadTake), rapper: measure(isRapTake) },
    });
  }

  private checkNoSpeakingVoiceRunning(ownerId: string, singerId: string): void {
    // A speakingVoice task, or Add a singer (whose last steps make the new singer's voice), for this singer.
    const running = this.deps.store
      .listRunningTasks()
      .some(
        (t) =>
          t.ownerId === ownerId &&
          ((t.kind === 'speakingVoice' && SpeakingVoiceOptionsSchema.parse(t.options).singerId === singerId) ||
            (t.kind === 'addSinger' && AddSingerOptionsSchema.parse(t.options).singerId === singerId)),
      );
    if (running) throw new TaskError(409, 'already_running', 'A speaking voice is being made for this singer already.');
  }

  /** Why a task of this kind cannot start on the owner's song now (a TaskError), checked on start and on retry. */
  private checkCanStart(ownerId: string, songId: string, kind: TaskKind, song: Song, o: StartOptions): void {
    const { store } = this.deps;
    const { transcribe: options, ace } = o;
    if (!store.getProject(ownerId, songId)) throw new TaskError(404, 'not_found', 'There is no such song.');
    if (kind === 'aceLayer') {
      if (!ace) throw new Error('checkCanStart: an ACE layer task without its options');
      if (!this.deps.ace) {
        throw new TaskError(503, 'no_ace_service', 'AI tracks are not set up: the brain needs ACE_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
      }
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_layering', 'An AI track is already being made for this song.');
      try {
        coveredSections(song, ace.range, ace.sectionKinds, ace.sections);
        keyScale(song.key);
      } catch (err) {
        if (err instanceof TaskError) throw err;
        throw new TaskError(422, 'cannot_layer', err instanceof Error ? err.message : String(err));
      }
    }
    if (kind === 'writeLyrics') {
      if (this.isSinging(ownerId, songId)) throw new TaskError(409, 'already_singing', ALREADY_SINGING);
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_running', 'The lyrics of this song are already being written.');
      if (!this.deps.lyricModel) throw new TaskError(503, 'no_lyric_model', 'Lyrics cannot be written: the brain has no language model (ASSISTANT_LLM_URL).');
      if (!vocalMelodyShown(song)) throw new TaskError(422, 'no_melody', 'Write a melody first.');
      if (o.lyrics) {
        // a section type (every section of it) or a verse's own name (that verse only)
        const sung = new Set(lyricsFirstParts(generatorParams(song)).flatMap((p) => [p.type, p.part]));
        const unknown = (o.lyrics.types ?? []).filter((t) => !sung.has(t));
        if (unknown.length) throw new TaskError(400, 'unknown_section', `The song has no sung ${unknown.join(', ')} section.`);
      }
    }
    if (kind === 'sing') {
      // A lines re-sing asked for while another is open waits for it (owner 2026-12-12: queue re-sings): startJob.
      const waits = o.sing?.lines !== undefined && this.singMustWait(ownerId, songId, undefined);
      const open = store.activeTask(ownerId, songId, kind);
      if (!waits && open?.state === 'ready') throw new TaskError(409, 'already_singing', SING_WAITING);
      if (!waits && open) throw new TaskError(409, 'already_singing', ALREADY_SINGING);
      if (store.runningTask(ownerId, songId, 'transcribe')) throw new TaskError(409, 'already_transcribing', ALREADY_TRANSCRIBING);
      if (store.runningTask(ownerId, songId, 'writeLyrics')) throw new TaskError(409, 'already_writing_lyrics', ALREADY_WRITING_LYRICS);
      // Applying a lines re-sing starts a vocal effects run on the re-sung lines, which a vocal effects run still running
      // or waiting to be applied would refuse after the takes went in: refuse the re-sing up front instead.
      if (!waits && o.sing?.lines !== undefined && store.activeTask(ownerId, songId, 'vocalFx')) {
        throw new TaskError(409, 'vocal_fx_open', 'Apply the vocal effects run first, then re-sing');
      }
      if (!this.deps.sing) {
        throw new TaskError(503, 'no_vocals_service', 'Sing is not set up: the brain needs VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
      }
      // Before the plan, which would refuse the wordless notes as "write lyrics first": the words are written, the played
      // notes have not taken them (all of them, or the spare notes Refit lyrics left without a syllable).
      const unworded = playedNotesWithoutWords(song, o.sing?.sections)[0];
      if (unworded !== undefined && unworded.without === unworded.notes) {
        throw new TaskError(400, 'refit_lyrics_first', `Press Refit lyrics first: the melody you played in ${unworded.section} has no words yet.`);
      }
      if (unworded !== undefined) {
        const one = unworded.without === 1;
        throw new TaskError(400, 'played_notes_without_words', `${unworded.without} ${one ? 'note' : 'notes'} you played in ${unworded.section} ${one ? 'has' : 'have'} no words: type words on ${one ? 'it' : 'them'}, or play fewer notes.`);
      }
      try {
        if (o.sing?.lines !== undefined) planLines(song, o.sing.lines, o.sing.singerId);
        else planSinging(song, o.sing?.sections);
      } catch (err) {
        if (err instanceof LinesRefusal) throw new TaskError(409, err.code, err.message);
        if (err instanceof SingError) throw new TaskError(422, 'cannot_sing', err.message);
        throw err;
      }
    }
    if (kind === 'writeRapLyrics') {
      const r = o.rapLyrics;
      if (!r) throw new Error('checkCanStart: a write rap lyrics task without its options');
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_running', "The rap's lyrics of this song are already being written.");
      if (!this.deps.lyricModel) throw new TaskError(503, 'no_lyric_model', "The rap's lyrics cannot be written: the brain has no language model (ASSISTANT_LLM_URL).");
      const unknown = r.sections.filter((n) => !song.songStructure.some((s) => s.name === n));
      if (unknown.length) throw new TaskError(400, 'unknown_section', `The song has no section ${unknown.map((n) => `"${n}"`).join(', ')}.`);
    }
    if (kind === 'vocalFx') {
      if (!this.deps.sing) throw new TaskError(503, 'no_vocals_service', VOCAL_FX_NOT_SET_UP);
      // a run on placed moments asks no language model (a run within lines does)
      if ((!o.vocalFx || o.vocalFx.within !== undefined) && !this.deps.lyricModel) throw new TaskError(503, 'no_lyric_model', 'Add vocal FX cannot read the lyrics: the brain has no language model (ASSISTANT_LLM_URL).');
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_running', 'Vocal effects are already being added to this song.');
      if (playingLeadTakes(song).size === 0) throw new TaskError(400, 'no_takes', NO_TAKES);
      if (o.vocalFx?.place !== undefined) {
        const problem = placeInputProblem(song, o.vocalFx.place);
        if (problem !== null) throw new TaskError(400, 'invalid_place', problem);
      }
    }
    if (kind === 'adlibs') {
      if (!this.deps.sing) throw new TaskError(503, 'no_vocals_service', 'Sing ad-libs is not set up: the brain needs VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
      const settings = adlibsOf(song);
      if (settings === undefined) throw new TaskError(400, 'no_adlibs', 'The song has no ad-libs: write them first (Add ad-libs).');
      try {
        adlibSections(song);
      } catch (err) {
        throw new TaskError(400, 'no_adlibs', err instanceof Error ? err.message : String(err));
      }
      try {
        this.deps.sing.singerVoice(ownerId, settings.singerId);
      } catch (err) {
        throw new TaskError(400, 'unknown_singer', err instanceof Error ? err.message : String(err));
      }
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_running', 'The ad-libs of this song are already being sung.');
    }
    if (kind === 'cleanTrack') {
      const o3 = o.cleanTrack;
      if (!o3) throw new Error('checkCanStart: a clean track task without its options');
      const t = this.deps.transcribe;
      if (!t?.filesDir || !t.takesDir) throw new TaskError(503, 'no_task_files', 'Cleaning up a track needs BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
      if (!t.client) throw new TaskError(503, 'no_vocals_service', 'Cleaning up a track needs the vocals service: the brain needs VOCALS_SERVICE_URL.');
      if (!userAudioTracks(song).some((a) => a.attachedTo.instrument === o3.track)) throw new TaskError(400, 'unknown_track', `The song has no uploaded track "${o3.track}".`);
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_running', 'A track of this song is being cleaned up already.');
    }
    if (kind === 'transcribeTrack') {
      const o2 = o.transcribeTrack;
      if (!o2) throw new Error('checkCanStart: a transcribe track task without its options');
      const t = this.deps.transcribe;
      if (!t?.filesDir || !t.takesDir) throw new TaskError(503, 'no_task_files', 'Transcribing an uploaded vocal needs BRAIN_TASK_FILES_DIR and BRAIN_VOCAL_TAKES_DIR.');
      if (!t.humServiceUrl) throw new TaskError(503, 'no_hum_service', 'Transcribing an uploaded vocal needs the hum service: the brain needs HUM_SERVICE_URL.');
      const upload = userAudioTracks(song).find((a) => a.attachedTo.instrument === o2.track);
      if (!upload) throw new TaskError(400, 'unknown_track', `The song has no uploaded track "${o2.track}".`);
      if (upload.attachedTo.group !== 'vocals') throw new TaskError(400, 'not_vocals', `"${o2.track}" is not in the Vocals group: only vocals are transcribed.`);
    }
    if (kind === 'transcribe') {
      if (!options) throw new Error('checkCanStart: a transcribe task without its options');
      if (this.isSinging(ownerId, songId)) throw new TaskError(409, 'already_singing', ALREADY_SINGING);
      if (store.activeTask(ownerId, songId, kind)) throw new TaskError(409, 'already_transcribing', ALREADY_TRANSCRIBING);
      const t = this.deps.transcribe;
      if (!t?.filesDir) throw new TaskError(503, 'no_task_files', 'Transcribe melody is not set up: the brain needs BRAIN_TASK_FILES_DIR.');
      if (!vocalMelodyShown(song)) throw new TaskError(422, 'no_melody', 'Write a melody first.');
      if (o.lyrics) {
        const sung = new Set(lyricsFirstParts(generatorParams(song)).map((p) => p.type));
        const unknown = (o.lyrics.types ?? []).filter((t) => !sung.has(t));
        if (unknown.length) throw new TaskError(400, 'unknown_section', `The song has no sung ${unknown.join(', ')} section.`);
      }
      if (!sungSections(song).some((s) => s.name === options.segment)) {
        throw new TaskError(400, 'unknown_section', `The song has no sung section "${options.segment}".`);
      }
      try {
        checkSectionsGenerated(song, [options.segment]);
      } catch (err) {
        if (err instanceof SingError) throw new TaskError(422, 'section_not_generated', err.message);
        throw err;
      }
      const needs = transcribeNeeds(song, options);
      if (needs.vocals && !t.client) {
        throw new TaskError(503, 'no_vocals_service', 'Transcribing this recording needs the vocals service: the brain needs VOCALS_SERVICE_URL.');
      }
      if (needs.hum && !t.humServiceUrl) {
        throw new TaskError(503, 'no_hum_service', 'Transcribing a section without written lyrics needs the hum service: the brain needs HUM_SERVICE_URL.');
      }
    }
  }

  /** Starts a failed task again, from the same song (with the same checks as a start). */
  retry(ownerId: string, id: string): TaskRow {
    const { store } = this.deps;
    const task = store.getTask(ownerId, id);
    if (!task) throw new TaskError(404, 'not_found', 'There is no such task.');
    if (task.state !== 'failed') throw new TaskError(409, 'not_failed', 'Only a failed task can be started again.');
    if (task.kind === 'sing' && task.message === SONG_CHANGED) throw new TaskError(409, 'song_changed', RETRY_SONG_CHANGED);
    if (task.kind === 'transcribe' && task.message === TRANSCRIBE_CHANGED) throw new TaskError(409, 'song_changed', RETRY_TRANSCRIBE_CHANGED);
    if (task.kind === 'vocalFx' && task.message === VOCAL_FX_CHANGED) throw new TaskError(409, 'song_changed', RETRY_VOCAL_FX_CHANGED);
    if (task.kind === 'speakingVoice') {
      const sv = this.deps.speakingVoice;
      if (!sv) throw new TaskError(503, 'no_speech_service', SPEAKING_NOT_SET_UP);
      const o = SpeakingVoiceOptionsSchema.parse(task.options);
      try {
        sv.findSinger(ownerId, o.singerId);
      } catch (err) {
        throw new TaskError(409, 'singer_gone', err instanceof Error ? err.message : String(err));
      }
      this.checkNoSpeakingVoiceRunning(ownerId, o.singerId);
    } else if (task.kind === 'castingSoundtrack' || task.kind === 'castingPerformance') {
      if (!this.deps.castingSoundtrack) throw new TaskError(503, 'no_casting', CASTING_SOUNDTRACK_NOT_SET_UP);
    } else if (task.kind === 'castingScript') {
      if (!this.deps.casting) throw new TaskError(503, 'no_casting', CASTING_NOT_SET_UP);
    } else if (task.kind === 'musicVideoShotList' || task.kind === 'musicVideoRender') {
      if (!this.deps.musicVideo) throw new TaskError(503, 'no_music_video', MUSIC_VIDEO_NOT_SET_UP);
    } else if (task.kind === 'castingVideo') {
      if (!this.deps.castingVideo) throw new TaskError(503, 'no_casting', CASTING_VIDEO_NOT_SET_UP);
    } else if (task.kind === 'avatarBuild') {
      if (!this.deps.avatarBuild) throw new TaskError(503, 'no_avatar_builder', AVATAR_BUILD_NOT_SET_UP);
    } else if (task.kind === 'aiSong') {
      if (!this.deps.aiSong || !this.deps.lyricModel) throw new TaskError(503, 'no_ai_songwriter', AI_SONG_NOT_SET_UP);
    } else if (task.kind === 'addSinger') {
      const a = this.deps.addSinger;
      if (!a) throw new TaskError(503, 'no_singer_service', ADD_SINGER_NOT_SET_UP);
      const o = AddSingerOptionsSchema.parse(task.options);
      if (!existsSync(join(a.singers.dir(ownerId, o.singerId), o.upload))) throw new TaskError(409, 'upload_gone', 'The uploaded recording is gone: add the singer again.');
    } else this.checkCanStart(
      ownerId,
      songIdOf(task),
      task.kind,
      parseSong(JSON.parse(task.input)),
      {
        ...(task.kind === 'transcribe' ? { transcribe: TranscribeOptionsSchema.parse(task.options) } : {}),
        ...(task.kind === 'aceLayer' ? { ace: AceLayerOptionsSchema.parse(task.options) } : {}),
        ...(task.kind === 'transcribeTrack' ? { transcribeTrack: TranscribeTrackOptionsSchema.parse(task.options) } : {}),
        ...(task.kind === 'cleanTrack' ? { cleanTrack: CleanTrackOptionsSchema.parse(task.options) } : {}),
        ...(task.kind === 'sing' ? { sing: singOptionsOf(task) } : {}),
        ...(task.kind === 'writeRapLyrics' ? { rapLyrics: WriteRapLyricsOptionsSchema.parse(task.options) } : {}),
        // a run on placed moments (its options) asks no language model and checks its moments again
        ...(task.kind === 'vocalFx' && task.options !== null && task.options !== undefined ? { vocalFx: VocalFxOptionsSchema.parse(task.options) } : {}),
      },
    );
    store.setTaskSteps(id, []);
    store.setTaskJobs(id, null);
    store.setTaskState(id, { state: 'running', result: null, message: null, finishedAt: null, startedAt: this.deps.clock() });
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: task.songId, state: 'running' });
    this.enqueue(ownerId, id, task.kind);
    return store.getTask(ownerId, id)!;
  }

  /** Puts a ready result into the project's song and saves it as a new version: the saved song's id. */
  apply(ownerId: string, id: string): { task: TaskRow; songId: string } {
    const { store, hash, clock } = this.deps;
    const task = store.getTask(ownerId, id);
    if (!task) throw new TaskError(404, 'not_found', 'There is no such task.');
    if (task.state !== 'ready') throw new TaskError(409, 'not_ready', `The task is ${task.state}, not ready.`);
    const songId = songIdOf(task);
    const current = store.get(songId);
    if (!current || !store.getProject(ownerId, songId)) {
      store.deleteTask(id);
      throw new TaskError(404, 'song_deleted', 'The song was deleted.');
    }
    let song: Song;
    try {
      song = resultInto(task, current.song);
    } catch (err) {
      // A result that cannot go into the song as it is now fails, with the reason: left ready it would wait forever and
      // keep the song from being sung again (owner 2026-12-12, If I was boss: a re-sing under a vocal effect whose words
      // were changed since stayed ready, and every Sing after it answered "Already singing").
      const message = err instanceof Error ? err.message : String(err);
      store.setTaskState(id, { state: 'failed', result: null, message, finishedAt: clock() });
      this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: task.songId, state: 'failed' });
      this.startWaiting(ownerId, songId);
      if (err instanceof SongChangedError) throw new TaskError(409, 'song_changed', message);
      throw new TaskError(409, 'cannot_apply', message);
    }
    // A sung Dance, Bright Pop or Latin song gets its vocal effects at once (owner 2026-12-05): Add vocal FX starts on
    // the new version below. What it needs is checked first, so the takes do not go in without them.
    // A lines re-sing renders the effects of its sections again from the new takes (effectsAfterResing); the genres
    // whose effects are added at once then choose new ones on the re-sung lines only (a run `within` them: every other
    // effect stays as it is), after that run is applied, or at once when there is nothing to render again.
    const resung = task.kind === 'sing' ? SingResultSchema.parse(task.result).resung : undefined;
    const autoVocalFx = task.kind === 'sing' && resung === undefined && producedVocals(song.genre);
    const vocalFxAgain = resung !== undefined ? effectsAfterResing(song, resung).place : [];
    if (resung !== undefined && vocalFxAgain.length > 0 && !this.deps.sing) throw new TaskError(503, 'no_vocals_service', VOCAL_FX_NOT_SET_UP);
    const afterResing = task.kind === 'vocalFx' && task.options !== null && task.options !== undefined ? VocalFxOptionsSchema.parse(task.options).afterResing : undefined;
    const chooseWithin = producedVocals(song.genre) ? (afterResing ?? (resung !== undefined && vocalFxAgain.length === 0 ? resung : undefined)) : undefined;
    if (chooseWithin !== undefined && !this.deps.lyricModel) {
      throw new TaskError(503, 'no_lyric_model', 'The effects cannot go in: Dance, Bright Pop, Latin and Schlager songs get their vocal effects chosen again after a re-sing, and Add vocal FX needs the brain\'s language model (ASSISTANT_LLM_URL).');
    }
    if (autoVocalFx && !this.deps.lyricModel) throw new TaskError(503, 'no_lyric_model', 'The sung takes cannot go in: Dance, Bright Pop, Latin and Schlager songs get their vocal effects at once, and Add vocal FX needs the brain\'s language model (ASSISTANT_LLM_URL).');
    const canonical = canonicalStringifySong(song, 2);
    const songHash = hash(canonical);
    const newId = songHash.slice(0, 16);
    const at = clock();
    store.put({ id: newId, song, canonical, hash: songHash, createdAt: at });
    store.moveProject({ ownerId, fromSongId: songId, toSongId: newId, updatedAt: at, label: `task:${task.kind}` });
    // Sing never changes the song's mix (owner 2026-12-05: "let's not allow Sing to change this going forward").
    store.setTaskState(id, { state: 'done', result: task.result, message: appliedNote(task, current.song), finishedAt: at });
    if (newId !== songId) this.deps.onSongReplaced?.(songId);
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: newId, state: 'done' });
    // Its result goes into the song as any ready task's does, the chosen effects on; the Vocal FX list turns them off.
    if (vocalFxAgain.length > 0) this.startVocalFx(ownerId, newId, song, { place: vocalFxAgain, afterResing: resung! });
    else if (chooseWithin !== undefined) this.startVocalFx(ownerId, newId, song, { within: chooseWithin });
    else if (autoVocalFx) this.startVocalFx(ownerId, newId, song);
    this.startWaiting(ownerId, newId);
    return { task: store.getTask(ownerId, id)!, songId: newId };
  }

  /** Cancels a running task (queued or under way): it fails with "Cancelled", and a service job it runs is cancelled. */
  cancel(ownerId: string, id: string): TaskRow {
    const { store, clock } = this.deps;
    const task = store.getTask(ownerId, id);
    if (!task) throw new TaskError(404, 'not_found', 'There is no such task.');
    if (task.state !== 'running') throw new TaskError(409, 'not_running', `The task is ${task.state}, not running.`);
    const at = clock();
    const steps: TaskStep[] = task.steps.map((s) => (s.state === 'running' ? { ...s, state: 'failed', finishedAt: at, text: 'Cancelled' } : s));
    store.setTaskSteps(id, steps);
    store.setTaskState(id, { state: 'failed', result: null, message: 'Cancelled', finishedAt: at });
    this.aborts.get(id)?.abort();
    this.deps.events.publish(ownerId, { type: 'task', taskId: id, songId: task.songId, state: 'failed' });
    // A cancelled script or soundtrack of a casting made since the performance is made at submit: its judges' part will
    // not come. The run's own ending publishes nothing more (the task is no longer running when it ends).
    if (task.kind === 'castingSoundtrack' || task.kind === 'castingScript') this.judgesPartOver(task, 'failed');
    if (task.songId !== null && (task.kind === 'sing' || task.kind === 'vocalFx')) this.startWaiting(ownerId, task.songId);
    return store.getTask(ownerId, id)!;
  }

  /** The sections a sing on the owner's song is singing, or has sung and waits to put in (every section for a whole
   *  Sing), or null when none is: an edit may not change them (its takes could not go in), but may change the rest
   *  (owner 2026-12-12). A re-sing waiting for its turn starts from the song as it is then, so it holds nothing. */
  sectionsBeingSung(ownerId: string, songId: string): readonly string[] | null {
    const open = this.openOnProject(ownerId, songId, ['sing']).filter((t) => !isWaiting(t));
    if (open.length === 0) return null;
    const out = new Set<string>();
    for (const t of open) {
      const o = SingOptionsSchema.parse(t.options);
      const names = o.sections ?? parseSong(JSON.parse(t.input)).songStructure.map((x) => x.name);
      for (const n of names) out.add(n);
    }
    return [...out];
  }

  /** Whether a sing task runs on the owner's song (Write melody and Write lyrics wait for it). */
  isSinging(ownerId: string, songId: string): boolean {
    return this.deps.store.runningTask(ownerId, songId, 'sing') !== undefined;
  }

  /** The path of a file a step of the owner's task made (a TaskError when there is none). */
  stepFile(ownerId: string, id: string, stage: string, name: string): string {
    if (!(TASK_FILE_STAGES as readonly string[]).includes(stage)) throw new TaskError(400, 'bad_stage', `"${stage}" is not a stage (${TASK_FILE_STAGES.join(', ')}).`);
    if (!isPlainFileName(name)) throw new TaskError(400, 'bad_name', `"${name}" is not a file name.`);
    const task = this.deps.store.getTask(ownerId, id);
    if (!task) throw new TaskError(404, 'not_found', 'There is no such task.');
    const filesDir =
      task.kind === 'transcribe' || task.kind === 'transcribeTrack' || task.kind === 'cleanTrack'
        ? this.deps.transcribe?.filesDir
        : task.kind === 'aceLayer'
          ? this.deps.ace?.filesDir
          : task.kind === 'addSinger'
            ? this.deps.addSinger?.filesDir
            : task.kind === 'speakingVoice'
              ? this.deps.speakingVoice?.filesDir
              : task.kind === 'avatarBuild'
                ? this.deps.avatarBuild?.filesDir
                : task.kind === 'castingSoundtrack' || task.kind === 'castingPerformance'
                  ? this.deps.castingSoundtrack?.filesDir
                  : task.kind === 'castingVideo'
                    ? this.deps.castingVideo?.filesDir
                    : this.deps.sing?.filesDir;
    if (filesDir === undefined) throw new TaskError(404, 'no_file', `The task has no file "${name}".`);
    const path = join(resolve(filesDir), id, stage, name);
    if (!existsSync(path)) throw new TaskError(404, 'no_file', `The task has no file "${stage}/${name}".`);
    return path;
  }

  /** Resumes every task the database says is running (at start-up: a restart ended them). */
  resumeAll(): void {
    const running = this.deps.store.listRunningTasks();
    for (const t of running) if (!isWaiting(t)) this.enqueue(t.ownerId, t.id, t.kind);
    // a re-sing waiting for one that finished while the brain was down starts now
    for (const t of running) if (isWaiting(t)) this.startWaiting(t.ownerId, t.songId!);
  }

  /** Resolves when every queued and running task has finished (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
  }

  private enqueue(ownerId: string, id: string, kind: TaskKind): void {
    const before = this.queues.get(kind) ?? Promise.resolve();
    const run = before.then(() => this.run(ownerId, id));
    this.queues.set(kind, run);
    this.running.add(run);
    void run.finally(() => this.running.delete(run));
  }

  private async run(ownerId: string, id: string): Promise<void> {
    const { store, events, clock } = this.deps;
    const task = store.getTask(ownerId, id);
    if (!task || task.state !== 'running') return;
    const abort = new AbortController();
    this.aborts.set(id, abort);
    try {
      const result = await this.work(task, abort.signal);
      const now = store.getTask(ownerId, id);
      // Gone, or cancelled meanwhile.
      if (!now || now.state !== 'running') return;
      // A task on no song (Add a singer), or of a kind whose result goes into nothing, is done.
      if (now.songId === null || NOTHING_TO_APPLY.has(now.kind)) {
        store.setTaskState(id, { state: 'done', result, message: null, finishedAt: clock() });
        events.publish(ownerId, { type: 'task', taskId: id, songId: now.songId, state: 'done' });
        if (now.kind === 'castingScript' && CastingOptionsSchema.parse(now.options).thenSoundtrack) this.chainSoundtrack(store.getTask(ownerId, id)!);
        if (now.kind === 'castingSoundtrack') this.judgesPartOver(now, 'ready');
        return;
      }
      // The song was deleted meanwhile: the task goes with it.
      if (!store.getProject(ownerId, now.songId)) {
        store.deleteTask(id);
        return;
      }
      store.setTaskState(id, { state: 'ready', result, message: null, finishedAt: clock() });
      events.publish(ownerId, { type: 'task', taskId: id, songId: now.songId, state: 'ready' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[tasks] ${task.kind} ${id} failed: ${message}`);
      const now = store.getTask(ownerId, id);
      if (!now || now.state !== 'running') return;
      store.setTaskState(id, { state: 'failed', result: null, message, finishedAt: clock() });
      events.publish(ownerId, { type: 'task', taskId: id, songId: now.songId, state: 'failed' });
      // A failed script or soundtrack of a casting made since the performance is made at submit: its judges' part will
      // not come.
      if (now.kind === 'castingSoundtrack' || now.kind === 'castingScript') this.judgesPartOver(now, 'failed');
      if (now.songId !== null && (now.kind === 'sing' || now.kind === 'vocalFx')) this.startWaiting(ownerId, now.songId);
    } finally {
      this.aborts.delete(id);
    }
  }

  /** Starts the soundtrack of a casting submitted from 1 in 360 once its script is written. When it cannot start, the
   *  script (done: it is written) carries why, as CASTING_SOUNDTRACK_NOT_STARTED and the reason, and the casting is
   *  failed (castingState). */
  private chainSoundtrack(script: TaskRow): void {
    try {
      this.startCastingSoundtrack(script.ownerId, songIdOf(script), script.id);
    } catch (err) {
      const message = `${CASTING_SOUNDTRACK_NOT_STARTED}${err instanceof Error ? err.message : String(err)}`;
      console.error(`[tasks] castingScript ${script.id}: ${message}`);
      this.deps.store.setTaskState(script.id, { state: 'done', result: script.result, message, finishedAt: script.finishedAt ?? this.deps.clock() });
      this.deps.events.publish(script.ownerId, { type: 'task', taskId: script.id, songId: script.songId, state: 'done' });
      this.judgesPartOver(script, 'failed');
    }
  }

  /** Tells the owner's open pages (castingJudges) that the judges' part of a casting made since the performance is made
   *  at submit is ready or will not come: `task` is its soundtrack (finished) or its script (failed, or its soundtrack
   *  could not start). Other castings have no judges' part of their own: nothing is sent. */
  private judgesPartOver(task: TaskRow, state: 'ready' | 'failed'): void {
    const performanceTaskId = task.kind === 'castingSoundtrack' ? CastingSoundtrackOptionsSchema.parse(task.options).performanceTaskId : CastingOptionsSchema.parse(task.options).performanceTaskId;
    if (performanceTaskId === undefined) return;
    this.deps.events.publish(task.ownerId, { type: 'castingJudges', songId: songIdOf(task), state });
  }

  /** The castingPerformance task a stage soundtrack reuses, once it is done (it runs beside the script, so it is
   *  usually done before the judges are voiced; the soundtrack waits for it otherwise). Throws naming it when it is gone,
   *  failed, or made for another script. */
  private async finishedPerformance(ownerId: string, id: string, scriptTaskId: string, signal: AbortSignal, pollMs: number): Promise<{ timeline: PendingStageTimeline; music: { applause: string; verdictBed: string }; performanceWav: string }> {
    const c = this.deps.castingSoundtrack;
    if (!c) throw new Error(CASTING_SOUNDTRACK_NOT_SET_UP);
    for (;;) {
      const t = this.deps.store.getTask(ownerId, id);
      if (!t || t.kind !== 'castingPerformance') throw new Error(`casting soundtrack: the casting performance task ${id} it reuses is gone: submit the casting again`);
      const made = CastingPerformanceOptionsSchema.parse(t.options).scriptTaskId;
      if (made !== scriptTaskId) throw new Error(`casting soundtrack: the casting performance task ${id} was made for the script ${made}, not ${scriptTaskId}`);
      if (t.state === 'failed') throw new Error(`casting soundtrack: the casting performance task ${id} failed: ${t.message ?? 'it gave no message'}`);
      if (t.state === 'done') {
        const result = PerformanceResultSchema.parse(t.result);
        const performanceWav = join(resolve(c.filesDir), id, CASTING_PERFORMANCE_STAGE, 'performance.wav');
        if (!existsSync(performanceWav)) throw new Error(`casting soundtrack: the casting performance task ${id} has no performance.wav (${performanceWav})`);
        return { timeline: result as unknown as PendingStageTimeline, music: result.music, performanceWav };
      }
      if (t.state !== 'running') throw new Error(`casting soundtrack: the casting performance task ${id} is ${t.state}, which a casting performance never is`);
      if (signal.aborted) throw new Error(`casting soundtrack: stopped while waiting for the casting performance task ${id}`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  /** A stage soundtrack's files: the lines at one loudness per speaker, the performance's cut song, the applause and the
   *  verdict music picked for the script, and a final applause other than the first. */
  private stageSoundtrackFiles(
    c: CastingSoundtrackDeps,
    timeline: StageTimeline,
    spoken: ReadonlyMap<string, { file: string }>,
    performanceWav: string,
    scriptTaskId: string,
    picked: { applause: string; verdictBed: string },
  ): { files: StageSoundtrackFiles; music: { applause: string; finalApplause: string; verdictBed: string } } {
    const bySpeaker = new Map<string, string[]>();
    for (const l of timeline.lines) bySpeaker.set(l.speaker, [...(bySpeaker.get(l.speaker) ?? []), spoken.get(l.id)!.file]);
    const perSpeaker = speakerGains(c.ffmpegBin, bySpeaker, CASTING_VOICE_LUFS);
    const { applause, verdictBed } = picked;
    const finalApplause = pickFor(wavsIn(join(c.musicDir, CASTING_APPLAUSE_DIR)).filter((f) => f !== applause), scriptTaskId, 'final applause');
    return {
      files: {
        lines: new Map([...spoken].map(([id, v]) => [id, v.file])),
        gains: new Map(timeline.lines.map((l) => [l.id, perSpeaker.get(l.speaker)!])),
        song: performanceWav,
        applause: join(c.musicDir, CASTING_APPLAUSE_DIR, applause),
        applauseGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_APPLAUSE_DIR, applause), APPLAUSE_LUFS),
        finalApplause: join(c.musicDir, CASTING_APPLAUSE_DIR, finalApplause),
        finalApplauseGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_APPLAUSE_DIR, finalApplause), APPLAUSE_LUFS),
        verdictBed: join(c.musicDir, CASTING_BEDS_DIR, verdictBed),
        bedGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_BEDS_DIR, verdictBed), BED_LUFS),
      },
      music: { applause, finalApplause, verdictBed },
    };
  }

  /** Write lyrics' words for `input` (lyrics first: the parts' lines, the kinds in `lyricOptions` only when given),
   *  written for the task's song (its drafts shown as they come). */
  private async lyricsFirstOf(task: TaskRow, input: Song, lyricOptions: WriteLyricsOptions | undefined): Promise<{ lyricsFirst: LyricsByType; reasoning: unknown }> {
    const model = this.deps.lyricModel;
    if (!model) throw new Error('the brain has no language model to write lyrics with (ASSISTANT_LLM_URL)');
    // Lyrics first (docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md): the words come before the
    // notes; applying them bends a rhythm to them (applyLyricsFirst). Per part (each verse, every other sung
    // type once: lyricsFirstParts), one line per two bars of the melody the generator chose, in song order.
    const params = generatorParams(input);
    const chosen = lyricOptions?.types;
    const all = lyricsFirstParts(params);
    // Some kinds, or single verses ("verse2", owner 2026-12-12: chosen like Sing's sections), only: the others keep
    // their words, which the writer is shown (kept).
    const parts = chosen ? all.filter((p) => chosen.includes(p.type) || chosen.includes(p.part)) : all;
    // Every verse its own words: "Verse 1", "Verse 2" (a song with one verse: "Verse"), numbered in the whole song.
    const label = (part: string, type: string) => {
      const base = TYPE_LABELS[type];
      if (!base) throw new Error(`lyrics first: no name for the section type "${type}" to give the lyric writer`);
      const same = all.filter((p) => p.type === type);
      return same.length > 1 ? `${base} ${same.findIndex((p) => p.part === part) + 1}` : base;
    };
    const types = parts.map(({ part, type, lines }) => ({ type: part, label: label(part, type), lines }));
    if (types.length === 0) throw new Error('the song has no sung section to write lyrics for');
    const songId = songIdOf(task);
    const project = { title: await this.namedTitle(task.ownerId, songId, params) };
    const sung = sungSections(input);
    const kept = all
      .filter((p) => !parts.includes(p))
      .flatMap((p) => {
        const words = sung.find((x) => x.name === p.part || x.type === p.part)?.words.filter((w) => w.length > 0) ?? [];
        return words.length >= p.lines ? [{ type: p.part, label: label(p.part, p.type), lines: words.slice(0, p.lines) }] : [];
      });
    // The verses of a written type that were not chosen go in with their words and sub-phrase marks as they are (the
    // words of a type are put in together: applyLyricsFirst).
    const stored = subPhrasesOf(params.params);
    const siblings = all.filter((p) => p.part !== p.type && !parts.includes(p) && parts.some((x) => x.type === p.type));
    const unchanged = Object.fromEntries(
      siblings.map((p) => {
        const k = kept.find((x) => x.type === p.part);
        if (!k) throw new Error(`${label(p.part, p.type)} has no words yet: write its lyrics too`);
        const marks = marksOf(stored, p.part, k.lines);
        return [p.part, k.lines.map((l, i) => withMarks(l, marks[i]!))];
      }),
    );
    const draft = draftPublisher((d) => this.deps.events.publish(task.ownerId, { type: 'lyricsDraft', taskId: task.id, songId, ...d }));
    const written = await writeLyricsFirst(model, {
      onDraft: draft.publish,
      types,
      ...(chosen ? { kept } : {}),
      title: project.title,
      genre: params.genre,
      recentOpenings: recentOpenings(this.deps.store, task.ownerId, songId),
      // What the user said the song is about replaces the drawn situation; the artist is still drawn.
      inspiration: lyricOptions?.about ? { ...drawInspiration(Math.random), situation: lyricOptions.about } : drawInspiration(Math.random),
      ...(hasPhrasing(generatorContext(params)) ? { subPhrases: true } : {}),
      ...lyricsStyleOf(params, types.map((t) => t.type)),
      ...(isChildren(params.genre) ? childrenLyrics(input, types, unchanged, lyricOptions?.about) : {}),
    }).finally(draft.flush);
    return { lyricsFirst: { ...unchanged, ...written.lyrics }, reasoning: written.reasoning };
  }

  /** The task's result. */
  private async work(task: TaskRow, signal: AbortSignal): Promise<unknown> {
    if (task.kind === 'aiSong') {
      const a = this.deps.aiSong;
      const lyricModel = this.deps.lyricModel;
      if (!a || !lyricModel) throw new Error(AI_SONG_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      return await runAiSong(
        { ...a, writeLyrics: async (r) => (await writeLyricsFirst(lyricModel, r)).lyrics, recentOpenings: (ownerId) => recentOpenings(store, ownerId, '') },
        task.ownerId,
        AiSongOptionsSchema.parse(task.options),
        (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: null, state: 'running' });
        },
        signal,
        clock,
      );
    }
    if (task.kind === 'writeLyrics') {
      return await this.lyricsFirstOf(task, parseSong(JSON.parse(task.input)), task.options ? WriteLyricsOptionsSchema.parse(task.options) : undefined);
    }
    if (task.kind === 'aiMelody') {
      const ace = this.deps.aiSong?.aceMusic;
      if (!ace || !this.deps.lyricModel) throw new Error(AI_SONG_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      return await runAiMelody(
        { aceMusic: ace, writeLyrics: async (song, types) => (await this.lyricsFirstOf(task, song, { types: [...types] })).lyricsFirst },
        parseSong(JSON.parse(task.input)),
        AiMelodyOptionsSchema.parse(task.options),
        (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'running' });
        },
        signal,
        clock,
      );
    }
    if (task.kind === 'writeRapLyrics') {
      const model = this.deps.lyricModel;
      if (!model) throw new Error("the brain has no language model to write the rap's lyrics with (ASSISTANT_LLM_URL)");
      const input = parseSong(JSON.parse(task.input));
      const o = WriteRapLyricsOptionsSchema.parse(task.options);
      const sections = o.sections.map((name) => {
        const sec = input.songStructure.find((s) => s.name === name);
        if (!sec) throw new Error(`the song has no section "${name}"`);
        return { name, label: sectionLabel(name), lines: rapLineCount(sec.bars.length) };
      });
      const rapLyrics = await writeRapWords(model, { density: RAP_DENSITY, title: await this.namedTitle(task.ownerId, songIdOf(task), generatorParams(input)), style: o.style, songWords: songWordsOf(input), sections });
      return { rapLyrics };
    }
    if (task.kind === 'sing') {
      const sing = this.deps.sing;
      if (!sing) throw new Error('the brain is not set up to sing (VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR, BRAIN_VOCAL_TAKES_DIR)');
      const { store, events, clock } = this.deps;
      return await runSing({
        taskId: task.id,
        input: parseSong(JSON.parse(task.input)),
        client: sing.client,
        filesDir: join(resolve(sing.filesDir), task.id),
        takesDir: resolve(sing.takesDir),
        ffmpegBin: sing.ffmpegBin,
        pollMs: sing.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
        voice: sing.singerVoice(task.ownerId, singOptionsOf(task).singerId),
        singerId: singOptionsOf(task).singerId,
        ...(singOptionsOf(task).sections ? { sections: singOptionsOf(task).sections! } : {}),
        ...(singOptionsOf(task).lines ? { lines: singOptionsOf(task).lines! } : {}),
      });
    }
    if (task.kind === 'adlibs') {
      const sing = this.deps.sing;
      if (!sing) throw new Error('the brain is not set up to sing (VOCALS_SERVICE_URL, BRAIN_TASK_FILES_DIR, BRAIN_VOCAL_TAKES_DIR)');
      const { store, events, clock } = this.deps;
      const input = parseSong(JSON.parse(task.input));
      const settings = adlibsOf(input);
      if (settings === undefined) throw new Error('the song has no ad-libs');
      return await runAdlibs({
        taskId: task.id,
        input,
        client: sing.client,
        filesDir: join(resolve(sing.filesDir), task.id),
        takesDir: resolve(sing.takesDir),
        ffmpegBin: sing.ffmpegBin,
        pollMs: sing.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
        voice: sing.singerVoice(task.ownerId, settings.singerId),
      });
    }
    if (task.kind === 'transcribe') {
      const t = this.deps.transcribe;
      if (!t?.filesDir) throw new Error('the brain is not set up to transcribe (BRAIN_TASK_FILES_DIR)');
      const { store, events, clock } = this.deps;
      return await runTranscribe({
        taskId: task.id,
        input: parseSong(JSON.parse(task.input)),
        options: TranscribeOptionsSchema.parse(task.options),
        client: t.client,
        humServiceUrl: t.humServiceUrl,
        filesDir: join(resolve(t.filesDir), task.id),
        ffmpegBin: t.ffmpegBin,
        pollMs: t.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
      });
    }
    if (task.kind === 'cleanTrack') {
      const t = this.deps.transcribe;
      if (!t?.filesDir || !t.takesDir || !t.client) throw new Error('the brain is not set up to clean up tracks (BRAIN_TASK_FILES_DIR, BRAIN_VOCAL_TAKES_DIR, VOCALS_SERVICE_URL)');
      const { store, events, clock } = this.deps;
      return await runCleanTrack({
        input: parseSong(JSON.parse(task.input)),
        options: CleanTrackOptionsSchema.parse(task.options),
        client: t.client,
        takesDir: t.takesDir,
        filesDir: join(resolve(t.filesDir), task.id),
        ffmpegBin: t.ffmpegBin,
        pollMs: t.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
      });
    }
    if (task.kind === 'vocalFx') {
      const sing = this.deps.sing;
      if (!sing) throw new Error(VOCAL_FX_NOT_SET_UP);
      const options = task.options === undefined || task.options === null ? undefined : VocalFxOptionsSchema.parse(task.options);
      const model = this.deps.lyricModel;
      if (!model && (!options || options.within !== undefined)) throw new Error('the brain has no language model to read the lyrics for vocal effects with (ASSISTANT_LLM_URL)');
      const project = this.deps.store.getProject(task.ownerId, songIdOf(task));
      if (!project) throw new Error(`the owner has no project for song ${songIdOf(task)}`);
      const { store, events, clock } = this.deps;
      return await runVocalFx({
        input: parseSong(JSON.parse(task.input)),
        options,
        model,
        title: project.title,
        client: sing.client,
        takesDir: resolve(sing.takesDir),
        filesDir: join(resolve(sing.filesDir), task.id),
        ffmpegBin: sing.ffmpegBin,
        pollMs: sing.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
      });
    }
    if (task.kind === 'transcribeTrack') {
      const t = this.deps.transcribe;
      if (!t?.filesDir || !t.takesDir || !t.humServiceUrl) throw new Error('the brain is not set up to transcribe uploaded vocals (BRAIN_TASK_FILES_DIR, BRAIN_VOCAL_TAKES_DIR, HUM_SERVICE_URL)');
      const { store, events, clock } = this.deps;
      return await runTranscribeTrack({
        input: parseSong(JSON.parse(task.input)),
        options: TranscribeTrackOptionsSchema.parse(task.options),
        takesDir: t.takesDir,
        filesDir: join(resolve(t.filesDir), task.id, 'transcribe'),
        humServiceUrl: t.humServiceUrl,
        ffmpegBin: t.ffmpegBin,
        signal,
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
      });
    }
    if (task.kind === 'aceLayer') {
      const ace = this.deps.ace;
      if (!ace) throw new Error('the brain is not set up for ACE layers (ACE_SERVICE_URL, BRAIN_TASK_FILES_DIR, BRAIN_VOCAL_TAKES_DIR)');
      const { store, events, clock } = this.deps;
      return await runAceLayer({
        taskId: task.id,
        input: parseSong(JSON.parse(task.input)),
        options: AceLayerOptionsSchema.parse(task.options),
        client: ace.client,
        filesDir: join(resolve(ace.filesDir), task.id),
        takesDir: resolve(ace.takesDir),
        ffmpegBin: ace.ffmpegBin,
        pollMs: ace.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: now.songId, state: 'running' });
        },
        now: clock,
        renderWav: (song) => ace.renderWav(task.ownerId, songIdOf(task), song, task.id),
      });
    }
    if (task.kind === 'addSinger') {
      const a = this.deps.addSinger;
      if (!a) throw new Error(ADD_SINGER_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      return await runAddSinger({
        taskId: task.id,
        ownerId: task.ownerId,
        options: AddSingerOptionsSchema.parse(task.options),
        singers: a.singers,
        client: a.client,
        filesDir: join(resolve(a.filesDir), task.id),
        pollMs: a.pollMs,
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: null, state: 'running' });
        },
        now: clock,
        ...(a.speaking ? { speaking: a.speaking } : {}),
      });
    }
    if (task.kind === 'speakingVoice') {
      const sv = this.deps.speakingVoice;
      if (!sv) throw new Error(SPEAKING_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      const o = SpeakingVoiceOptionsSchema.parse(task.options);
      const voice = await makeSpeakingVoice({
        ownerId: task.ownerId,
        singer: sv.findSinger(task.ownerId, o.singerId),
        ...(o.description ? { description: o.description } : {}),
        deps: sv,
        filesDir: join(resolve(sv.filesDir), task.id),
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: null, state: 'running' });
        },
        now: clock,
      });
      return { singerId: o.singerId, seed: voice.seed };
    }
    if (task.kind === 'castingPerformance') {
      const c = this.deps.castingSoundtrack;
      if (!c) throw new Error(CASTING_SOUNDTRACK_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      const o = CastingPerformanceOptionsSchema.parse(task.options);
      const own: Record<'export' | 'mix', TaskStep> = {
        export: { id: 'export', label: 'Export the song', state: 'running', startedAt: clock() },
        mix: { id: 'mix', label: 'Mix the performance', state: 'waiting' },
      };
      const publish = () => {
        const now = store.getTask(task.ownerId, task.id);
        if (!now || now.state !== 'running') return;
        store.setTaskSteps(task.id, [own.export, own.mix]);
        events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'running' });
      };
      publish();
      const exported = await c.exportSong(task.ownerId, songIdOf(task));
      own.export = { ...own.export, state: 'done', finishedAt: clock(), text: `${exported.seconds.toFixed(0)} s` };
      own.mix = { ...own.mix, state: 'running', startedAt: clock() };
      publish();
      const song = parseSong(JSON.parse(task.input));
      const sections = songTiming(song).sections;
      const timeline = layOutPendingStage({ sections, rapped: rappedSections(song), exportSeconds: exported.seconds, binSeconds: CASTING_BIN_SECONDS, scriptTaskId: o.scriptTaskId });
      const outDir = join(resolve(c.filesDir), task.id, CASTING_PERFORMANCE_STAGE);
      mkdirSync(outDir, { recursive: true });
      const performanceWav = join(outDir, 'performance.wav');
      cutSongAudio({ ffmpegBin: c.ffmpegBin, songPath: exported.path, songSeconds: exported.seconds, cut: performanceCut(sections, rappedSections(song)), tailSeconds: PERFORMANCE_FADE, outPath: performanceWav });
      // The same picks the soundtrack makes for this script: the applause after the song, and the verdict music (the live
      // player loops it while the judges' part is still being made).
      const applause = pickFor(wavsIn(join(c.musicDir, CASTING_APPLAUSE_DIR)), o.scriptTaskId, 'applause');
      const verdictBed = pickFor(wavsIn(join(c.musicDir, CASTING_BEDS_DIR)), o.scriptTaskId, 'verdict music');
      const applausePath = join(c.musicDir, CASTING_APPLAUSE_DIR, applause);
      const bedPath = join(c.musicDir, CASTING_BEDS_DIR, verdictBed);
      const files = { song: performanceWav, applause: applausePath, applauseGain: gainTo(c.ffmpegBin, applausePath, APPLAUSE_LUFS), verdictBed: bedPath, bedGain: gainTo(c.ffmpegBin, bedPath, BED_LUFS) };
      mixPerformancePiece(timeline, files, join(outDir, PERFORMANCE_FILES.piece), c.ffmpegBin);
      // The live player's hold, for judges who are late: the applause going on into the verdict music.
      mixHoldPiece(timeline, files, join(outDir, PERFORMANCE_FILES.hold), c.ffmpegBin);
      // The engine's audio for the pending timeline (as long as it): the performance, then the hold.
      joinPieces(c.ffmpegBin, [join(outDir, PERFORMANCE_FILES.piece), join(outDir, PERFORMANCE_FILES.hold)], join(outDir, PERFORMANCE_FILES.pending));
      own.mix = { ...own.mix, state: 'done', finishedAt: clock(), text: `${timeline.segments[0]!.endSeconds.toFixed(0)} s`, files: ['performance.wav', ...Object.values(PERFORMANCE_FILES)].map((f) => `${CASTING_PERFORMANCE_STAGE}/${f}`) };
      publish();
      return { ...timeline, music: { applause, verdictBed } };
    }
    if (task.kind === 'castingSoundtrack') {
      const c = this.deps.castingSoundtrack;
      if (!c) throw new Error(CASTING_SOUNDTRACK_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      const o = CastingSoundtrackOptionsSchema.parse(task.options);
      const scriptTask = store.getTask(task.ownerId, o.scriptTaskId);
      if (!scriptTask || scriptTask.state !== 'done') throw new Error('the casting script this soundtrack was made from is gone: write it again');
      const script = storedCastingScript(scriptTask.result);
      // A show script has the singer speak (their voice is required); a stage script has only the judges speak.
      if (!('format' in script) && !o.singerVoice) throw new Error('casting soundtrack: a show script needs the singer\'s speaking voice (singerVoice), and this soundtrack has none');
      // A stage casting submitted since the performance is made at submit reuses that performance (its cut song and its
      // picks); only a stage script has one.
      if (o.performanceTaskId !== undefined && !('format' in script)) throw new Error(`casting soundtrack: a show script has no performance task, but this soundtrack names ${o.performanceTaskId}`);
      const filesDir = join(resolve(c.filesDir), task.id);
      let voiceSteps: TaskStep[] = [];
      const own: Record<'export' | 'mix', TaskStep> = {
        export: { id: 'export', label: o.performanceTaskId === undefined ? 'Export the song' : 'Wait for the performance', state: 'waiting' },
        mix: { id: 'mix', label: 'Mix the soundtrack', state: 'waiting' },
      };
      const publish = () => {
        const now = store.getTask(task.ownerId, task.id);
        if (!now || now.state !== 'running') return;
        store.setTaskSteps(task.id, [...voiceSteps, own.export, own.mix]);
        events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'running' });
      };
      const spoken = await speakLines(
        { client: c.client, filesDir, pollMs: c.pollMs, signal, jobs: task.jobs, setJobs: (jobs) => store.setTaskJobs(task.id, jobs), setSteps: (steps) => ((voiceSteps = steps), publish()) },
        lineVoices(script, o.singerVoice ?? null, join(resolve(c.musicDir), JUDGE_VOICES_DIR)),
      );
      own.export = { ...own.export, state: 'running', startedAt: clock() };
      publish();
      const song = parseSong(JSON.parse(task.input));
      const outDir = join(filesDir, 'soundtrack');
      mkdirSync(outDir, { recursive: true });
      if (o.performanceTaskId !== undefined && 'format' in script) {
        const performed = await this.finishedPerformance(task.ownerId, o.performanceTaskId, scriptTask.id, signal, c.pollMs);
        own.export = { ...own.export, state: 'done', finishedAt: clock() };
        own.mix = { ...own.mix, state: 'running', startedAt: clock() };
        publish();
        const timeline = layOutStageJudges({
          performance: stagePerformanceOf(performed.timeline),
          script,
          spoken: new Map([...spoken].map(([id, v]) => [id, { seconds: v.seconds, levels: wavLevels(v.file, CASTING_BIN_SECONDS) }])),
          binSeconds: CASTING_BIN_SECONDS,
          scriptTaskId: scriptTask.id,
        });
        const { applause, verdictBed } = performed.music;
        const files = this.stageSoundtrackFiles(c, timeline, spoken, performed.performanceWav, scriptTask.id, { applause, verdictBed });
        mixJudgesPiece(timeline, files.files, join(outDir, 'judges-piece.wav'), c.ffmpegBin);
        // The live player fetches it as soon as it is ready (castingJudges).
        encodeMp3(c.ffmpegBin, join(outDir, 'judges-piece.wav'), join(outDir, JUDGES_PIECE_MP3));
        // For judges who come late: from the first line, the verdict music at its level and no applause.
        mixLateJudgesPiece(timeline, files.files, join(outDir, 'judges-late.wav'), c.ffmpegBin);
        encodeMp3(c.ffmpegBin, join(outDir, 'judges-late.wav'), join(outDir, LATE_JUDGES_PIECE_MP3));
        // The MP4 still plays the whole soundtrack.
        mixStageSoundtrack(timeline, files.files, join(outDir, 'casting.wav'), c.ffmpegBin);
        own.mix = { ...own.mix, state: 'done', finishedAt: clock(), text: `${timeline.durationSeconds.toFixed(0)} s`, files: ['soundtrack/judges-piece.wav', `soundtrack/${JUDGES_PIECE_MP3}`, 'soundtrack/judges-late.wav', `soundtrack/${LATE_JUDGES_PIECE_MP3}`, 'soundtrack/casting.wav'] };
        publish();
        return { ...timeline, music: files.music };
      }
      const exported = await c.exportSong(task.ownerId, songIdOf(task));
      own.export = { ...own.export, state: 'done', finishedAt: clock(), text: `${exported.seconds.toFixed(0)} s` };
      own.mix = { ...own.mix, state: 'running', startedAt: clock() };
      publish();
      // The performance plays the song recut (its intro, the pre-chorus and the first chorus), the fade's tail after it.
      const performanceWav = join(outDir, 'performance.wav');
      cutSongAudio({ ffmpegBin: c.ffmpegBin, songPath: exported.path, songSeconds: exported.seconds, cut: performanceCut(songTiming(song).sections, rappedSections(song)), tailSeconds: PERFORMANCE_FADE, outPath: performanceWav });
      if ('format' in script) {
        const timeline = layOutStage({
          script,
          spoken: new Map([...spoken].map(([id, v]) => [id, { seconds: v.seconds, levels: wavLevels(v.file, CASTING_BIN_SECONDS) }])),
          sections: songTiming(song).sections,
          rapped: rappedSections(song),
          exportSeconds: exported.seconds,
          binSeconds: CASTING_BIN_SECONDS,
          scriptTaskId: scriptTask.id,
        });
        const applause = pickFor(wavsIn(join(c.musicDir, CASTING_APPLAUSE_DIR)), scriptTask.id, 'applause');
        const verdictBed = pickFor(wavsIn(join(c.musicDir, CASTING_BEDS_DIR)), scriptTask.id, 'verdict music');
        const files = this.stageSoundtrackFiles(c, timeline, spoken, performanceWav, scriptTask.id, { applause, verdictBed });
        mixStageSoundtrack(timeline, files.files, join(outDir, 'casting.wav'), c.ffmpegBin);
        own.mix = { ...own.mix, state: 'done', finishedAt: clock(), text: `${timeline.durationSeconds.toFixed(0)} s`, files: ['soundtrack/casting.wav'] };
        publish();
        return { ...timeline, music: files.music };
      }
      const timeline = layOut({
        script,
        spoken: new Map([...spoken].map(([id, v]) => [id, { seconds: v.seconds, levels: wavLevels(v.file, CASTING_BIN_SECONDS) }])),
        sections: songTiming(song).sections,
        rapped: rappedSections(song),
        exportSeconds: exported.seconds,
        // The stage door lasts as long as its music is heard (the file ends with 1.5 s of silence).
        entranceSeconds: audibleSeconds(c.ffmpegBin, join(c.musicDir, CASTING_MUSIC.entrance)),
        // The video ends as the closing music does (it plays from the end of the last line).
        outroSeconds: audibleSeconds(c.ffmpegBin, join(c.musicDir, CASTING_MUSIC.outro)),
        binSeconds: CASTING_BIN_SECONDS,
        scriptTaskId: scriptTask.id,
      });
      // Every voice at one loudness: one gain per speaker from all their lines (each line still rising and falling).
      const bySpeaker = new Map<string, string[]>();
      for (const l of timeline.lines) bySpeaker.set(l.speaker, [...(bySpeaker.get(l.speaker) ?? []), spoken.get(l.id)!.file]);
      const perSpeaker = speakerGains(c.ffmpegBin, bySpeaker, CASTING_VOICE_LUFS);
      const gains = new Map(timeline.lines.map((l) => [l.id, perSpeaker.get(l.speaker)!]));
      const applause = pickFor(wavsIn(join(c.musicDir, CASTING_APPLAUSE_DIR)), scriptTask.id, 'applause');
      const finalApplause = pickFor(wavsIn(join(c.musicDir, CASTING_APPLAUSE_DIR)).filter((f) => f !== applause), scriptTask.id, 'final applause');
      const verdictBed = pickFor(wavsIn(join(c.musicDir, CASTING_BEDS_DIR)), scriptTask.id, 'verdict music');
      const talkBed = pickFor(wavsIn(join(c.musicDir, CASTING_BEDS_DIR)).filter((f) => f !== verdictBed), scriptTask.id, 'meeting music');
      mixSoundtrack(
        timeline,
        {
          gains,
          applause: join(c.musicDir, CASTING_APPLAUSE_DIR, applause),
          applauseGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_APPLAUSE_DIR, applause), APPLAUSE_LUFS),
          finalApplause: join(c.musicDir, CASTING_APPLAUSE_DIR, finalApplause),
          finalApplauseGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_APPLAUSE_DIR, finalApplause), APPLAUSE_LUFS),
          verdictBed: join(c.musicDir, CASTING_BEDS_DIR, verdictBed),
          bedGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_BEDS_DIR, verdictBed), BED_LUFS),
          talkBed: join(c.musicDir, CASTING_BEDS_DIR, talkBed),
          talkBedGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_BEDS_DIR, talkBed), TALK_BED_LUFS),
          outro: join(c.musicDir, CASTING_MUSIC.outro),
          outroGain: gainTo(c.ffmpegBin, join(c.musicDir, CASTING_MUSIC.outro), OUTRO_LUFS),
          lines: new Map([...spoken].map(([id, v]) => [id, v.file])), song: performanceWav, poised: join(c.musicDir, CASTING_MUSIC.poised), entrance: join(c.musicDir, CASTING_MUSIC.entrance) },
        join(outDir, 'casting.wav'),
        c.ffmpegBin,
      );
      own.mix = { ...own.mix, state: 'done', finishedAt: clock(), text: `${timeline.durationSeconds.toFixed(0)} s`, files: ['soundtrack/casting.wav'] };
      publish();
      return { ...timeline, music: { applause, finalApplause, verdictBed, talkBed } };
    }
    if (task.kind === 'castingVideo') {
      const c = this.deps.castingVideo;
      if (!c) throw new Error(CASTING_VIDEO_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      const o = CastingVideoOptionsSchema.parse(task.options);
      let render: TaskStep = { id: 'render', label: 'Render the video', state: 'running', startedAt: clock() };
      const publish = () => {
        const now = store.getTask(task.ownerId, task.id);
        if (!now || now.state !== 'running') return;
        store.setTaskSteps(task.id, [render]);
        events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'running' });
      };
      publish();
      const input = this.castingVideoInputFor(task.ownerId, o.soundtrackTaskId, o.dancerIds, o.rapperId);
      const outDir = join(resolve(c.filesDir), task.id, CASTING_VIDEO_STAGE);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'casting-input.json'), JSON.stringify(input));
      const out = join(outDir, CASTING_VIDEO_FILE);
      const tmp = join(outDir, `.${CASTING_VIDEO_FILE}.tmp-${process.pid}.mp4`);
      let shown = -1;
      try {
        await c.renderCastingVideo({
          input,
          packsDir: c.packsDir,
          clipsDir: c.clipsDir,
          assetsDir: c.assetsDir,
          danceClipsDir: c.danceClipsDir,
          outPath: tmp,
          orientation: o.orientation,
          quality: o.quality,
          ...(c.renderConcurrency !== undefined ? { concurrency: c.renderConcurrency } : {}),
          onProgress: (p) => {
            // The steps are written at most every 2%.
            const pct = Math.floor(p * 50) * 2;
            if (pct === shown) return;
            shown = pct;
            render = { ...render, text: `${pct}% of ${Math.round(input.timeline.durationSeconds)} s` };
            publish();
          },
        });
        if (signal.aborted) throw new Error('Cancelled');
        if (!existsSync(tmp)) throw new Error('the video renderer finished but wrote no file');
        renameSync(tmp, out);
      } finally {
        rmSync(tmp, { force: true });
      }
      render = { ...render, state: 'done', finishedAt: clock(), text: `${Math.round(input.timeline.durationSeconds)} s`, files: [`${CASTING_VIDEO_STAGE}/${CASTING_VIDEO_FILE}`] };
      publish();
      return { orientation: o.orientation, quality: o.quality, soundtrackTaskId: o.soundtrackTaskId, durationSeconds: input.timeline.durationSeconds, file: `${CASTING_VIDEO_STAGE}/${CASTING_VIDEO_FILE}` };
    }
    if (task.kind === 'musicVideoRender') {
      const r = this.deps.musicVideo?.render;
      if (!r) throw new Error(MUSIC_VIDEO_RENDER_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      const o = MusicVideoRenderOptionsSchema.parse(task.options);
      const songId = songIdOf(task);
      const list = store.getTask(task.ownerId, o.shotListTaskId);
      if (!list || list.state !== 'done') throw new Error(`the shot list ${o.shotListTaskId} is gone: write it again`);
      const person = (id: string) => {
        const a = r.avatars.get(task.ownerId, id);
        if (!a) throw new Error(`the avatar ${id} is gone`);
        return a.style === 'anime' ? { id: a.id, name: a.name, recipe: a.recipe } : { id: a.id, name: a.name, vrm: r.avatars.vrmPath(task.ownerId, a.id) };
      };
      let steps: TaskStep[] = [
        { id: 'export', label: 'Export the song', state: 'running', startedAt: clock() },
        { id: 'render', label: 'Film the shots', state: 'waiting' },
      ];
      const publish = () => {
        store.setTaskSteps(task.id, steps);
        events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'running' });
      };
      publish();
      const song = parseSong(JSON.parse(task.input));
      const exported = await r.exportSong(task.ownerId, songId);
      const bins = CASTING_BIN_SECONDS;
      const input = musicVideoInput({
        song,
        title: (MusicVideoShotListOptionsSchema.parse(list.options)).title,
        audio: { path: exported.path, durationSeconds: exported.seconds },
        binSeconds: bins,
        master: r.masterLevels(songId, bins),
        voice: takeLevels(song, isLeadTake, { takesDir: r.vocalTakesDir, ffmpegBin: r.ffmpegBin, binSeconds: bins, toSeconds: exported.seconds }),
        singer: person(o.singerAvatarId),
        dancers: o.dancerIds.map(person),
        // The rapper raps with his own voice, from the rap takes, where the song is rapped.
        ...(o.rapperId
          ? {
              rapper: person(o.rapperId),
              rapVoice: takeLevels(song, isRapTake, { takesDir: r.vocalTakesDir, ffmpegBin: r.ffmpegBin, binSeconds: bins, toSeconds: exported.seconds }),
              rap: rapParts(song, exported.seconds).map((x) => ({ startSeconds: x.startSeconds, endSeconds: x.endSeconds })),
            }
          : {}),
        ...(o.loveInterestId ? { loveInterest: person(o.loveInterestId) } : {}),
        shotList: (list.result as MusicVideoShotListResult).shotList,
        span: o.span,
      });
      steps = [{ ...steps[0]!, state: 'done', finishedAt: clock() }, { ...steps[1]!, state: 'running', startedAt: clock() }];
      publish();
      const dir = join(r.videosDir, songId);
      mkdirSync(dir, { recursive: true });
      const out = join(dir, `shots-landscape-${o.quality}.mp4`);
      const tmp = `${out}.tmp.mp4`;
      let last = -1;
      await r.renderVideo({
        input,
        packsDir: r.packsDir,
        clipsDir: r.danceClipsDir,
        actingClipsDir: r.actingClipsDir,
        outPath: tmp,
        orientation: 'landscape',
        quality: o.quality,
        ...(r.renderConcurrency !== undefined ? { concurrency: r.renderConcurrency } : {}),
        onProgress: (p) => {
          const pct = Math.floor(p * 100);
          if (pct === last) return;
          last = pct;
          steps = [steps[0]!, { ...steps[1]!, text: `${pct}%` }];
          publish();
        },
      });
      if (!existsSync(tmp)) throw new Error('the video renderer finished but wrote no file');
      renameSync(tmp, out);
      steps = [steps[0]!, { ...steps[1]!, state: 'done', finishedAt: clock(), text: 'filmed' }];
      publish();
      return { file: out, span: o.span, quality: o.quality };
    }
    if (task.kind === 'musicVideoShotList') {
      const m = this.deps.musicVideo;
      if (!m) throw new Error(MUSIC_VIDEO_NOT_SET_UP);
      const o = MusicVideoShotListOptionsSchema.parse(task.options);
      const facts = musicVideoFacts(parseSong(JSON.parse(task.input)), o.title);
      this.deps.store.setTaskSteps(task.id, [{ id: 'write', label: 'Writing the story and the shots', state: 'running', startedAt: this.deps.clock() }]);
      const written = await writeShotList(m.chat, facts, { filmSections: filmsSection, performanceSections: performanceSection, dancers: o.dancers });
      const result = { ...written, dancers: o.dancers };
      const dir = join(m.filesDir, task.id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'shot-list.json'), JSON.stringify(result, null, 2));
      return result;
    }
    if (task.kind === 'castingScript') {
      const c = this.deps.casting;
      if (!c) throw new Error(CASTING_NOT_SET_UP);
      const { store, events, clock } = this.deps;
      const o = CastingOptionsSchema.parse(task.options);
      const song = parseSong(JSON.parse(task.input));
      const avatar = c.avatars.get(task.ownerId, o.avatarId);
      if (!avatar) throw new TaskError(400, 'avatar_gone', `The avatar "${o.avatarName}" the casting was made for is gone: write the script again with another avatar.`);
      // Two steps: a music-listening model listens to the song (its answers kept per song version, so only the first
      // casting of a version waits), then one streamed call writes the judges' comments and votes (the line count as
      // its text).
      let written = 0;
      let listening: TaskStep = { id: 'listening', label: 'Listening to the song', state: 'running', startedAt: clock() };
      let judges: TaskStep | undefined;
      const publish = () => {
        const now = store.getTask(task.ownerId, task.id);
        if (!now || now.state !== 'running') return;
        store.setTaskSteps(task.id, judges ? [listening, judges] : [listening]);
        events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: task.songId, state: 'running' });
      };
      publish();
      const notes = await listeningNotes(
        { listener: c.listening.listener, cacheDir: c.listening.cacheDir, exportSong: () => c.listening.exportSong(task.ownerId, songIdOf(task)) },
        this.deps.hash(task.input),
        { bpm: song.bpm, key: song.key },
        signal,
      );
      listening = { ...listening, state: 'done', finishedAt: clock() };
      // The votes: by the judges' tastes on the listener's rating, or the outcome chosen up front.
      const votes =
        o.outcome === 'judged'
          ? tasteVotes(ratingOutOf10(notes.rating), { genre: genreOf(song), rap: rapParts(song, Number.POSITIVE_INFINITY).length > 0, bpm: song.bpm }, Math.random)
          : verdictVotes(o.outcome, songIdOf(task));
      const outcome = o.outcome === 'judged' ? outcomeOf(votes) : o.outcome;
      const facts = castingFacts(song, o.title, { name: o.singerName, description: o.singerDescription }, o.avatarName, o.backstory ?? null, avatarPronouns(avatar), notes);
      const startedAt = clock();
      const judgesStep = (state: TaskStep['state']): TaskStep => ({
        id: 'judges',
        label: "Writing the judges' comments",
        state,
        startedAt,
        ...(state === 'done' ? { finishedAt: clock() } : {}),
        ...(written > 0 ? { text: `${written} lines` } : {}),
      });
      judges = judgesStep('running');
      publish();
      // Each judge's voice: a few bank lines drawn at random, and what they said in the owner's recent castings.
      const bank = judgeLineBank();
      const examples = Object.fromEntries(JUDGES.map((j) => [j.id, drawLines(bank[j.id], JUDGE_LINE_EXAMPLES, Math.random)])) as Record<JudgeId, string[]>;
      const earlier = store
        .listTasks(task.ownerId, '')
        .filter((t) => t.kind === 'castingScript' && t.state === 'done' && t.id !== task.id && isStageScriptResult(t.result))
        .sort((x, y) => (y.finishedAt ?? '').localeCompare(x.finishedAt ?? ''))
        .slice(0, RECENT_CASTINGS)
        .map((t) => stageScriptLines(t.result));
      const voices = { examples, recent: recentJudgeLines(earlier), focus: judgeFocus(Math.random) };
      const script = await writeStageScript(c.chat, facts, outcome, votes, voices, signal, (_line, i) => {
        written = i + 1;
        judges = judgesStep('running');
        publish();
      });
      judges = judgesStep('done');
      publish();
      return script;
    }
    if (task.kind === 'avatarBuild') {
      const ab = this.deps.avatarBuild;
      if (!ab) throw new Error(AVATAR_BUILD_NOT_SET_UP);
      const { store, events } = this.deps;
      const o = z.object({ design: RealisticDesignSchema }).parse(task.options) as { design: RealisticDesign };
      return await buildAvatar({
        design: o.design,
        deps: ab,
        filesDir: join(resolve(ab.filesDir), task.id),
        signal,
        jobs: task.jobs,
        setJobs: (jobs) => store.setTaskJobs(task.id, jobs),
        setSteps: (steps) => {
          const now = store.getTask(task.ownerId, task.id);
          if (!now || now.state !== 'running') return;
          store.setTaskSteps(task.id, steps);
          events.publish(task.ownerId, { type: 'task', taskId: task.id, songId: null, state: 'running' });
        },
      });
    }
    throw new Error(`unknown task kind ${String(task.kind)}`);
  }
}

/** What applying a task's result did beyond the usual, for its message (null: nothing to say): a run on placed vocal
 *  effects names the suggestions that made way, and a patch left out because it overlaps an effect approved meanwhile. */
function appliedNote(task: TaskRow, song: Song): string | null {
  if (task.kind !== 'vocalFx') return null;
  const result = VocalFxResultSchema.parse(task.result);
  const { notes } = result.added === true ? addedVocalFx(song, result) : suggestedVocalFx(song, result);
  return notes.length ? `${notes.join('; ')}.` : null;
}

/** A children's song's Write lyrics (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form"): for each part,
 *  per line, the tune's syllables and the counts the line may have (what the tune can take, TUNE_LINE_SLACK either way);
 *  and the words tried on the tune as applying them will (applyLyricsFirst), a line that cannot be sung to it
 *  (TuneFitError) sent back to the writer once. Every verse is sung to the stored tune itself (children-tunes.ts), so a
 *  verse that keeps its words does not depend on the ones written now. */
export function childrenLyrics(
  input: Song,
  types: readonly { readonly type: string; readonly label: string }[],
  unchanged: Readonly<Record<string, readonly string[]>>,
  about: string | undefined,
): Pick<LyricsFirstRequest, 'tuneSyllables' | 'about' | 'fitTune'> {
  const tunes = childrenTuneBounds(input);
  const asked = new Set(types.map((t) => t.type));
  const tuneSyllables = Object.fromEntries(
    types.map((t) => {
      const tune = tunes[segmentType(t.type)];
      if (!tune) throw new Error(`the children's song has no tune for its ${t.type}`);
      return [t.type, tune.map((b) => ({ target: b.target, min: Math.max(b.min, b.target - TUNE_LINE_SLACK), max: Math.min(b.max, b.target + TUNE_LINE_SLACK) }))];
    }),
  );
  return {
    tuneSyllables,
    ...(about ? { about } : {}),
    fitTune: (lyrics) => {
      try {
        applyLyricsFirst(input, { ...unchanged, ...lyrics });
        return undefined;
      } catch (err) {
        // Only a line of the words written now that the tune cannot take goes back to the writer; a kept verse that does
        // not fit the tune, or anything else, is a bug and stands.
        if (err instanceof TuneFitError && asked.has(err.part)) return { type: err.part, line: err.line, message: err.message };
        throw err;
      }
    },
  };
}

/** An aiMelody task's result (aiSong/aiMelodyTask.ts). */
const AiMelodyTaskResultSchema = z.object({ lyricsFirst: z.record(z.string(), z.array(z.string())).optional(), ai: AiMelodyResultSchema }).strict();

/** The song a task is on (an error for a task on no song: a bug). */
function songIdOf(task: TaskRow): string {
  if (task.songId === null) throw new Error(`task ${task.id} (${task.kind}) is on no song`);
  return task.songId;
}

/** The song with the task's result in it. */
function resultInto(task: TaskRow, song: Song): Song {
  if (task.kind === 'aiMelody') {
    const r = AiMelodyTaskResultSchema.parse(task.result);
    return applyAiMelody(r.lyricsFirst ? applyLyricsFirst(song, r.lyricsFirst) : song, r.ai);
  }
  if (task.kind === 'writeLyrics') {
    // Lyrics first ({ lyricsFirst }), or words written to a melody (section → lines: tasks before 2026-11-27).
    const first = LyricsFirstResultSchema.safeParse(task.result);
    return first.success ? applyLyricsFirst(song, first.data.lyricsFirst) : applyWrittenLyrics(song, WrittenLyricsSchema.parse(task.result));
  }
  if (task.kind === 'sing') {
    const result = SingResultSchema.parse(task.result);
    checkUnchanged(parseSong(JSON.parse(task.input)), song, result);
    // Sing covers the sections it sang: the other sections keep their takes; its drop chops replace the song's.
    // The lead keeps the melody as written; what was sung is recorded apart (owner 2026-12-06).
    const sung = applySungVocals(song, result, { partial: true, keepWritten: true });
    const withChops = result.chops ? withDropChops(sung, result.chops) : sung;
    if (result.resung === undefined) return withChops;
    // A lines re-sing: the effects of its sections that are not rendered again from the new take go (effectsAfterResing);
    // the others are rendered again by the vocalFx run apply starts.
    const drop = new Set(effectsAfterResing(withChops, result.resung).drop);
    return parseSong({ ...withChops, aiArtifacts: withChops.aiArtifacts.filter((a) => !drop.has(a.id)) });
  }
  if (task.kind === 'adlibs') {
    const result = SingResultSchema.parse(task.result);
    checkUnchanged(parseSong(JSON.parse(task.input)), song, result);
    return applyAdlibTakes(song, result.takes);
  }
  if (task.kind === 'writeRapLyrics') return applyRapLyrics(song, WriteRapLyricsResultSchema.parse(task.result).rapLyrics);
  if (task.kind === 'transcribe') {
    const result = SingResultSchema.parse(task.result);
    const { segment } = TranscribeOptionsSchema.parse(task.options);
    if (Object.keys(result.melody).join() !== segment || result.takes.length > 0) throw new Error(`a transcribe result must hold ${segment} only and no takes`);
    try {
      checkUnchanged(parseSong(JSON.parse(task.input)), song, result);
    } catch (err) {
      if (err instanceof SongChangedError) throw new SongChangedError(err.detail, TRANSCRIBE_CHANGED);
      throw err;
    }
    return applySungVocals(song, result, { partial: true });
  }
  if (task.kind === 'aceLayer') return applyAceLayer(song, AceLayerResultSchema.parse(task.result));
  if (task.kind === 'transcribeTrack') return transcribedInto(song, TranscribeTrackResultSchema.parse(task.result));
  if (task.kind === 'cleanTrack') return cleanedInto(song, CleanTrackResultSchema.parse(task.result));
  if (task.kind === 'vocalFx') return vocalFxInto(song, VocalFxResultSchema.parse(task.result));
  throw new Error(`unknown task kind ${String(task.kind)}`);
}

/** A done castingPerformance task's judges-pending stage timeline (its result, with the music it picked). */
/** A song's genre, which the judges' tastes need. */
function genreOf(song: Song): string {
  if (!song.genre) throw new Error('casting: the song has no genre, which the judges\' votes need');
  return song.genre;
}

/** The verdict the engine is given for the judges-pending scene, which shows no verdict (no vote lines, no standing). */
const PENDING_VERDICT = { outcome: 'notThisTime', votes: { ice: 'no', nicky: 'no', love: 'no', bob: 'no' } } as const;

function pendingTimelineOf(performance: TaskRow): PendingStageTimeline {
  PerformanceResultSchema.parse(performance.result);
  const timeline = storedCastingTimeline(performance.result);
  if (timeline.format !== 'stage' || !('judgesPending' in timeline)) throw new Error(`casting performance ${performance.id} has no judges-pending stage timeline`);
  return timeline as unknown as PendingStageTimeline;
}

/** The owner's latest finished task of a kind on a song, or undefined. */
function latestDone(store: SongsStore, ownerId: string, songId: string, kind: TaskKind): TaskRow | undefined {
  return store
    .listTasks(ownerId, '')
    .filter((t) => t.kind === kind && t.songId === songId && t.state === 'done')
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
}

/** How often the words being written go to the open pages at most (an event per streamed token would flood them). */
export const DRAFT_EVERY_MS = 120;

/** Sends the latest draft at most every DRAFT_EVERY_MS; `flush` sends the one still waiting at once. */
export function draftPublisher(send: (d: LyricsDraft) => void): { publish: (d: LyricsDraft) => void; flush: () => void } {
  let waiting: LyricsDraft | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (waiting !== undefined) send(waiting);
    waiting = undefined;
  };
  return {
    publish: (d) => {
      waiting = d;
      timer ??= setTimeout(flush, DRAFT_EVERY_MS);
    },
    flush,
  };
}
