// Transcribe an uploaded vocal (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): a Vocals-group
// uploaded track's notes, read by the hum service from its stored take. Pitch only (no words): the hum service in click
// mode at the song's tempo with the first beat at 0 s, as Transcribe melody reads a section without lyrics; the notes
// stay in seconds from the clip's start (so they move with the clip) at sung pitch, snapped to the song's key. Notes
// shorter than 0.05 s are left out. The result goes into the song with setUserAudioNotes.
//
// Steps: recording (the take decoded to WAV), hum (the hum service's notes).

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { setUserAudioNotes } from '@casperaki/arrangement';
import { beatsPerBar, timeSignatureOf, userAudioTracks, type Song } from '@casperaki/song-schema';

import type { TaskStep } from '../store.js';
import { CancelledError, SongChangedError } from './singTask.js';
import { decodeToWav, snapToKey } from './transcribeTask.js';

/** The shortest note kept (seconds): shorter ones are breaths and clicks. */
export const MIN_NOTE_SEC = 0.05;

export const TranscribeTrackOptionsSchema = z.object({ track: z.string().min(1) }).strict();
export type TranscribeTrackOptions = z.infer<typeof TranscribeTrackOptionsSchema>;

const NoteSchema = z.object({ onsetSec: z.number().min(0), offsetSec: z.number().min(0), midi: z.number().int().min(0).max(127) }).strict();
export const TranscribeTrackResultSchema = z.object({ track: z.string().min(1), notes: z.array(NoteSchema).min(1) }).strict();
export type TranscribeTrackResult = z.infer<typeof TranscribeTrackResultSchema>;

const HumAnswerSchema = z.object({ notes: z.array(z.object({ onsetSec: z.number(), offsetSec: z.number(), midi: z.number() })) });

export interface TranscribeTrackContext {
  /** The song as it was when the task started. */
  readonly input: Song;
  readonly options: TranscribeTrackOptions;
  /** BRAIN_VOCAL_TAKES_DIR: where the uploaded track's take is. */
  readonly takesDir: string;
  /** The task's own files folder. */
  readonly filesDir: string;
  readonly humServiceUrl: string;
  readonly ffmpegBin: string;
  readonly signal: AbortSignal;
  readonly setSteps: (steps: TaskStep[]) => void;
  readonly now: () => string;
}

const LABELS = { recording: 'Reading the recording', hum: 'Hearing the notes' } as const;
type StepId = keyof typeof LABELS;

/** Runs Transcribe on an uploaded vocal: its notes. */
export async function runTranscribeTrack(ctx: TranscribeTrackContext): Promise<TranscribeTrackResult> {
  const { track } = ctx.options;
  const upload = userAudioTracks(ctx.input).find((a) => a.attachedTo.instrument === track);
  if (!upload) throw new Error(`the song has no uploaded track "${track}"`);
  if (upload.attachedTo.group !== 'vocals') throw new Error(`"${track}" is not in the Vocals group: only vocals are transcribed`);
  const steps = new Map<StepId, TaskStep>((Object.keys(LABELS) as StepId[]).map((id) => [id, { id, label: LABELS[id], state: 'waiting' }]));
  const publish = () => ctx.setSteps([...steps.values()]);
  const run = async <T>(id: StepId, fn: () => Promise<{ value: T; text: string }>): Promise<T> => {
    if (ctx.signal.aborted) throw new CancelledError();
    const startedAt = ctx.now();
    steps.set(id, { id, label: LABELS[id], state: 'running', startedAt });
    publish();
    try {
      const { value, text } = await fn();
      steps.set(id, { id, label: LABELS[id], state: 'done', startedAt, finishedAt: ctx.now(), text });
      publish();
      return value;
    } catch (err) {
      steps.set(id, { id, label: LABELS[id], state: 'failed', startedAt, finishedAt: ctx.now(), text: err instanceof Error ? err.message : String(err) });
      publish();
      throw err;
    }
  };

  const wav = await run('recording', async () => {
    const src = join(ctx.takesDir, `${upload.output.sha256}.ogg`);
    if (!existsSync(src)) throw new Error(`the recording of "${track}" (${upload.output.sha256}.ogg) is missing from the takes`);
    mkdirSync(ctx.filesDir, { recursive: true });
    const dest = join(ctx.filesDir, 'recording.wav');
    await decodeToWav(ctx.ffmpegBin, src, dest, 1);
    return { value: dest, text: `${upload.output.durationSeconds?.toFixed(1) ?? '?'} s` };
  });

  const notes = await run('hum', async () => {
    const form = new FormData();
    form.append('audio', new Blob([readFileSync(wav)], { type: 'audio/wav' }), 'voice.wav');
    form.append('mode', 'click');
    form.append('bpm', String(ctx.input.bpm));
    form.append('firstBeatSec', '0');
    // the song's metre, so the service counts its bars (the notes come back in seconds)
    const ts = timeSignatureOf(ctx.input);
    form.append('beats_per_bar', String(beatsPerBar(ts)));
    form.append('time_signature', ts);
    const res = await fetch(`${ctx.humServiceUrl.replace(/\/+$/u, '')}/transcribe`, { method: 'POST', body: form, signal: ctx.signal });
    if (!res.ok) throw new Error(`the hum service answered ${res.status}: ${await res.text()}`);
    const heard = HumAnswerSchema.parse(await res.json()).notes;
    const value = heard
      .filter((n) => n.offsetSec - n.onsetSec >= MIN_NOTE_SEC && n.onsetSec >= 0)
      .map((n) => ({ onsetSec: n.onsetSec, offsetSec: n.offsetSec, midi: snapToKey(Math.round(n.midi), ctx.input.key) }));
    if (value.length === 0) throw new Error(`No notes were heard in ${track}.`);
    return { value, text: `${value.length} notes (${heard.length} heard)` };
  });
  return TranscribeTrackResultSchema.parse({ track, notes });
}

/** The message a transcribeTrack result fails with when its track is gone (deleted, or no longer a vocal). */
export const TRANSCRIBE_TRACK_GONE = 'The uploaded vocal was removed or changed while its notes were being written out: transcribe it again';

/** The song with a transcribeTrack result's notes on its uploaded vocal. A changed song (SongChangedError: the task
 *  fails, it is not tried again) when that track is gone or no longer in the Vocals group. */
export function transcribedInto(song: Song, result: TranscribeTrackResult): Song {
  const r = TranscribeTrackResultSchema.parse(result);
  const upload = userAudioTracks(song).find((a) => a.attachedTo.instrument === r.track);
  if (!upload) throw new SongChangedError(`the song has no uploaded track "${r.track}"`, TRANSCRIBE_TRACK_GONE);
  if (upload.attachedTo.group !== 'vocals') throw new SongChangedError(`"${r.track}" is no longer in the Vocals group`, TRANSCRIBE_TRACK_GONE);
  return setUserAudioNotes(song, r.track, r.notes);
}
