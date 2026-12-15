// Waiting for a job step (Write lyrics, Sing) in the route check and the rehearsal (Plan 2b Task 4): a job step is done
// when the jobs it started have finished and their results are in the song, so the next step sees the song as the jobs
// left it. A job's result may start another job (Sing on a Dance song starts Add vocal FX when its takes go in:
// brain tasks.ts apply), so every job started since the step began is waited for, the later ones too. A failed job
// throws with its error.

/** A job as the waiter sees it. 'ready': finished, its result not yet in the song. */
export interface JobView {
  readonly id: string;
  readonly label: string;
  readonly state: 'running' | 'ready' | 'done' | 'failed';
  /** Why it failed (the brain's task message). */
  readonly message?: string;
}

export interface JobWaitDeps {
  /** The jobs now, those from before the step included. */
  list(): Promise<readonly JobView[]>;
  /** Puts a ready job's result into the song (the route check, which has no Studio page to do it). Absent: the Studio
   *  page puts it in by itself, and a ready job is waited for like a running one. */
  apply?(id: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/** How often the jobs are looked at, and how long a job step may take at most (Sing of a whole song takes minutes). */
export const JOB_POLL_MS = 3000;
export const JOB_TIMEOUT_MS = 60 * 60_000;

/**
 * Waits until every job not in `known` (the jobs before the step) is done, applying ready ones when `deps.apply` is
 * given. Throws when the step started no job, when one fails (with its error), or after `timeoutMs`. Returns the jobs
 * the step started, done.
 */
export async function waitForStepJobs(deps: JobWaitDeps, o: { readonly step: string; readonly known: ReadonlySet<string>; readonly pollMs?: number; readonly timeoutMs?: number }): Promise<JobView[]> {
  const pollMs = o.pollMs ?? JOB_POLL_MS;
  const deadline = deps.now() + (o.timeoutMs ?? JOB_TIMEOUT_MS);
  for (;;) {
    const fresh = (await deps.list()).filter((j) => !o.known.has(j.id));
    if (fresh.length === 0) throw new Error(`${o.step}: the step started no job`);
    const failed = fresh.filter((j) => j.state === 'failed');
    if (failed.length > 0) {
      throw new Error(`${o.step}: ${failed.map((j) => `the job ${j.label} (${j.id}) failed: ${j.message === undefined ? 'the brain gave no reason' : j.message}`).join('; ')}`);
    }
    if (fresh.every((j) => j.state === 'done')) return fresh;
    // a result that stays ready after it was put in fails at the time limit like a job that never finishes
    if (deps.apply !== undefined) for (const j of fresh.filter((x) => x.state === 'ready')) await deps.apply(j.id);
    if (deps.now() > deadline) {
      throw new Error(`${o.step}: still waiting after ${Math.round((o.timeoutMs ?? JOB_TIMEOUT_MS) / 60_000)} minutes for ${fresh.filter((j) => j.state !== 'done').map((j) => `${j.label} [${j.state}]`).join(', ')}`);
    }
    await deps.sleep(pollMs);
  }
}
