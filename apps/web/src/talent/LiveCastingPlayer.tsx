// The live casting player (docs/superpowers/specs/2026-12-05-realtime-casting-design.md, "The live player"): the
// casting scene from @casperaki/video (the one the MP4 export renders) drawn in the browser, its time taken from the
// audio clock on every animation frame. The scene's `remotion` imports reach the live host through Vite aliases
// (vite.config.ts). Nothing falls back: a load that fails stops the player with its message.
//
// A judges-pending casting (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md) plays at once: the
// performance piece from 0, the hold piece from the performance's end (its tail looped) until the judges' part arrives,
// then the final timeline and the judges' piece; arrived late, the timeline is moved later and the hold hands over to
// the late judges' piece at the shifted first line (judgesTiming.ts). An old casting plays its one soundtrack as before.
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
  getLiveConfig,
  judgesSegment,
  liveReady,
  liveRendererInfo,
  type LiveRendererInfo,
  PANEL_ENTRY,
  pendingLabels,
  resetLive,
  setLiveConfig,
  shiftJudges,
  showTime,
  warmLive,
  type CastingVideoProps,
} from '@casperaki/video/live';

import type { LiveCastingJudges, LiveCastingManifest } from '../api/liveCasting';
import { canAutoStart, clockText, finalTimelineProps, judgesArrived, pendingSchedule, pictureTime, seekLimit, showEnd, singleSchedule, sourcesAt, totalText, type Piece, type ShowSchedule, type SourceStart } from './judgesTiming';
import { LiveClock } from './liveClock';
import { LoadingCard, loadingPercent, loadingSteps } from './LoadingCard';
import { judgesWarmUpTimes, warmUpTimes } from './warmUp';
import { checkSoundtrackLength, ExportCancelled, exportFileName, exportUnsupported, pickMp4File, renderMp4, sceneCanvases, writeMp4 } from './exportMp4';

/** The player draws at the display's pace; the scene takes its time from useVideoConfig's fps. */
const LIVE_FPS = 60;
const COMPONENTS: Record<string, ComponentType<CastingVideoProps>> = { CastingVideo, CastingVideoPortrait };

type Phase = { kind: 'loading'; waitingFor: string[]; sound: boolean; soundFraction: number; scene: { done: number; seen: number }; warm: { done: number; total: number } | null } | { kind: 'ready' } | { kind: 'playing' } | { kind: 'paused' } | { kind: 'ended' } | { kind: 'failed'; message: string };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A piece playing (or scheduled): its source and its gain (the fades). */
interface Playing {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/** The player's sound: the clock, the decoded pieces, the pieces playing, and when each piece plays (null until the
 *  sound is decoded). */
interface Sound {
  ctx: AudioContext;
  clock: LiveClock;
  buffers: Partial<Record<Piece, AudioBuffer>>;
  sources: Map<Piece, Playing>;
  schedule: ShowSchedule | null;
}

const PIECE_WORDS: Readonly<Record<Piece, string>> = { performance: 'the soundtrack', hold: 'the hold piece', judges: 'the judges’ piece', late: 'the late judges’ piece' };
const allPieces = () => true;
/** A piece started or stopped mid-sound ramps in or out this fast, so it does not click. */
const CLICK_FADE = 0.03;

/** Schedules where a piece fades out and stops (`now` is the context's time `s` was planned at). */
function scheduleEnd(p: Playing, s: SourceStart, now: number): void {
  if (s.stopInSeconds === undefined) return;
  const stopAt = now + s.stopInSeconds;
  const fadeFrom = s.fadeOutInSeconds === undefined ? Math.max(now, stopAt - CLICK_FADE) : now + s.fadeOutInSeconds;
  p.gain.gain.setValueAtTime(1, fadeFrom);
  p.gain.gain.linearRampToValueAtTime(0, stopAt);
  p.source.stop(stopAt);
}

/** Starts one piece as planned (`now` is the context's time `s` was planned at). */
function startPiece(a: Sound, s: SourceStart, now: number): void {
  const buffer = a.buffers[s.piece];
  if (!buffer) throw new Error(`The live player: ${PIECE_WORDS[s.piece]} is not decoded yet.`);
  if (!s.loop && s.offsetSeconds >= buffer.duration) return;
  const source = a.ctx.createBufferSource();
  source.buffer = buffer;
  if (s.loop) {
    source.loop = true;
    source.loopStart = s.loop.startSeconds;
    source.loopEnd = s.loop.endSeconds;
  }
  const gain = a.ctx.createGain();
  source.connect(gain);
  gain.connect(a.ctx.destination);
  const startAt = now + s.inSeconds;
  // The handover's fade in, or a short ramp when it starts in the middle of its sound.
  const fadeIn = s.fadeInSeconds ?? (s.offsetSeconds > 0 ? CLICK_FADE : 0);
  if (fadeIn > 0) {
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(1, startAt + fadeIn);
  }
  source.start(startAt, s.offsetSeconds);
  const p = { source, gain };
  scheduleEnd(p, s, now);
  a.sources.set(s.piece, p);
}

/** Starts the pieces at the clock's time (the clock follows the audio context). */
function startSources(a: Sound): void {
  if (!a.schedule) throw new Error('The live player: the soundtrack is not decoded yet.');
  const now = a.ctx.currentTime;
  for (const s of sourcesAt(a.clock.seconds, a.schedule)) startPiece(a, s, now);
}

/** Stops the pieces playing or scheduled (all, or those `only` names), each ramped out so it does not click. */
function stopSources(a: Sound, only: (p: Piece) => boolean = allPieces): void {
  const now = a.ctx.currentTime;
  for (const [piece, p] of a.sources) {
    if (!only(piece)) continue;
    p.gain.gain.cancelScheduledValues(now);
    p.gain.gain.setValueAtTime(p.gain.gain.value, now);
    p.gain.gain.linearRampToValueAtTime(0, now + CLICK_FADE);
    p.source.stop(now + CLICK_FADE);
    a.sources.delete(piece);
  }
}

/** The judges' part has just arrived while the show plays: the hold already playing (or scheduled) is kept and given
 *  its end (the handover's fade out), and the judges' piece (or, arrived late, the late one) is scheduled; nothing that
 *  plays on is restarted. */
function handOver(a: Sound): void {
  if (!a.schedule) throw new Error('The live player: the judges’ part came before the soundtrack was decoded.');
  const now = a.ctx.currentTime;
  const plan = sourcesAt(a.clock.seconds, a.schedule);
  const hold = plan.find((s) => s.piece === 'hold');
  const playingHold = a.sources.get('hold');
  if (hold && playingHold) {
    playingHold.gain.gain.cancelScheduledValues(now);
    playingHold.gain.gain.setValueAtTime(playingHold.gain.gain.value, now);
    scheduleEnd(playingHold, hold, now);
  } else if (hold) {
    startPiece(a, hold, now);
  } else if (playingHold) {
    stopSources(a, (p) => p === 'hold');
  }
  const judges = plan.find((s) => s.piece === 'judges' || s.piece === 'late');
  if (!judges) throw new Error('The live player: the judges’ part arrived but its piece has no place in the show.');
  startPiece(a, judges, now);
}

/** Downloads and decodes an MP3, telling `onBytes` how much of it arrived (got, size; size 0 when unknown). */
async function loadSound(ctx: AudioContext, url: string, what: string, signal: AbortSignal, onBytes: (got: number, size: number) => void): Promise<AudioBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`${what} did not load (${res.status} from ${url}).`);
  // Read as it arrives, so the bar follows the download (the server gives its size).
  const size = Number(res.headers.get('content-length'));
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    onBytes(got, size > 0 ? size : 0);
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return ctx.decodeAudioData(bytes.buffer);
}

/** A judges-pending manifest's timeline, or null for an old casting (one soundtrack). */
function pendingTimeline(manifest: LiveCastingManifest, props: CastingVideoProps): CastingVideoProps['input']['timeline'] | null {
  const tl = props.input.timeline;
  if (!tl.judgesPending) return null;
  if (manifest.holdUrl === undefined || manifest.holdLoopFromSeconds === undefined) {
    throw new Error('The live player: the casting’s judges are still to come, but the brain sent no hold piece to play until they arrive.');
  }
  return tl;
}

/** The hold piece's schedule: the pending judges segment's length (the piece's), checked against the decoded sound. */
function scheduleOf(manifest: LiveCastingManifest, props: CastingVideoProps, hold: AudioBuffer | undefined): ShowSchedule {
  const tl = pendingTimeline(manifest, props);
  if (!tl) return singleSchedule(manifest.durationSeconds);
  if (!hold) throw new Error('The live player: the hold piece is not decoded.');
  const judges = judgesSegment(tl);
  const length = judges.endSeconds - judges.startSeconds;
  if (hold.duration < length - 0.1) throw new Error(`The live player: the hold piece is ${hold.duration.toFixed(2)} s long; the judges segment it plays under is ${length.toFixed(2)} s.`);
  return pendingSchedule({ judgesStartSeconds: judges.startSeconds, firstLineSeconds: judges.startSeconds + PANEL_ENTRY, hold: { durationSeconds: length, loopFromSeconds: manifest.holdLoopFromSeconds! } });
}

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

/** The MP4 export's state: running (frames done of all), finished (the file's name), or stopped with a reason. */
type Exporting = { kind: 'loading' } | { kind: 'running'; done: number; total: number } | { kind: 'saving' } | { kind: 'done'; name: string } | { kind: 'failed'; message: string };

/** What the MP4 shows and plays: the final timeline as made (never moved later for judges who came late: the
 *  soundtrack has no wait) and the whole soundtrack. Null while a judges-pending casting's judges' part is not here. */
function exportSourceOf(manifest: LiveCastingManifest, props: CastingVideoProps, judges: LiveCastingJudges | null): { props: CastingVideoProps; audioUrl: string } | null {
  if (!props.input.timeline.judgesPending) return { props, audioUrl: manifest.audioUrl };
  if (!judges) return null;
  return { props: CastingVideoPropsChecked.parse(finalTimelineProps(props, judges.timeline)), audioUrl: judges.soundtrackUrl };
}

/** A judges' part decoded (its piece and its late piece), waiting for the player to be ready to take it. */
type Arrived = { judges: LiveCastingJudges; buffer: AudioBuffer; late: AudioBuffer };

export function LiveCastingPlayer({ manifest, stats, judges, judgesError }: { manifest: LiveCastingManifest; stats: boolean; judges: LiveCastingJudges | null; judgesError: string | null }) {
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
  /** Where the seek bar ends: the show's end, or the performance's end while the judges have not arrived. */
  const [limit, setLimit] = useState(manifest.durationSeconds);
  /** The show's length as shown beside the seek bar ("–:––" while the judges have not arrived: the end is not known). */
  const [total, setTotal] = useState<string | null>(null);
  /** The judges' part arrived while the show was not playing: its moments are being warmed (the stage covered). */
  const [warmingJudges, setWarmingJudges] = useState<{ done: number; total: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const audio = useRef<Sound | null>(null);
  const failed = useRef(false);
  const starting = useRef(false);
  /** Swaps the scene's timeline (set by the player's effect, which owns the scene's root). */
  const sceneSwap = useRef<((props: CastingVideoProps) => void) | null>(null);
  /** The loading is over (the schedule is set and the first frame drawn): a judges' part can be taken. */
  const loaded = useRef(false);
  /** A judges' part decoded before the loading was over, taken when it is. */
  const waiting = useRef<Arrived | null>(null);
  const tookJudges = useRef(false);
  /** The props the scene shows (the manifest's, then the final timeline's): put back after an export. */
  const shownProps = useRef<CastingVideoProps>(scene.props);
  /** The judges' part is in the scene (an export may start). */
  const [judgesTaken, setJudgesTaken] = useState(false);
  const [exporting, setExporting] = useState<Exporting | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  /** Why this browser cannot export (null: it can; undefined: not checked yet). */
  const [exportBlocked, setExportBlocked] = useState<string | null | undefined>(undefined);

  /** Stops everything and shows why: the sound never plays on under an error. */
  const fail = useCallback((err: unknown) => {
    failed.current = true;
    const a = audio.current;
    if (a) stopSources(a);
    if (a?.clock.running) a.clock.pause();
    setWarmingJudges(null);
    setPhase({ kind: 'failed', message: message(err) });
  }, []);

  /** Takes the judges' part: the final timeline (moved later when it came late) into the scene, its piece scheduled,
   *  the hold piece stopped where the judges' piece starts. Returns the warm-up moments of the judges segment. */
  const takeJudges = useCallback(
    ({ judges: part, buffer, late }: Arrived): number[] => {
      const a = audio.current;
      const swap = sceneSwap.current;
      if (!a?.schedule || !swap) throw new Error('The live player: the judges’ part came before the player was ready to take it.');
      if (tookJudges.current) throw new Error('The live player: the judges’ part came twice.');
      tookJudges.current = true;
      const final = CastingVideoPropsChecked.parse(finalTimelineProps(scene.props, part.timeline));
      const { schedule, delaySeconds } = judgesArrived(a.schedule, {
        arrivedAtShowSeconds: a.clock.seconds,
        judgesStartSeconds: part.startSeconds,
        lateStartSeconds: part.lateStartSeconds,
        finalDurationSeconds: final.input.timeline.durationSeconds,
      });
      const timeline = shiftJudges(final.input.timeline, delaySeconds);
      a.buffers.judges = buffer;
      a.buffers.late = late;
      a.schedule = schedule;
      setLiveConfig({ ...getLiveConfig(), durationInFrames: Math.ceil(timeline.durationSeconds * LIVE_FPS) });
      shownProps.current = { ...final, input: { ...final.input, timeline } };
      swap(shownProps.current);
      setJudgesTaken(true);
      if (a.clock.running) handOver(a);
      setLimit(seekLimit(schedule));
      setTotal(totalText(schedule));
      return judgesWarmUpTimes(timeline.segments, timeline.durationSeconds);
    },
    [scene],
  );

  /** Takes a judges' part after the loading: while the show is not playing, its judges segment is warmed with the stage
   *  covered; while it plays, the panel's sets are the ones warmed on loading. */
  const takeAndWarm = useCallback(
    async (arrived: Arrived, alive: () => boolean) => {
      const a = audio.current;
      if (!a) throw new Error('The live player: the judges’ part came after the player was closed.');
      const times = takeJudges(arrived);
      if (a.clock.running) return;
      try {
        for (const [i, t] of times.entries()) {
          if (!alive() || failed.current || a.clock.running) return;
          setWarmingJudges({ done: i, total: times.length });
          flushSyncThree(() => flushSync(() => showTime(t)));
          await liveReady();
          await warmLive();
        }
      } finally {
        setWarmingJudges(null);
      }
      if (alive() && !failed.current && !a.clock.running && a.schedule) drawAt(pictureTime(a.clock.seconds, a.schedule));
    },
    [takeJudges],
  );

  // One effect owns the player's life, so leaving the page undoes it in order: the loading and the sound stop, then
  // the scene unmounts and the live host forgets everything.
  useEffect(() => {
    const el = stage.current;
    if (!el) throw new Error('LiveCastingPlayer: the stage element is missing');
    let live = true;
    const mine = ++generation;
    failed.current = false;
    loaded.current = false;
    tookJudges.current = false;
    shownProps.current = scene.props;
    setJudgesTaken(false);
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
    audio.current = { ctx, clock: new LiveClock(ctx), buffers: {}, sources: new Map(), schedule: null };

    // The scene gets a React root of its own, as in the fast renderer: outside the app's StrictMode, whose double
    // mounting builds each avatar twice (the avatar builder refuses that: "shareOneSkeleton was already called").
    // Readiness waits for the scene to commit first: a new root renders later, and until then nothing has asked to be
    // waited for.
    const committed = delayRender('the scene');
    let released = false;
    const onCommit = () => {
      if (released) return;
      released = true;
      continueRender(committed);
    };
    const { Scene, props } = scene;
    // A fresh element per root: the previous player's root may still be unmounting from the stage.
    const host = document.createElement('div');
    host.style.position = 'absolute';
    host.style.inset = '0';
    el.appendChild(host);
    const root = createRoot(host, { onUncaughtError: (err) => live && fail(err) });
    const render = (p: CastingVideoProps) =>
      root.render(
        <>
          <Scene {...p} />
          <Committed onCommit={onCommit} />
        </>,
      );
    render(props);
    // The final timeline swapped in mid-show: the same root and elements, so the scene keeps its people and sets.
    sceneSwap.current = (p) => flushSync(() => render(p));

    // The scene's loads: every one it has asked for so far, and how many of those have finished.
    const askedFor = new Set<string>();
    const poll = setInterval(() => {
      if (!live) return;
      const pending = pendingLabels();
      for (const l of pending) askedFor.add(l);
      setPhase((p) => (p.kind === 'loading' ? { ...p, waitingFor: pending, scene: { done: askedFor.size - new Set(pending).size, seen: askedFor.size } } : p));
    }, 250);
    const abort = new AbortController();
    // The soundtrack (an old casting), or the performance and hold pieces (a judges-pending one): the bar follows the
    // bytes of all of them.
    const pieces: [Piece, string, string][] = [['performance', manifest.audioUrl, 'The soundtrack']];
    if (pendingTimeline(manifest, props)) pieces.push(['hold', manifest.holdUrl!, 'The hold piece']);
    const bytes = new Map<Piece, { got: number; size: number }>();
    const sound = Promise.all(
      pieces.map(async ([piece, url, what]) => {
        const buffer = await loadSound(ctx, url, what, abort.signal, (got, size) => {
          bytes.set(piece, { got, size });
          const known = [...bytes.values()];
          const size_ = known.reduce((n, b) => n + b.size, 0);
          if (live && size_ > 0 && known.length === pieces.length && known.every((b) => b.size > 0)) {
            const got_ = known.reduce((n, b) => n + b.got, 0);
            setPhase((p) => (p.kind === 'loading' ? { ...p, soundFraction: got_ / size_ } : p));
          }
        });
        if (live && audio.current) audio.current.buffers[piece] = buffer;
      }),
    ).then(() => {
      if (!live || !audio.current) return;
      audio.current.schedule = scheduleOf(manifest, props, audio.current.buffers.hold);
      setLimit(seekLimit(audio.current.schedule));
      setTotal(totalText(audio.current.schedule));
      setPhase((p) => (p.kind === 'loading' ? { ...p, sound: true } : p));
    });
    Promise.all([liveReady(), sound])
      .then(async () => {
        // Each arrangement of the sets (each segment's start and end) shown once without drawing, and its shaders
        // compiled in the background: without it the first shot of each set froze the picture for seconds. A
        // judges' part already here is taken first, and its judges segment warmed too.
        const times = warmUpTimes(scene.props.input.timeline.segments, manifest.durationSeconds);
        const early = waiting.current;
        waiting.current = null;
        if (early) times.push(...takeJudges(early));
        for (const [i, t] of times.entries()) {
          if (!live || failed.current) return;
          setPhase((p) => (p.kind === 'loading' ? { ...p, waitingFor: [], warm: { done: i, total: times.length } } : p));
          flushSyncThree(() => flushSync(() => showTime(t)));
          await liveReady();
          await warmLive();
        }
        if (!live || failed.current) return;
        drawAt(0);
        loaded.current = true;
        setLoadSeconds((performance.now() - openedAt) / 1000);
        setPhase((p) => (p.kind === 'loading' ? { kind: 'ready' } : p));
        // A judges' part decoded while the warm-up ran.
        const late = waiting.current;
        waiting.current = null;
        if (late) await takeAndWarm(late, () => live);
      })
      .catch((err: unknown) => live && fail(err));

    return () => {
      live = false;
      exportAbort.current?.abort();
      clearInterval(poll);
      abort.abort();
      if (audio.current) stopSources(audio.current);
      audio.current = null;
      sceneSwap.current = null;
      waiting.current = null;
      void ctx.close();
      // React cannot unmount a root while it is rendering (this clean-up runs inside the app's render): right after it.
      queueMicrotask(() => {
        root.unmount();
        host.remove();
        if (generation === mine) resetLive();
      });
    };
  }, [manifest, scene, fail, openedAt, takeJudges, takeAndWarm]);

  // The judges' part, when the page has it: decoded, then taken (or kept until the loading is over).
  useEffect(() => {
    if (!judges) return;
    const a = audio.current;
    if (!a) throw new Error('LiveCastingPlayer: the judges’ part came before the player was set up');
    let live = true;
    const abort = new AbortController();
    void (async () => {
      // Both pieces: whether the part is late is known only when it is taken.
      const [buffer, late] = await Promise.all([
        loadSound(a.ctx, judges.audioUrl, 'The judges’ piece', abort.signal, () => undefined),
        loadSound(a.ctx, judges.lateAudioUrl, 'The late judges’ piece', abort.signal, () => undefined),
      ]);
      if (!live || failed.current || audio.current !== a) return;
      if (!loaded.current) {
        waiting.current = { judges, buffer, late };
        return;
      }
      await takeAndWarm({ judges, buffer, late }, () => live);
    })().catch((err: unknown) => live && fail(err));
    return () => {
      live = false;
      abort.abort();
    };
  }, [judges, takeAndWarm, fail]);

  // A failed judges' part stops the show with its message.
  useEffect(() => {
    if (judgesError !== null) fail(new Error(judgesError));
  }, [judgesError, fail]);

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
      if (!a?.schedule) return;
      const t = a.clock.seconds;
      const end = showEnd(a.schedule);
      if (t >= end) {
        stopSources(a);
        a.clock.pause();
        setNow(end);
        setPhase({ kind: 'ended' });
        return;
      }
      try {
        let changed = false;
        // Past a judges-pending timeline's end (the judges late) the picture goes round the deliberating panel.
        const pt = pictureTime(t, a.schedule);
        flushSyncThree(() => flushSync(() => (changed = showTime(pt))));
        if (changed) {
          advanceLive(pt * 1000);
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
  }, [phase.kind, fail]);

  const play = useCallback(async () => {
    // One start at a time: a second click before the audio resumed started a second copy of the soundtrack.
    if (starting.current) return;
    const a = audio.current;
    if (!a?.schedule) throw new Error('The live player: Play before the soundtrack was decoded.');
    starting.current = true;
    try {
      await a.ctx.resume();
    } finally {
      starting.current = false;
    }
    if (audio.current !== a || failed.current) return;
    startSources(a);
    a.clock.start();
    setPhase({ kind: 'playing' });
  }, []);

  /** Jumps to `t`: playing on from there when playing, else showing that moment (an ended show becomes paused). Before
   *  the judges arrive the show can be sought up to the performance's end. */
  const seek = useCallback((t: number) => {
    const a = audio.current;
    if (!a?.schedule) return;
    const at = Math.min(Math.max(0, t), seekLimit(a.schedule) - 0.05);
    const playing = a.clock.running;
    stopSources(a);
    a.clock.seek(at);
    drawAt(at);
    setNow(at);
    if (playing) startSources(a);
    else setPhase((p) => (p.kind === 'ended' ? { kind: 'paused' } : p));
  }, []);

  const pause = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    stopSources(a);
    a.clock.pause();
    setPhase({ kind: 'paused' });
  }, []);

  /** Makes the MP4 on this machine: the show paused, the scene stepped through the final timeline frame by frame, then
   *  put back where it was. */
  const exportMp4 = useCallback(async () => {
    const a = audio.current;
    const swap = sceneSwap.current;
    const el = stage.current;
    if (!a?.schedule || !swap || !el) throw new Error('The MP4 export: the player is not ready.');
    const source = exportSourceOf(manifest, scene.props, judgesTaken ? judges : null);
    if (!source) throw new Error('The MP4 export: the judges’ part is not here yet.');
    // The save dialog first, while the click still counts: where the file goes, under which name.
    let file: Awaited<ReturnType<typeof pickMp4File>>;
    try {
      file = await pickMp4File(exportFileName(source.props.input.title));
    } catch (err) {
      setExporting({ kind: 'failed', message: message(err) });
      return;
    }
    if (!file) return;
    if (a.clock.running) {
      stopSources(a);
      a.clock.pause();
      setPhase({ kind: 'paused' });
    }
    const abort = new AbortController();
    exportAbort.current = abort;
    setExporting({ kind: 'loading' });
    const config = getLiveConfig();
    const restore = shownProps.current;
    let swapped = false;
    try {
      const sound = await loadSound(a.ctx, source.audioUrl, 'The soundtrack', abort.signal, () => undefined);
      const unsupported = await exportUnsupported(manifest.width, manifest.height, sound);
      if (unsupported) {
        setExporting({ kind: 'failed', message: unsupported });
        return;
      }
      const tl = source.props.input.timeline;
      checkSoundtrackLength(sound.duration, tl.durationSeconds);
      setLiveConfig({ ...config, durationInFrames: Math.ceil(tl.durationSeconds * LIVE_FPS) });
      swap(source.props);
      swapped = true;
      const blob = await renderMp4({
        width: manifest.width,
        height: manifest.height,
        durationSeconds: tl.durationSeconds,
        sound,
        canvases: sceneCanvases(el),
        prepare: async (t) => {
          flushSyncThree(() => flushSync(() => showTime(t)));
          await liveReady();
        },
        draw: (t) => advanceLive(t * 1000),
        onProgress: (done, total) => {
          if (done % 15 === 0 || done === total) setExporting({ kind: 'running', done, total });
        },
        signal: abort.signal,
      });
      setExporting({ kind: 'saving' });
      await writeMp4(file, blob);
      setExporting({ kind: 'done', name: file.name });
    } catch (err) {
      if (err instanceof ExportCancelled || abort.signal.aborted) setExporting(null);
      else setExporting({ kind: 'failed', message: message(err) });
    } finally {
      exportAbort.current = null;
      // Back to the show as it was (unless the player has closed meanwhile).
      if (swapped && audio.current === a && sceneSwap.current === swap) {
        setLiveConfig(config);
        swap(restore);
        drawAt(pictureTime(a.clock.seconds, a.schedule));
      }
    }
  }, [manifest, scene, judges, judgesTaken]);

  // Whether this browser can export, checked once the sound is set up (its sample rate is the encoder's).
  const soundReady = phase.kind !== 'loading' && phase.kind !== 'failed';
  useEffect(() => {
    const a = audio.current;
    if (!soundReady || !a || exportBlocked !== undefined) return;
    let live = true;
    exportUnsupported(manifest.width, manifest.height, { sampleRate: a.ctx.sampleRate, numberOfChannels: 2 })
      .then((why) => live && setExportBlocked(why))
      .catch((err: unknown) => live && setExportBlocked(message(err)));
    return () => {
      live = false;
    };
  }, [soundReady, exportBlocked, manifest]);

  const busyExporting = exporting?.kind === 'loading' || exporting?.kind === 'running' || exporting?.kind === 'saving';
  const controls = (phase.kind === 'ready' || phase.kind === 'paused' || phase.kind === 'playing' || phase.kind === 'ended') && warmingJudges === null && !busyExporting;
  const canExport = controls && exportBlocked !== undefined && (!scene.props.input.timeline.judgesPending || judgesTaken);
  // The show starts by itself once everything is prepared (owner 2026-12-06), when the browser lets the page play sound:
  // the viewer has clicked on the site since it opened (they submitted the casting, or followed a link inside the
  // site). A page opened cold may not start sound by itself; then the Play button waits for the click.
  const autoStarted = useRef(false);
  const mayAutoStart = canAutoStart(typeof navigator === 'undefined' ? undefined : navigator);
  useEffect(() => {
    if (!controls || phase.kind !== 'ready' || autoStarted.current || !mayAutoStart) return;
    autoStarted.current = true;
    void play().catch(fail);
  }, [controls, phase.kind, mayAutoStart, play, fail]);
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
        {warmingJudges !== null && phase.kind !== 'failed' ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b0910]">
            <LoadingCard
              steps={[{ label: 'The judges are ready: warming up their part', state: 'active', detail: `${warmingJudges.done} of ${warmingJudges.total}` }]}
              percent={Math.round((100 * warmingJudges.done) / warmingJudges.total)}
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
      {controls ? (
        <div className="flex items-center gap-3" style={{ width: Math.min(manifest.width * scale, 960) }}>
          <span className="w-12 text-right font-mono text-[12px] text-white/70">{clockText(now)}</span>
          <input
            type="range"
            aria-label="Seek"
            className="flex-1 accent-[#ff3d6e]"
            min={0}
            max={limit}
            step={0.1}
            value={Math.min(now, limit)}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <span className="w-12 font-mono text-[12px] text-white/70">{total}</span>
        </div>
      ) : null}
      <div className="flex gap-3">
        {controls && (phase.kind === 'ready' || phase.kind === 'paused') ? (
          <button type="button" className="rounded-full bg-white px-6 py-2 font-semibold text-black" onClick={() => void play().catch(fail)}>
            {phase.kind === 'ready' ? 'Play' : 'Resume'}
          </button>
        ) : null}
        {controls && phase.kind === 'ready' && !mayAutoStart ? (
          <span className="self-center text-white/70">Ready: press Play to start the show.</span>
        ) : null}
        {phase.kind === 'playing' ? (
          <button type="button" className="rounded-full bg-white/15 px-6 py-2 text-white" onClick={pause}>
            Pause
          </button>
        ) : null}
        {phase.kind === 'ended' ? <span className="text-white/70">The end.</span> : null}
        {canExport && exportBlocked !== null ? <span className="max-w-md self-center text-[13px] text-white/60">{exportBlocked}</span> : null}
        {canExport && exportBlocked === null ? (
          <button type="button" className="rounded-full bg-white/15 px-6 py-2 text-white" onClick={() => void exportMp4()}>
            Export as MP4
          </button>
        ) : null}
      </div>
      {exporting?.kind === 'loading' ? <div className="text-white/70">Preparing the MP4: loading the soundtrack…</div> : null}
      {exporting?.kind === 'running' ? (
        <div className="flex items-center gap-3 text-white/80" style={{ width: Math.min(manifest.width * scale, 960) }}>
          <span className="whitespace-nowrap">Making the MP4 on this computer</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/15">
            <div className="h-full bg-[#ff3d6e]" style={{ width: `${(100 * exporting.done) / exporting.total}%` }} />
          </div>
          <span className="w-12 font-mono text-[12px]">{Math.floor((100 * exporting.done) / exporting.total)}%</span>
          <button type="button" className="rounded-full bg-white/15 px-4 py-1 text-white" onClick={() => exportAbort.current?.abort()}>
            Cancel
          </button>
        </div>
      ) : null}
      {exporting?.kind === 'saving' ? <div className="text-white/70">Writing the MP4 to your computer…</div> : null}
      {exporting?.kind === 'done' ? <div className="text-white/70">Saved “{exporting.name}” in the folder chosen in the save dialog (Downloads unless you picked another).</div> : null}
      {exporting?.kind === 'failed' ? <div className="max-w-xl text-center text-red-300">{exporting.message}</div> : null}
    </div>
  );
}
