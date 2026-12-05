// What the live casting shows while it gets ready: the logo, a spinner and the steps in plain words, each ticked off
// as it finishes. The steps follow what the scene still waits for (the live host's pending labels).

export type StepState = 'waiting' | 'active' | 'done';
export interface LoadingStep {
  readonly label: string;
  readonly state: StepState;
  readonly detail?: string;
}

export interface LoadingProgress {
  /** The show's manifest has arrived (the brain prepared the casting). */
  readonly manifest: boolean;
  /** The soundtrack is downloaded and decoded. */
  readonly sound: boolean;
  /** What the scene still waits for (pendingLabels). */
  readonly pending: readonly string[];
  /** The warm-up, once it has started. */
  readonly warm: { readonly done: number; readonly total: number } | null;
}

/** What the overall bar counts, beside the steps: the soundtrack's download as it arrives, the scene's loads as they
 *  finish (of those asked for so far), the warm-up's moments. */
export interface PercentProgress {
  readonly manifest: boolean;
  readonly sound: boolean;
  /** The soundtrack's bytes arrived, 0 to 1 (its size is known from the server). */
  readonly soundFraction: number;
  readonly pending: readonly string[];
  /** The scene's loads: finished, and asked for so far (more may still be asked for). */
  readonly scene: { readonly done: number; readonly seen: number };
  readonly warm: { readonly done: number; readonly total: number } | null;
}

/** Each part's share of the bar (the show's preparing on the server is one request: a fixed slice). */
const SHARES = { manifest: 10, sound: 25, scene: 35, warm: 30 } as const;

/** The whole loading, 0 to 100, from what is known: it only moves forward as the parts finish. */
export function loadingPercent(p: PercentProgress): number {
  const sound = p.sound ? 1 : Math.min(1, Math.max(0, p.soundFraction));
  const scene = p.warm !== null ? 1 : p.scene.seen > 0 ? p.scene.done / p.scene.seen : 0;
  const warm = p.warm ? p.warm.done / p.warm.total : 0;
  const total = (p.manifest ? SHARES.manifest : 0) + SHARES.sound * sound + SHARES.scene * scene + SHARES.warm * warm;
  return Math.round(Math.min(100, total));
}

/** The scene's own wait for its people (useAvatars' label). */
const AVATARS = 'building the avatars';

export function loadingSteps(p: LoadingProgress): LoadingStep[] {
  const started = p.manifest;
  const sceneDone = started && p.pending.length === 0 && (p.warm !== null || p.sound);
  const step = (label: string, active: boolean, done: boolean, detail?: string): LoadingStep => ({
    label,
    state: done ? 'done' : active ? 'active' : 'waiting',
    ...(detail === undefined ? {} : { detail }),
  });
  return [
    step('Preparing the show', !p.manifest, p.manifest),
    step('Loading the soundtrack', started && !p.sound, p.sound),
    step('Building the singers and judges', started && p.pending.includes(AVATARS), started && !p.pending.includes(AVATARS) && (sceneDone || p.pending.length > 0)),
    step('Setting the stage', started && p.pending.some((l) => l !== AVATARS), sceneDone),
    step('Warming up the lights', p.warm !== null, false, p.warm ? `${p.warm.done} of ${p.warm.total}` : undefined),
  ];
}

export function LoadingCard({ steps, percent }: { steps: readonly LoadingStep[]; percent: number }) {
  return (
    <div className="flex w-[min(92vw,420px)] flex-col items-center gap-6 rounded-2xl bg-black/70 px-8 py-8 text-white shadow-2xl">
      <img src="/brand/casperaki-logo.svg" alt="Casperaki" className="h-6 w-auto animate-pulse" />
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/15 border-t-[#ff3d6e]" role="status" aria-label="Loading" />
      <div className="flex w-full items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-[#ff3d6e] transition-[width] duration-300" style={{ width: `${percent}%` }} />
        </div>
        <span className="w-10 text-right font-mono text-[12px] text-white/70">{percent}%</span>
      </div>
      <ul className="flex w-full flex-col gap-2.5">
        {steps.map((s) => (
          <li key={s.label} data-state={s.state} className={`flex items-center gap-3 text-[15px] ${s.state === 'waiting' ? 'text-white/35' : s.state === 'active' ? 'text-white' : 'text-white/70'}`}>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center">
              {s.state === 'done' ? (
                <span className="text-[#5ee09a]">✓</span>
              ) : s.state === 'active' ? (
                <span className="h-2.5 w-2.5 animate-ping rounded-full bg-[#ff3d6e]" />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-white/30" />
              )}
            </span>
            <span className="flex-1">{s.label}</span>
            {s.detail ? <span className="font-mono text-[12px] text-white/60">{s.detail}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
