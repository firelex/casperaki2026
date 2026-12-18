import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

/**
 * The progress window of the three ways to write a new song (owner 2026-12-18): Casperaki, AI and Hum. It lists the
 * journey's steps, ticks each one off when it is done, lights the one under way (with its time so far) and shows the
 * reason on a step that failed. "Hide" closes the window; what is under way goes on (an AI song in the Tasks menu).
 */
export interface ProgressStep {
  readonly label: string;
  readonly state: 'waiting' | 'running' | 'done' | 'failed';
  /** When it started (ISO time or epoch ms), for its timer. */
  readonly startedAt?: string | number;
  /** What it found, or why it failed. */
  readonly text?: string;
}

export interface SongProgressDialogProps {
  /** The journey: "Casperaki", "AI" or "Hum". */
  readonly journey: string;
  readonly steps: readonly ProgressStep[];
  /** Why the journey stopped, when it is not on a step (the request itself failed). */
  readonly error?: string;
  /** Closes the window (the work goes on where it can). */
  onHide(): void;
}

const seconds = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

export function SongProgressDialog({ journey, steps, error, onHide }: SongProgressDialogProps) {
  const running = steps.some((s) => s.state === 'running');
  const now = useNow(running);
  const failed = error !== undefined || steps.some((s) => s.state === 'failed');
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onHide())}>
      <DialogContent className="w-[min(460px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none">
        <div className="flex items-baseline justify-between border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{failed ? 'The song could not be written' : 'Writing your song'}</DialogTitle>
          <span className="text-[13px] text-white/55">{journey}</span>
        </div>
        <DialogDescription className="sr-only">The steps of writing the new song, ticked off as they are done.</DialogDescription>
        <ol className="flex flex-col gap-3 px-5 py-5" aria-live="polite">
          {steps.map((s) => {
            const started = s.startedAt === undefined ? undefined : typeof s.startedAt === 'number' ? s.startedAt : Date.parse(s.startedAt);
            return (
              <li key={s.label} className="flex flex-col gap-0.5">
                <span className={`flex items-center gap-3 text-[15px] ${s.state === 'waiting' ? 'text-white/45' : s.state === 'failed' ? 'text-err' : 'text-white'}`}>
                  <span aria-hidden className={`w-4 text-center ${s.state === 'running' ? 'animate-pulse text-accent' : ''}`}>
                    {s.state === 'done' ? '✓' : s.state === 'running' ? '●' : s.state === 'failed' ? '✕' : '○'}
                  </span>
                  <span className="flex-1">{s.label}</span>
                  {s.state === 'running' && started !== undefined ? <span className="text-[13px] tabular-nums text-white/55">{seconds(Math.max(0, (now - started) / 1000))}</span> : null}
                </span>
                {s.text && (s.state === 'failed' || s.state === 'done') ? (
                  <span className={`pl-7 text-[13px] ${s.state === 'failed' ? 'text-err' : 'text-white/55'}`}>{s.text}</span>
                ) : null}
              </li>
            );
          })}
        </ol>
        {error !== undefined ? (
          <p className="px-5 pb-4 text-[14px] text-err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end border-t border-line/60 px-5 py-3">
          <button type="button" onClick={onHide} className="h-9 rounded-full px-4 text-[14px] text-white/80 hover:text-white">
            {failed ? 'Close' : 'Hide'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
