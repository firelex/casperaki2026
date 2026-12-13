// The assistant's jobs (docs/superpowers/specs/2026-12-06-assistant-starts-jobs-design.md): Sing, Write lyrics, Add AI
// track … are checked here with the task manager's own checks (nothing starts), then the page starts them through
// the buttons' own save-then-start path (a `startJob` page action). Listing and cancelling read the task store.

import type { SongsStore, TaskKind } from '../store.js';
import { TaskError, type BackgroundTasks, type JobRequest } from '../tasks/tasks.js';

/** What the job tools need of the brain; absent when the assistant runs without the task manager. */
export interface JobsContext {
  readonly ownerId: string;
  /** The open song's project. */
  readonly songId: string;
  readonly tasks: Pick<BackgroundTasks, 'check' | 'cancel' | 'adlibRange'>;
  readonly store: Pick<SongsStore, 'listTasks' | 'getTask'>;
  /** The singers the owner can sing with (the Singers page's list). */
  readonly singers: () => readonly { readonly id: string; readonly name: string; readonly description: string; readonly own: boolean }[];
  readonly now: () => Date;
}

/** The editor's names for the jobs (the Tasks menu's, apps/web/src/api/tasks.ts TASK_LABELS). */
export const JOB_LABELS: Readonly<Partial<Record<TaskKind, string>>> = {
  writeLyrics: 'Write lyrics',
  writeRapLyrics: 'Write rap lyrics',
  sing: 'Sing',
  adlibs: 'Sing ad-libs',
  transcribe: 'Transcribe melody',
  transcribeTrack: 'Write out the notes',
  cleanTrack: 'Clean up',
  aceLayer: 'Add AI track',
  vocalFx: 'Add vocal FX',
};

/** How far back list_jobs looks (the Tasks menu keeps a day). */
const KEEP_MS = 24 * 3600_000;

/** A job the tool was asked for, checked: a TaskError (taken, unknown singer, no melody …) is thrown with its message. */
export function checkJob(jobs: JobsContext, song: Parameters<BackgroundTasks['check']>[2], job: JobRequest): void {
  try {
    jobs.tasks.check(jobs.ownerId, jobs.songId, song, job);
  } catch (err) {
    if (err instanceof TaskError) throw new JobRefused(err.message);
    throw err;
  }
}

/** A job that cannot start; the tools turn it into a ToolError for the model. */
export class JobRefused extends Error {}

export function singersText(jobs: JobsContext): string {
  const singers = jobs.singers();
  if (singers.length === 0) return 'The user has no singers.';
  return singers.map((s) => `${s.name} [${s.id}]${s.own ? ' (the user\'s own)' : ''}: ${s.description}`).join('\n');
}

/** A singer id the model gave, or a refusal listing the singers. */
export function requireSinger(jobs: JobsContext, singerId: string): void {
  if (!jobs.singers().some((s) => s.id === singerId)) throw new JobRefused(`There is no singer "${singerId}". Singers:\n${singersText(jobs)}`);
}

export function jobsText(jobs: JobsContext): string {
  const since = new Date(jobs.now().getTime() - KEEP_MS).toISOString();
  const mine = jobs.store
    .listTasks(jobs.ownerId, since)
    .filter((t) => t.songId === jobs.songId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  if (mine.length === 0) return 'No jobs on this song in the last day.';
  const state = (s: string) => (s === 'running' ? 'running' : s === 'ready' ? 'finished, going into the song when playback stops' : s === 'done' ? 'finished and in the song' : s);
  return mine
    .map((t) => `${JOB_LABELS[t.kind] ?? t.kind} [${t.id}]: ${state(t.state)}, started ${t.startedAt}${t.finishedAt ? `, ended ${t.finishedAt}` : ''}${t.message ? ` — ${t.message}` : ''}`)
    .join('\n');
}

/** Cancels a running job of this song. */
export function cancelJob(jobs: JobsContext, jobId: string): string {
  const task = jobs.store.getTask(jobs.ownerId, jobId);
  if (!task || task.songId !== jobs.songId) throw new JobRefused(`This song has no job "${jobId}" (list_jobs lists them).`);
  try {
    jobs.tasks.cancel(jobs.ownerId, jobId);
  } catch (err) {
    if (err instanceof TaskError) throw new JobRefused(err.message);
    throw err;
  }
  return `Cancelled ${JOB_LABELS[task.kind] ?? task.kind}.`;
}
