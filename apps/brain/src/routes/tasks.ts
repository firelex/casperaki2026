// Background tasks on the owner's songs (src/tasks/tasks.ts).
//
//   GET  /api/tasks                -> { tasks: TaskJson[] }  unfinished tasks and those finished in the last day
//   POST /api/tasks { kind, songId, song } -> 201 { task }   song = the editor's working copy
//   POST /api/tasks { kind: 'transcribe', songId, song, segment, recording: { name, type, data }, hasBacking }
//   POST /api/tasks { kind: 'transcribeTrack', songId, song, track }   an uploaded vocal's notes (src/sing/transcribeTrackTask.ts)
//                                  -> 201 { task }   Transcribe melody: a recording of one section (data: base64 of the
//                                     file, any format ffmpeg reads, at most 10 MB decoded; 413 when larger), sung or
//                                     hummed along from the section's first beat; hasBacking: music plays behind the voice
//   POST /api/tasks { kind: 'aceLayer', songId, song, instrument, words?, range?: { startBar, endBar }, sectionKinds?: [kind], hears?: 'song' | 'chordsAndDrums', hearsTracks?: [track],
//                     rapWords?: { section: lines } (instrument 'rap': every section's words; 'words' its style),
//                                     sections?: [name], lyrics?, voice? }  (instrument 'adlibs': lyrics and voice required)
//                                  -> 201 { task }   Add ACE layer: one instrument part played over the song by ACE-Step,
//                                     for the whole song or the selected bars (src/ace/aceLayerTask.ts)
//   POST /api/tasks { kind: 'sing', songId, song, singerId, sections?, lines? } -> 201 { task }   Sing with a singer (GET
//                                     /api/singers), the chosen sections only (none: every section with a melody)
//   POST /api/tasks { kind: 'writeRapLyrics', songId, song, style, sections } -> 201 { task }   the rap's words of those
//                                     sections, written by the language model (result { rapLyrics: section → lines })
//   POST /api/tasks { kind: 'vocalFx', songId, song, place? } -> 201 { task }   Add vocal FX: effect patches on the sung lead
//                                     (place: exactly these moments, approved, added: 400 invalid_place / invalid_options)
//                                     (src/vocalFx/vocalFxTask.ts; 400 no_takes when no section's lead take plays);
//                                     previews: GET /api/songs/:songId/vocal-fx/:fxId/:which (src/routes/vocalFx.ts)
//   POST /api/songs/ai             { genre, key, bpm, seed, title? } -> { task } a new song written with the AI (a task on
//                                     no song: its steps as it goes; done: madeSongId, the new song)
//   POST /api/tasks/:id/apply      -> { task, songId, result } a ready result saved into the song (its new id);
//                                     result: what the task made (writeLyrics: section → lines)
//   POST /api/tasks/:id/retry      -> { task }                a failed task started again
//   POST /api/tasks/:id/cancel     -> { task }                a running task cancelled (fails with "Cancelled")
//   GET  /api/tasks/:id/files/:stage/:name -> a file a step of the task made (step.files lists "<stage>/<name>")
//
// TaskJson: { id, kind, songId (null for a task on no song), title, state, message?, startedAt, finishedAt?,
// steps: TaskStep[], singerId? } (TaskStep: src/store.ts; kinds: writeLyrics, aiMelody (Write melody with the AI: types), writeRapLyrics, sing, transcribe, aceLayer, speakingVoice (a singer's speaking voice, on no song,
// titled "<singer>: speaking voice"), addSinger:
// started by POST /api/singers, src/routes/singers.ts, titled with the singer's name; done when the singer is stored).

import { browserMp3 } from '../audio/browserMp3.js';
import { Router, type Response } from 'express';
import { z } from 'zod';

import { parseSong } from '@casperaki/song-schema';

import type { TaskRow } from '../store.js';
import type { SongsStore } from '../store.js';
import { MAX_RECORDING_BYTES } from '../sing/transcribeTask.js';
import { AddSingerOptionsSchema } from '../singers/addSingerTask.js';
import { AiSongOptionsSchema } from '../aiSong/aiSongTask.js';
import { SpeakingVoiceOptionsSchema } from '../singers/speakingVoiceTask.js';
import { TaskError, type BackgroundTasks, type SingOptions } from '../tasks/tasks.js';
import { VocalFxPlaceSchema } from '../vocalFx/vocalFxTask.js';
import { LyricsFirstResultSchema } from '../lyrics/lyricsFirst.js';
import { ownerOf } from './songs.js';

const KEEP_MS = 24 * 3600_000;

const StartBody = z.union([
  z.object({ kind: z.literal('writeLyrics'), songId: z.string().min(1), song: z.unknown(), types: z.array(z.string().min(1)).min(1).optional(), about: z.string().optional() }).strict(),
  z.object({ kind: z.literal('sing'), songId: z.string().min(1), song: z.unknown(), singerId: z.string().min(1), sections: z.array(z.string().min(1)).min(1).optional(), lines: z.unknown().optional() }).strict(),
  z.object({ kind: z.literal('writeRapLyrics'), songId: z.string().min(1), song: z.unknown(), style: z.string(), sections: z.array(z.string().min(1)).min(1) }).strict(),
  z
    .object({
      kind: z.literal('transcribe'),
      songId: z.string().min(1),
      song: z.unknown(),
      segment: z.string().min(1),
      recording: z.object({ name: z.string(), type: z.string(), data: z.string().min(1) }).strict(),
      hasBacking: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('transcribeTrack'), songId: z.string().min(1), song: z.unknown(), track: z.string().min(1) }).strict(),
  // Add vocal FX; `place`: render exactly these moments (the piano roll's Add vocal effect, Approve in every Chorus),
  // checked in full by the task's VocalFxOptionsSchema.
  z.object({ kind: z.literal('vocalFx'), songId: z.string().min(1), song: z.unknown(), place: z.array(VocalFxPlaceSchema).min(1).optional() }).strict(),
  // Sing ad-libs: the song's Ad-libs lane sung by the singer its ad-libs settings name.
  z.object({ kind: z.literal('adlibs'), songId: z.string().min(1), song: z.unknown() }).strict(),
  z.object({ kind: z.literal('aiMelody'), songId: z.string().min(1), song: z.unknown(), types: z.array(z.string().min(1)).min(1) }).strict(),
  z.object({ kind: z.literal('cleanTrack'), songId: z.string().min(1), song: z.unknown(), track: z.string().min(1), separate: z.boolean(), dereverb: z.boolean(), chain: z.boolean() }).strict(),
  // The ACE layer's own options (instrument, words, range) are checked by the task (AceLayerOptionsSchema).
  z.object({ kind: z.literal('aceLayer'), songId: z.string().min(1), song: z.unknown(), instrument: z.string(), words: z.string().optional(), range: z.unknown().optional(), sectionKinds: z.unknown().optional(), sections: z.unknown().optional(), lyrics: z.unknown().optional(), voice: z.unknown().optional(), rapWords: z.unknown().optional(), hears: z.unknown().optional(), hearsTracks: z.unknown().optional() }).strict(),
]);

/** An AI song's task: its title once named (the first step's text), else the one asked for, else "New song". */
function aiSongTitle(t: TaskRow): string {
  const named = t.steps.find((s) => s.id === 'title' && s.state === 'done')?.text;
  return named ?? AiSongOptionsSchema.parse(t.options).title ?? 'New song';
}

/** A task as pages see it; `title` is its song's (an Add a singer task, on no song, is titled with the singer's name). */
export function taskJson(t: TaskRow, title: string) {
  return {
    id: t.id,
    kind: t.kind,
    songId: t.songId,
    title: t.kind === 'addSinger' ? AddSingerOptionsSchema.parse(t.options).name : t.kind === 'aiSong' ? aiSongTitle(t) : t.kind === 'speakingVoice' ? `${SpeakingVoiceOptionsSchema.parse(t.options).name}: speaking voice` : title,
    state: t.state,
    ...(t.message !== null ? { message: t.message } : {}),
    startedAt: t.startedAt,
    ...(t.finishedAt !== null ? { finishedAt: t.finishedAt } : {}),
    steps: t.steps,
    // A new song written with the AI, once made: its song.
    ...(t.kind === 'aiSong' && t.state === 'done' ? { madeSongId: z.object({ songId: z.string().min(1) }).parse(t.result).songId } : {}),
    // Add a singer: the singer it makes.
    ...(t.kind === 'addSinger' ? { singerId: AddSingerOptionsSchema.parse(t.options).singerId } : {}),
    ...(t.kind === 'speakingVoice' ? { singerId: SpeakingVoiceOptionsSchema.parse(t.options).singerId } : {}),
    // The singer a Sing sang with (its dialog preselects it for Sing again).
    ...(t.kind === 'sing' && t.options && typeof (t.options as { singerId?: unknown }).singerId === 'string' ? { singerId: (t.options as { singerId: string }).singerId } : {}),
  };
}

export function createTasksRouter({ store, tasks, now, ffmpegBin }: { store: SongsStore; tasks: BackgroundTasks; now: () => Date; ffmpegBin: string }): Router {
  const router = Router();
  const titled = (owner: string, t: TaskRow) => taskJson(t, t.songId === null ? '' : (store.getProject(owner, t.songId)?.title ?? ''));

  router.get('/api/tasks', (req, res) => {
    const owner = ownerOf(req);
    const since = new Date(now().getTime() - KEEP_MS).toISOString();
    res.json({ tasks: store.listTasks(owner, since).map((t) => taskJson(t, t.title)) });
  });

  router.post('/api/tasks', (req, res) => {
    const body = StartBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    let song;
    try {
      song = parseSong(body.data.song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    }
    const owner = ownerOf(req);
    const b = body.data;
    if (b.kind === 'transcribe') {
      const recording = Buffer.from(b.recording.data, 'base64');
      if (recording.length === 0) return res.status(400).json({ error: 'no_recording', message: 'The recording is empty.' });
      if (recording.length > MAX_RECORDING_BYTES) {
        return res.status(413).json({ error: 'recording_too_large', message: `The recording is larger than ${MAX_RECORDING_BYTES / 1024 / 1024} MB: bring one section, not the whole song.` });
      }
      return answer(res, () =>
        res.status(201).json({ task: titled(owner, tasks.start(owner, b.songId, b.kind, song, { segment: b.segment, recording, hasBacking: b.hasBacking })) }),
      );
    }
    if (b.kind === 'aiMelody') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startAiMelody(owner, b.songId, song, b.types)) }));
    if (b.kind === 'adlibs') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startAdlibs(owner, b.songId, song)) }));
    if (b.kind === 'cleanTrack') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startCleanTrack(owner, b.songId, song, { track: b.track, separate: b.separate, dereverb: b.dereverb, chain: b.chain })) }));
    if (b.kind === 'vocalFx') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startVocalFx(owner, b.songId, song, b.place !== undefined ? { place: b.place } : undefined)) }));
    if (b.kind === 'transcribeTrack') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startTranscribeTrack(owner, b.songId, song, b.track)) }));
    if (b.kind === 'aceLayer') {
      const { instrument, words, range, sectionKinds, sections, lyrics, voice, rapWords, hears, hearsTracks } = b;
      return answer(res, () =>
        res.status(201).json({ task: titled(owner, tasks.startAceLayer(owner, b.songId, song, { instrument, ...(words !== undefined ? { words } : {}), ...(range !== undefined ? { range } : {}), ...(sectionKinds !== undefined ? { sectionKinds } : {}), ...(sections !== undefined ? { sections } : {}), ...(lyrics !== undefined ? { lyrics } : {}), ...(voice !== undefined ? { voice } : {}), ...(rapWords !== undefined ? { rapWords } : {}), ...(hears !== undefined ? { hears } : {}), ...(hearsTracks !== undefined ? { hearsTracks } : {}) } as Parameters<BackgroundTasks['startAceLayer']>[3])) }),
      );
    }
    if (b.kind === 'sing') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startSing(owner, b.songId, song, b.singerId, b.sections, b.lines as SingOptions['lines'])) }));
    if (b.kind === 'writeRapLyrics') return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startWriteRapLyrics(owner, b.songId, song, { style: b.style, sections: b.sections })) }));
    if (b.kind === 'writeLyrics' && (b.types || b.about !== undefined)) return answer(res, () => res.status(201).json({ task: titled(owner, tasks.startWriteLyrics(owner, b.songId, song, b.types, b.about)) }));
    return answer(res, () => res.status(201).json({ task: titled(owner, tasks.start(owner, b.songId, b.kind, song)) }));
  });

  // A new song written with the AI (the New song dialog's Creativity: AI): a task on no song; its result is { songId }.
  router.post('/api/songs/ai', (req, res) => answer(res, () => res.status(201).json({ task: titled(ownerOf(req), tasks.startAiSong(ownerOf(req), req.body)) })));

  router.post('/api/tasks/:id/apply', (req, res) => {
    const owner = ownerOf(req);
    return answer(res, () => {
      const { task, songId } = tasks.apply(owner, req.params.id);
      return res.json({ task: titled(owner, task), songId, result: task.result });
    });
  });

  router.post('/api/tasks/:id/retry', (req, res) => {
    const owner = ownerOf(req);
    return answer(res, () => res.json({ task: titled(owner, tasks.retry(owner, req.params.id)) }));
  });

  router.post('/api/tasks/:id/cancel', (req, res) => {
    const owner = ownerOf(req);
    return answer(res, () => res.json({ task: titled(owner, tasks.cancel(owner, req.params.id)) }));
  });

  // The lyric writer's reasoning of the song's last Write lyrics, one per answer (the Lyrics window's Reasoning tab, owner
  // 2026-12-11); empty when that run kept none (before 2026-12-11) or the song's lyrics were never written.
  router.get('/api/songs/:id/lyrics-reasoning', (req, res) => {
    const owner = ownerOf(req);
    // Any address of the song: its project id, or a version it has or had (a page may ask just as the song moves on).
    const project = store.findProject(owner, req.params.id);
    if (!project) return res.status(404).json({ error: 'not_found', message: 'No such song.' });
    const task = store.lastTask(owner, project.songId, 'writeLyrics');
    const result = task ? LyricsFirstResultSchema.safeParse(task.result) : undefined;
    res.json({ reasoning: result?.success ? (result.data.reasoning ?? []) : [] });
  });

  // A WAV is sent as MP3 (audio/browserMp3.ts); any other file as it is.
  router.get('/api/tasks/:id/files/:stage/:name', async (req, res) => {
    const owner = ownerOf(req);
    let path: string;
    try {
      path = tasks.stepFile(owner, req.params.id, req.params.stage, req.params.name);
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
    if (!/\.wav$/iu.test(path)) return res.sendFile(path);
    res.type('audio/mpeg').sendFile(await browserMp3(ffmpegBin, path));
  });

  return router;
}

/** Runs a handler, answering a TaskError with its status (anything else is a bug and is thrown). */
function answer(res: Response, handler: () => unknown) {
  try {
    return handler();
  } catch (err) {
    if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
    throw err;
  }
}
