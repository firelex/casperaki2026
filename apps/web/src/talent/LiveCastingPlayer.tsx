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
  CastingVideoPropsChecked,
  continueRender,
  delayRender,
  liveReady,
  liveRendererInfo,
  type LiveRendererInfo,
  pendingLabels,
  resetLive,
  setLiveConfig,
  showTime,
  warmLive,
  type CastingVideoProps,
} from '@casperaki/video/live';

import type { LiveCastingManifest } from '../api/liveCasting';
import { LiveClock } from './liveClock';
import { LoadingCard, loadingPercent, loadingSteps } from './LoadingCard';
import { warmUpTimes } from './warmUp';

/** The player draws at the display's pace; the scene takes its time from useVideoConfig's fps. */
const LIVE_FPS = 60;
const COMPONENTS: Record<string, ComponentType<CastingVideoProps>> = { CastingVideo, CastingVideoPortrait };

type Phase = { kind: 'loading'; waitingFor: string[]; sound: boolean; soundFraction: number; scene: { done: number; seen: number }; warm: { done: number; total: number } | null } | { kind: 'ready' } | { kind: 'playing' } | { kind: 'paused' } | { kind: 'ended' } | { kind: 'failed'; message: string };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Starts the soundtrack at the clock's time (the clock follows the audio context). */
function startSound(a: { ctx: AudioContext; buffer: AudioBuffer | null; source: AudioBufferSourceNode | null; clock: LiveClock }): void {
  if (!a.buffer) throw new Error('The live player: the soundtrack is not decoded yet.');
  const source = a.ctx.createBufferSource();
  source.buffer = a.buffer;
  source.connect(a.ctx.destination);
  source.start(0, a.clock.seconds);
  a.source = source;
}

const clockText = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** Draws the frame at `t` at once (both React roots flushed, then the three.js scene). */
function drawAt(t: number): void {
  flushSyncThree(() => flushSync(() => showTime(t)));
  advanceLive(t * 1000);
}

/** The scene's props, checked; an unknown composition is an error. */
function sceneOf(manifest: LiveCastingManifest): { Scene: ComponentType<CastingVideoProps>; props: CastingVideoProps } {
  const Scene = COMPONENTS[manifest.compositionId];
  if (!Scene) throw new Error(`The live player cannot play the composition "${manifest.compositionId}" (it plays ${Object.keys(COMPONENTS).join(', ')}).`);
  return { Scene, props: CastingVideoPropsChecked.parse(manifest.props) };
}

/** Releases `onCommit` once the scene beside it has committed (its loaders and its canvas have asked to be waited for). */
/** The players started on this page so far: a player's late clean-up must not undo the next one's set-up. */
let generation = 0;

function Committed({ onCommit }: { onCommit: () => void }) {
  useEffect(onCommit, [onCommit]);
  return null;
}

export function LiveCastingPlayer({ manifest, stats }: { manifest: LiveCastingManifest; stats: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading', waitingFor: [], sound: false, soundFraction: 0, scene: { done: 0, seen: 0 }, warm: null });
  const [scene] = useState(() => sceneOf(manifest));
  const [scale, setScale] = useState(1);
  const [fps, setFps] = useState(0);
  const [info, setInfo] = useState<LiveRendererInfo | null>(null);
  /** Seconds from opening the player to Play being offered (shown with ?stats). */
  const [loadSeconds, setLoadSeconds] = useState<number | null>(null);
  const [openedAt] = useState(() => performance.now());
  /** The loading bar never goes back (the scene may ask for more loads as it goes). */
  const shownPercent = useRef(0);
  /** Where the show is (the seek bar), updated a few times a second while it plays. */
  const [now, setNow] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const audio = useRef<{ ctx: AudioContext; buffer: AudioBuffer | null; source: AudioBufferSourceNode | null; clock: LiveClock } | null>(null);
  const failed = useRef(false);
  const starting = useRef(false);

  /** Stops everything and shows why: the sound never plays on under an error. */
  const fail = useCallback((err: unknown) => {
    failed.current = true;
    const a = audio.current;
    if (a?.source) {
      a.source.stop();
      a.source = null;
    }
    if (a?.clock.running) a.clock.pause();
    setPhase({ kind: 'failed', message: message(err) });
  }, []);

  // One effect owns the player's life, so leaving the page undoes it in order: the loading and the sound stop, then
  // the scene unmounts and the live host forgets everything.
  useEffect(() => {
    const el = stage.current;
    if (!el) throw new Error('LiveCastingPlayer: the stage element is missing');
    let live = true;
    const mine = ++generation;
    failed.current = false;
    // A player that left moments ago may not have finished clearing the live host (its clean-up waits for React).
    resetLive();
    setLiveConfig({
      width: manifest.width,
      height: manifest.height,
      fps: LIVE_FPS,
      durationInFrames: Math.ceil(manifest.durationSeconds * LIVE_FPS),
      staticBase: manifest.filesBase,
      sharedBase: manifest.sharedBase,
      localFiles: manifest.localFiles,
      dpr: Math.min(window.devicePixelRatio, 2),
    });
    const ctx = new AudioContext();
    audio.current = { ctx, buffer: null, source: null, clock: new LiveClock(ctx) };

    // The scene gets a React root of its own, as in the fast renderer: outside the app's StrictMode, whose double
    // mounting builds each avatar twice (the avatar builder refuses that: "shareOneSkeleton was already called").
    // Readiness waits for the scene to commit first: a new root renders later, and until then nothing has asked to be
    // waited for.
    const committed = delayRender('the scene');
    const { Scene, props } = scene;
    // A fresh element per root: the previous player's root may still be unmounting from the stage.
    const host = document.createElement('div');
    host.style.position = 'absolute';
    host.style.inset = '0';
    el.appendChild(host);
    const root = createRoot(host, { onUncaughtError: (err) => live && fail(err) });
    root.render(
      <>
        <Scene {...props} />
        <Committed onCommit={() => continueRender(committed)} />
      </>,
    );

    // The scene's loads: every one it has asked for so far, and how many of those have finished.
    const askedFor = new Set<string>();
    const poll = setInterval(() => {
      if (!live) return;
      const pending = pendingLabels();
      for (const l of pending) askedFor.add(l);
      setPhase((p) => (p.kind === 'loading' ? { ...p, waitingFor: pending, scene: { done: askedFor.size - new Set(pending).size, seen: askedFor.size } } : p));
    }, 250);
    const abort = new AbortController();
    const sound = (async () => {
      const res = await fetch(manifest.audioUrl, { signal: abort.signal });
      if (!res.ok || !res.body) throw new Error(`The soundtrack did not load (${res.status} from ${manifest.audioUrl}).`);
      // Read as it arrives, so the bar follows the download (the server gives its size).
      const size = Number(res.headers.get('content-length'));
      const chunks: Uint8Array[] = [];
      let got = 0;
      for (const reader = res.body.getReader(); ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.byteLength;
        if (live && size > 0) setPhase((p) => (p.kind === 'loading' ? { ...p, soundFraction: got / size } : p));
      }
      const bytes = new Uint8Array(got);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.byteLength;
      }
      const buffer = await ctx.decodeAudioData(bytes.buffer);
      if (live && audio.current) audio.current.buffer = buffer;
      if (live) setPhase((p) => (p.kind === 'loading' ? { ...p, sound: true } : p));
    })();
    Promise.all([liveReady(), sound])
      .then(async () => {
        // Each arrangement of the sets (each segment's start and end) shown once without drawing, and its shaders
        // compiled in the background: without it the first shot of each set froze the picture for seconds.
        const times = warmUpTimes(scene.props.input.timeline.segments, manifest.durationSeconds);
        for (const [i, t] of times.entries()) {
          if (!live || failed.current) return;
          setPhase((p) => (p.kind === 'loading' ? { ...p, waitingFor: [], warm: { done: i, total: times.length } } : p));
          flushSyncThree(() => flushSync(() => showTime(t)));
          await liveReady();
          await warmLive();
        }
        if (!live || failed.current) return;
        drawAt(0);
        setLoadSeconds((performance.now() - openedAt) / 1000);
        setPhase((p) => (p.kind === 'loading' ? { kind: 'ready' } : p));
      })
      .catch((err: unknown) => live && fail(err));

    return () => {
      live = false;
      clearInterval(poll);
      abort.abort();
      audio.current?.source?.stop();
      audio.current = null;
      void ctx.close();
      // React cannot unmount a root while it is rendering (this clean-up runs inside the app's render): right after it.
      queueMicrotask(() => {
        root.unmount();
        host.remove();
        if (generation === mine) resetLive();
      });
    };
  }, [manifest, scene, fail, openedAt]);

  // Fit the composition into the window.
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / manifest.width, (window.innerHeight - 72) / manifest.height));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [manifest]);

  // Draw the frame for the audio's time whenever a new one is due.
  useEffect(() => {
    if (phase.kind !== 'playing') return;
    let raf = 0;
    let drawn = 0;
    let since = performance.now();
    let lastShown = -1;
    const tick = () => {
      const a = audio.current;
      if (!a) return;
      const t = a.clock.seconds;
      if (t >= manifest.durationSeconds) {
        a.source?.stop();
        a.source = null;
        a.clock.pause();
        setNow(manifest.durationSeconds);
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
        fail(err);
        return;
      }
      const now = performance.now();
      if (Math.floor(t * 4) !== Math.floor(lastShown * 4)) {
        lastShown = t;
        setNow(t);
      }
      if (now - since >= 1000) {
        setFps(Math.round((drawn * 1000) / (now - since)));
        setInfo(liveRendererInfo());
        drawn = 0;
        since = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase.kind, manifest, fail]);

  const play = useCallback(async () => {
    // One start at a time: a second click before the audio resumed started a second copy of the soundtrack.
    if (starting.current) return;
    const a = audio.current;
    if (!a?.buffer) throw new Error('The live player: Play before the soundtrack was decoded.');
    starting.current = true;
    try {
      await a.ctx.resume();
    } finally {
      starting.current = false;
    }
    if (audio.current !== a || failed.current) return;
    startSound(a);
    a.clock.start();
    setPhase({ kind: 'playing' });
  }, []);

  /** Jumps to `t`: playing on from there when playing, else showing that moment (an ended show becomes paused). */
  const seek = useCallback(
    (t: number) => {
      const a = audio.current;
      if (!a?.buffer) return;
      const at = Math.min(Math.max(0, t), manifest.durationSeconds - 0.05);
      const playing = a.source !== null;
      if (playing) {
        a.source!.stop();
        a.source = null;
      }
      a.clock.seek(at);
      drawAt(at);
      setNow(at);
      if (playing) startSound(a);
      else setPhase((p) => (p.kind === 'ended' ? { kind: 'paused' } : p));
    },
    [manifest],
  );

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
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b0910]">
            <LoadingCard
              steps={loadingSteps({ manifest: true, sound: phase.sound, pending: phase.waitingFor, warm: phase.warm })}
              percent={(shownPercent.current = Math.max(shownPercent.current, loadingPercent({ manifest: true, sound: phase.sound, soundFraction: phase.soundFraction, pending: phase.waitingFor, scene: phase.scene, warm: phase.warm })))}
            />
          </div>
        ) : null}
        {phase.kind === 'failed' ? <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-8 text-center text-red-300">{phase.message}</div> : null}
        {stats && loadSeconds !== null ? (
          <div className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 font-mono text-[12px] text-white">
            ready in {loadSeconds.toFixed(1)} s{phase.kind === 'playing' ? ` · ${fps} fps` : ''}
            {info ? ` · ${info.shaders} shaders · ${info.drawCalls} draws · ${Math.round(info.triangles / 1000)}k tris` : ''}
          </div>
        ) : null}
      </div>
      {phase.kind === 'ready' || phase.kind === 'playing' || phase.kind === 'paused' || phase.kind === 'ended' ? (
        <div className="flex items-center gap-3" style={{ width: Math.min(manifest.width * scale, 960) }}>
          <span className="w-12 text-right font-mono text-[12px] text-white/70">{clockText(now)}</span>
          <input
            type="range"
            aria-label="Seek"
            className="flex-1 accent-[#ff3d6e]"
            min={0}
            max={manifest.durationSeconds}
            step={0.1}
            value={now}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <span className="w-12 font-mono text-[12px] text-white/70">{clockText(manifest.durationSeconds)}</span>
        </div>
      ) : null}
      <div className="flex gap-3">
        {phase.kind === 'ready' || phase.kind === 'paused' ? (
          <button type="button" className="rounded-full bg-white px-6 py-2 font-semibold text-black" onClick={() => void play().catch(fail)}>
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
