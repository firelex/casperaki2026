/**
 * Brain `singers` API — matches `apps/brain/src/routes/singers.ts`: the singers Sing can sing with (the built-in
 * ones, then the user's own), adding a singer from a recording, and deleting one of the user's own.
 */
import type { BackgroundTask } from './tasks';
import { BrainError, defaultBrainClient, type BrainErrorBody } from './client';

/** How an added singer's voice reference was chosen. */
export type ReferenceChoice = 'beginning' | 'best';
export const REFERENCE_LABELS: Readonly<Record<ReferenceChoice, string>> = { beginning: 'The beginning', best: 'The best stretch' };
export const REFERENCE_HINTS: Readonly<Record<ReferenceChoice, string>> = {
  beginning: 'the first 8 to 12 seconds of singing, ending at a pause',
  best: 'the 8 to 12 seconds of the most continuous singing anywhere in the recording, ending at a pause',
};

export interface SingerReference {
  readonly choice: ReferenceChoice;
  /** In the voice once its silences are cut. */
  readonly startSeconds: number;
  readonly endSeconds: number;
  /** In the recording as uploaded. */
  readonly recordingStartSeconds: number;
  readonly recordingEndSeconds: number;
  readonly seconds: number;
}

export interface SingerInfo {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Where the voice came from (and its licence). */
  readonly source: string;
  /** The singer's voice reference, to listen to. */
  readonly previewUrl: string;
  /** One the user added from their own recording (only they see it). */
  readonly own: boolean;
  /** Own singers: a short line sung in the new voice. */
  readonly testLineUrl?: string;
  readonly reference?: SingerReference;
  /** Own singers: how the voice reference was transcribed (its words, or "la la la"). */
  readonly transcription?: 'words' | 'la';
  /** The voice the singer speaks in (casting videos), or null when it has none yet. */
  readonly speaking: SpeakingVoiceInfo | null;
}

/** A singer's speaking voice: described from the singing and the closest of several candidates kept ("matched"), or
 *  the user's own description ("described"). */
export interface SpeakingVoiceInfo {
  readonly description: string;
  readonly madeBy: 'matched' | 'described';
  readonly seed: number;
  readonly sampleUrl: string;
  readonly candidates: readonly { readonly seed: number; readonly score: number | null; readonly url: string }[];
}

/** Why a speaking-voice description cannot be sent (in words for the user), or undefined when it can. */
export function speakingDescriptionProblem(description: string): string | undefined {
  if (!description.trim()) return 'Describe the voice.';
  if (description.trim().length > 300) return 'Describe the voice in at most 300 characters.';
  return undefined;
}

/** The kinds of voice a singer is added as. */
export type SingerVoice = 'female' | 'male';

/** What the Add a singer form sends. */
export interface AddSingerForm {
  readonly file: File | undefined;
  /** The kind of voice: the brain names the singer after it ("Female singer 3", owner 2026-11-28). */
  readonly voice: SingerVoice | undefined;
  readonly rightToUse: boolean;
  /** The file is a full song: separate its vocals first. */
  readonly fullSong: boolean;
  readonly reference: ReferenceChoice | undefined;
}

export const MAX_RECORDING_MINUTES = 5;

/** The file's extension (lowercase), or undefined when its name has none. */
export function extensionOf(name: string): string | undefined {
  const m = /\.([a-z0-9]{1,8})$/iu.exec(name);
  return m ? m[1]!.toLowerCase() : undefined;
}

/** Why the form cannot be sent yet (in words for the user), or undefined when it can. */
export function addSingerProblem(f: AddSingerForm): string | undefined {
  if (!f.file) return 'Choose a recording.';
  if (!extensionOf(f.file.name)) return 'Choose a file whose name ends in its type (for example .wav or .mp3).';
  if (!f.voice) return 'Choose a female or a male voice.';
  if (!f.reference) return 'Choose how the voice reference is picked.';
  if (!f.rightToUse) return 'Tick "I have the right to use this voice".';
  return undefined;
}

/** What a singer sounds like singing, to listen to when choosing one (the Sing window; owner 2026-11-28): its test
 *  line, or a built-in singer's voice reference (it has no test line). */
export function singerSample(s: SingerInfo): { url: string; what: 'test line' | 'voice reference' } {
  return s.testLineUrl ? { url: s.testLineUrl, what: 'test line' } : { url: s.previewUrl, what: 'voice reference' };
}

/** Where an added singer's voice reference came from, in words. */
export function referenceText(r: SingerReference): string {
  const at = (s: number) => `${s.toFixed(1)} s`;
  return `${REFERENCE_LABELS[r.choice]}: ${r.seconds.toFixed(1)} s, from ${at(r.recordingStartSeconds)} to ${at(r.recordingEndSeconds)} of the recording`;
}

export const singersQueryKey = ['singers'] as const;

export const singersApi = {
  list: (signal?: AbortSignal) => defaultBrainClient.get<{ singers: SingerInfo[] }>('/api/singers', { signal }),
  /** Starts Add a singer: the recording goes as the request body, the rest in the query. */
  add: async (f: AddSingerForm, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<{ task: BackgroundTask }> => {
    const problem = addSingerProblem(f);
    if (problem) throw new Error(problem);
    const q = new URLSearchParams({
      voice: f.voice!,
      rightToUse: f.rightToUse ? '1' : '0',
      fullSong: f.fullSong ? '1' : '0',
      reference: f.reference!,
      extension: extensionOf(f.file!.name)!,
    });
    const res = await fetchImpl(`/api/singers?${q}`, { method: 'POST', headers: { 'content-type': f.file!.type || 'application/octet-stream', accept: 'application/json' }, body: f.file! });
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      throw new BrainError(res.status, undefined, `Adding the singer failed (${res.status}): ${text.slice(0, 200)}`);
    }
    if (!res.ok) {
      const err = body as BrainErrorBody | undefined;
      throw new BrainError(res.status, err, err?.message ?? err?.error ?? `Adding the singer failed (${res.status})`);
    }
    return body as { task: BackgroundTask };
  },
  remove: (id: string) => defaultBrainClient.delete<{ deleted: string }>(`/api/singers/${encodeURIComponent(id)}`),
  /** A new description of one of the user's own singers. */
  describe: (id: string, description: string) =>
    defaultBrainClient.put<{ id: string; description: string }>(`/api/singers/${encodeURIComponent(id)}/description`, { description: description.trim() }),
  /** A new name: an added singer's, or a built-in singer's for this user only. */
  rename: (id: string, name: string) => defaultBrainClient.put<{ id: string; name: string }>(`/api/singers/${encodeURIComponent(id)}/name`, { name }),
  /** Makes the singer's speaking voice: from the singing (no description) or from the user's own description. */
  makeSpeakingVoice: (id: string, description?: string) =>
    defaultBrainClient.post<{ task: BackgroundTask }>(`/api/singers/${encodeURIComponent(id)}/speaking-voice`, description === undefined ? {} : { description: description.trim() }),
  /** Makes another of the singer's candidate voices its speaking voice. */
  chooseSpeakingVoice: (id: string, seed: number) =>
    defaultBrainClient.post<{ speaking: SpeakingVoiceInfo }>(`/api/singers/${encodeURIComponent(id)}/speaking-voice/choose`, { seed }),
};
