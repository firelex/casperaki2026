// ACE Music Flash (on the Spark, reached through a tunnel: ACE_MUSIC_URL) asked for a score only: the melody and
// chords of a song in ABC notation, no audio ("abc": true, "music": false). The service answers only requests to a
// loopback host, so the brain reaches it through `ssh -L` (deploy/datigator/start.sh).
//
// API: POST /api/sessions starts a song; GET /api/sessions/{id} gives its status (created, queued, running, complete,
// failed, stopped); GET /api/sessions/{id}/events?since=N lists what happened since event N (its errors, the score's
// progress); POST /api/sessions/{id}/score gives the finished score.
//
// The song's metre goes as ACE's `timesignature` (the session API's name for ACE-Step's time_signature parameter: the
// beats it counts in a bar, 4 in common time, 3 in three-four, 6 eighths in six-eight), so a waltz is written in
// three-four and a jig in six-eight.

import { beatsPerBar, beatsPerPulse, parseTimeSignature, type TimeSignature } from '@casperaki/song-schema';

export interface ScoreRequest {
  /** What the song should sound like (style, voice, tempo). */
  readonly caption: string;
  /** The lyrics with section tags ("[Verse]"). */
  readonly lyrics: string;
  readonly bpm: number;
  /** "C major", "A minor". */
  readonly keyscale: string;
  /** Seconds. */
  readonly duration: number;
  readonly seed: number;
  /** The song's metre: the score is written in it. */
  readonly timeSignature: TimeSignature;
}

/** ACE-Step's time signature for a metre: the beats it counts in a bar (quarter notes, or the six eighths of a bar
 *  that pulses in dotted quarters). */
const aceTimeSignature = (ts: TimeSignature): number => (beatsPerPulse(ts) === 1 ? beatsPerBar(ts) : beatsPerBar(ts) * 2);

export interface AceMusicClient {
  /** The finished score. `onTokens`: how many score tokens are written so far. */
  writeScore(request: ScoreRequest, signal: AbortSignal, onTokens?: (tokens: number) => void): Promise<string>;
}

/** How long a score may take: it takes 3 to 20 seconds; past this the service is stuck or busy with another song. */
export const SCORE_TIMEOUT_MS = 180_000;
const POLL_MS = 500;

interface EventsAnswer {
  readonly status: string;
  readonly events: readonly { readonly seq: number; readonly event: string; readonly message?: string; readonly stage?: string; readonly tokens?: number }[];
}

export function aceMusicClient(baseUrl: string, opts: { readonly fetchImpl?: typeof fetch; readonly pollMs?: number; readonly timeoutMs?: number } = {}): AceMusicClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const pollMs = opts.pollMs ?? POLL_MS;
  const timeoutMs = opts.timeoutMs ?? SCORE_TIMEOUT_MS;
  const base = baseUrl.replace(/\/+$/u, '');
  const call = async <T>(path: string, init: RequestInit, signal: AbortSignal): Promise<T> => {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, { ...init, signal });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new Error(`The AI songwriter (ACE Music Flash at ${base}) could not be reached: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new Error(`The AI songwriter answered ${res.status} to ${path}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  };
  return {
    async writeScore(request, signal, onTokens) {
      const deadline = Date.now() + timeoutMs;
      const { timeSignature, ...asked } = request;
      const started = await call<{ id?: unknown }>(
        '/api/sessions',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...asked, timesignature: aceTimeSignature(parseTimeSignature(timeSignature)), abc: true, music: false }) },
        signal,
      );
      if (typeof started.id !== 'string') throw new Error(`The AI songwriter started a song without an id: ${JSON.stringify(started).slice(0, 200)}`);
      let since = 0;
      let lastError: string | undefined;
      for (;;) {
        // Queued behind another song, it has no events yet (the service answers 400 for them).
        const { status } = await call<{ status?: unknown }>(`/api/sessions/${started.id}`, { method: 'GET' }, signal);
        if (typeof status !== 'string') throw new Error(`The AI songwriter's song ${started.id} has no status`);
        if (status !== 'created' && status !== 'queued') {
          const answer = await call<EventsAnswer>(`/api/sessions/${started.id}/events?since=${since}`, { method: 'GET' }, signal);
          for (const e of answer.events) {
            since = Math.max(since, e.seq);
            if (e.event === 'error') lastError = e.message ?? 'no reason given';
            if (e.event === 'lm_progress' && e.stage === 'abc' && typeof e.tokens === 'number') onTokens?.(e.tokens);
          }
          // More events waiting (at most 256 come at a time): read them before looking at the status again.
          if (answer.events.length > 0 && status !== 'complete') continue;
        }
        if (status === 'complete') {
          // The finished score (the events do not always carry it: score-only songs can end without "abc_final").
          const score = await call<{ abc?: unknown; source?: unknown }>(`/api/sessions/${started.id}/score`, { method: 'POST' }, signal);
          if (score.source !== 'song') throw new Error(`The AI songwriter's song ${started.id} has no score of its own (source: ${String(score.source)})`);
          if (typeof score.abc !== 'string' || !score.abc.trim()) throw new Error(`The AI songwriter's song ${started.id} finished with an empty score`);
          return score.abc;
        }
        if (status === 'failed' || status === 'stopped') throw new Error(`The AI songwriter's song ${started.id} ended as ${status}${lastError ? `: ${lastError}` : ''}`);
        if (Date.now() > deadline) throw new Error(`The AI songwriter took more than ${timeoutMs / 1000} s to write the score (song ${started.id}, ${status})`);
        await new Promise((r) => setTimeout(r, pollMs));
      }
    },
  };
}
