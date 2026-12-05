// The live casting player (docs/superpowers/specs/2026-12-05-realtime-casting-design.md, "The live player"): the
// casting scene from @casperaki/video (the one the MP4 export renders) drawn in the browser, its time taken from the
// audio clock on every animation frame. The scene's `remotion` imports reach the live host through Vite aliases
// (vite.config.ts). Nothing falls back: a load that fails stops the player with its message.
import { flushSync as flushSyncThree } from '@react-three/fiber';
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  advanceLive,
  CastingVideo,
  CastingVideoPortrait,
  CastingVideoPropsSchema,
  liveReady,
  pendingLabels,
  resetLive,
  setLiveConfig,
  showTime,
  warmLive,
  type CastingVideoProps,
} from '@casperaki/video/live';

import type { LiveCastingManifest } from '../api/liveCasting';
import { LiveClock } from './liveClock';
import { warmUpTimes } from './warmUp';

/** The player draws at the display's pace; the scene takes its time from useVideoConfig's fps. */
const LIVE_FPS = 60;
const COMPONENTS: Record<string, ComponentType<CastingVideoProps>> = { CastingVideo, CastingVideoPortrait };

type Phase = { kind: 'loading'; waitingFor: string[] } | { kind: 'ready' } | { kind: 'playing' } | { kind: 'paused' } | { kind: 'ended' } | { kind: 'failed'; message: string };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Draws the frame at `t` at once (both React roots flushed, then the three.js scene). */
function drawAt(t: number): void {
  flushSyncThree(() => flushSync(() => showTime(t)));
  advanceLive(t * 1000);
}

/** The scene's props, checked; an unknown composition is an error. */
function sceneOf(manifest: LiveCastingManifest): { Scene: ComponentType<CastingVideoProps>; props: CastingVideoProps } {
  const Scene = COMPONENTS[manifest.compositionId];
  if (!Scene) throw new Error(`The live player cannot play the composition "${manifest.compositionId}" (it plays ${Object.keys(COMPONENTS).join(', ')}).`);
  return { Scene, props: CastingVideoPropsSchema.parse(manifest.props) };
}

export function LiveCastingPlayer({ manifest, stats }: { manifest: LiveCastingManifest; stats: boolean }) {
  // The live host is configured before the scene renders, and forgotten when the player goes (StrictMode mounts twice).
  const [configured, setConfigured] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading', waitingFor: [] });
  const [scene] = useState(() => sceneOf(manifest));
  const [scale, setScale] = useState(1);
  const [fps, setFps] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const audio = useRef<{ ctx: AudioContext; buffer: AudioBuffer | null; source: AudioBufferSourceNode | null; clock: LiveClock } | null>(null);

  useEffect(() => {
    setLiveConfig({
      width: manifest.width,
      height: manifest.height,
      fps: LIVE_FPS,
      durationInFrames: Math.ceil(manifest.durationSeconds * LIVE_FPS),
      staticBase: manifest.filesBase,
      dpr: Math.min(window.devicePixelRatio, 2),
    });
    const ctx = new AudioContext();
    audio.current = { ctx, buffer: null, source: null, clock: new LiveClock(ctx) };
    setConfigured(true);
    return () => {
      audio.current?.source?.stop();
      void ctx.close();
      audio.current = null;
      resetLive();
      setConfigured(false);
    };
  }, [manifest]);

  // The scene gets a React root of its own, as in the fast renderer: outside the app's StrictMode, whose double
  // mounting builds each avatar twice (the avatar builder refuses that: "shareOneSkeleton was already called").
  useEffect(() => {
    if (!configured) return;
    const el = stage.current;
    if (!el) throw new Error('LiveCastingPlayer: the stage element is missing');
    const { Scene, props } = scene;
    const root = createRoot(el, { onUncaughtError: (err) => setPhase({ kind: 'failed', message: message(err) }) });
    root.render(<Scene {...props} />);
    return () => root.unmount();
  }, [configured, scene]);

  // Fit the composition into the window.
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / manifest.width, (window.innerHeight - 72) / manifest.height));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [manifest]);

  // Wait for the scene's files and the soundtrack.
  useEffect(() => {
    if (!configured) return;
    let live = true;
    const poll = setInterval(() => live && setPhase((p) => (p.kind === 'loading' ? { kind: 'loading', waitingFor: pendingLabels() } : p)), 400);
    const sound = (async () => {
      const res = await fetch(manifest.audioUrl);
      if (!res.ok) throw new Error(`The soundtrack did not load (${res.status} from ${manifest.audioUrl}).`);
      const a = audio.current;
      if (!a) return;
      a.buffer = await a.ctx.decodeAudioData(await res.arrayBuffer());
    })();
    Promise.all([liveReady(), sound])
      .then(async () => {
        // Every arrangement of sets drawn once, then every texture and shader of what is still hidden sent to the GPU:
        // without it the first shot of each set froze the picture for seconds.
        for (const t of warmUpTimes(scene.props.input.timeline.segments, manifest.durationSeconds)) {
          if (!live) return;
          drawAt(t);
          await liveReady();
          await new Promise((r) => requestAnimationFrame(r));
        }
        await warmLive();
        if (!live) return;
        drawAt(0);
        setPhase({ kind: 'ready' });
      })
      .catch((err: unknown) => live && setPhase({ kind: 'failed', message: message(err) }));
    return () => {
      live = false;
      clearInterval(poll);
    };
  }, [configured, manifest]);

  // Draw the frame for the audio's time whenever a new one is due.
  useEffect(() => {
    if (phase.kind !== 'playing') return;
    let raf = 0;
    let drawn = 0;
    let since = performance.now();
    const tick = () => {
      const a = audio.current;
      if (!a) return;
      const t = a.clock.seconds;
      if (t >= manifest.durationSeconds) {
        a.source?.stop();
        a.source = null;
        a.clock.pause();
        setPhase({ kind: 'ended' });
        return;
      }
      try {
        let changed = false;
        flushSyncThree(() => flushSync(() => (changed = showTime(t))));
        if (changed) {
          advanceLive(t * 1000);
          drawn++;
        }
      } catch (err) {
        a.source?.stop();
        setPhase({ kind: 'failed', message: message(err) });
        return;
      }
      const now = performance.now();
      if (now - since >= 1000) {
        setFps(Math.round((drawn * 1000) / (now - since)));
        drawn = 0;
        since = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase.kind, manifest]);

  const play = useCallback(async () => {
    const a = audio.current;
    if (!a?.buffer) throw new Error('The live player: Play before the soundtrack was decoded.');
    await a.ctx.resume();
    const source = a.ctx.createBufferSource();
    source.buffer = a.buffer;
    source.connect(a.ctx.destination);
    source.start(0, a.clock.seconds);
    a.source = source;
    a.clock.start();
    setPhase({ kind: 'playing' });
  }, []);

  const pause = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    a.source?.stop();
    a.source = null;
    a.clock.pause();
    setPhase({ kind: 'paused' });
  }, []);

  return (
    <div className="flex flex-col items-center gap-3">
      <div style={{ width: manifest.width * scale, height: manifest.height * scale, overflow: 'hidden', position: 'relative', background: '#000' }}>
        <div ref={stage} style={{ width: manifest.width, height: manifest.height, transform: `scale(${scale})`, transformOrigin: '0 0', position: 'absolute', top: 0, left: 0 }} />
        {phase.kind === 'loading' ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 text-white/80">
            Loading{phase.waitingFor.length ? `: ${phase.waitingFor.join(', ')}` : '…'}
          </div>
        ) : null}
        {phase.kind === 'failed' ? <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-8 text-center text-red-300">{phase.message}</div> : null}
        {stats && phase.kind === 'playing' ? <div className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 font-mono text-[12px] text-white">{fps} fps</div> : null}
      </div>
      <div className="flex gap-3">
        {phase.kind === 'ready' || phase.kind === 'paused' ? (
          <button type="button" className="rounded-full bg-white px-6 py-2 font-semibold text-black" onClick={() => void play().catch((err: unknown) => setPhase({ kind: 'failed', message: message(err) }))}>
            {phase.kind === 'ready' ? 'Play' : 'Resume'}
          </button>
        ) : null}
        {phase.kind === 'playing' ? (
          <button type="button" className="rounded-full bg-white/15 px-6 py-2 text-white" onClick={pause}>
            Pause
          </button>
        ) : null}
        {phase.kind === 'ended' ? <span className="text-white/70">The end.</span> : null}
      </div>
    </div>
  );
}
