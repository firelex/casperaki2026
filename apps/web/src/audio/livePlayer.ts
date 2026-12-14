/**
 * Live player: plays a song in the browser in real time with the WASM engine
 * (public/wasm/engine-render.wasm, driven by the AudioWorklet in
 * public/worklets/casperaki-render-worklet.js). No server render involved:
 * the brain lowers the song (~1 s) and serves the sample slices it uses; the
 * engine mixes them live as the audio thread pulls blocks.
 *
 * One player for the whole page (songs list and editor share it). Decoded
 * samples are cached by URL, so replaying a song, or playing an edit of it,
 * only fetches what changed.
 */

import type { LaneMixOverride } from '@casperaki/song-schema/schemas';

import type { FetchPayload, PlaybackPayload, PlaybackSample } from '../api/playback';
import { laneGains } from './vocalLanes';
import { loadProfile, profileStoreKey, saveProfile } from './masteringProfileStore';
import { loudnessWorkletOptions, type LoudnessBlock } from './loudness';

export type LiveStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export interface LiveState {
  readonly status: LiveStatus;
  /** Identifies what is loaded: a saved song id, or the working copy's id. */
  readonly key: string | undefined;
  readonly durationSec: number;
  /** What the loader is doing, for the UI ("Loading sounds 12/139"). */
  readonly step: string;
  readonly error: string | undefined;
  /** The loaded song's mixer lanes (one per instrument name). */
  readonly laneNames: readonly string[];
  /** Lanes muted / soloed by the user (kept across songs, by lane name). */
  readonly muted: readonly string[];
  readonly solo: readonly string[];
  /** The loop range in seconds (kept across songs), or undefined. */
  readonly loopRange: LoopRange | undefined;
  /** Whether playback repeats the loop range. */
  readonly looping: boolean;
  /** How the loaded song is mastered while it plays (see MasteringMode). */
  readonly mastering: MasteringMode;
  /** Why matching the master failed (mastering === 'failed'). */
  readonly masteringError: string | undefined;
  /** How the loaded song's start went, e.g. "Loaded in 3.1 s: song 0.9 s · 12 of 136 sounds fetched 1.8 s · engine 0.4 s". */
  readonly loadReport: string | undefined;
  /** The Dry switch (audio/vocalSwitches.ts): the vocals play with no effects. Off for every newly opened song. */
  readonly dryVocals: boolean;
  /** Whether the loaded song's Tightening and Dry switches can change anything (its payload says). */
  readonly vocalSwitches: { readonly tightening: boolean; readonly dry: boolean };
}

/**
 * Live mastering: 'stand-in' = the engine's quick stage (the pattern player: +5 dB into NC-17 in the mix; the song
 * player until its profile is ready: +2 dB into NC-17 and a -1.2 dBTP true-peak ceiling, docs/67 "Live stand-in master");
 * 'analysing' = the stand-in plays while a worker renders the song unmastered and
 * matches it to the reference (the server's `casperaki_master sergree`);
 * 'matched' = that matched master plays; 'failed' = matching failed (the
 * stand-in keeps playing and the error is shown).
 */
export type MasteringMode = 'stand-in' | 'analysing' | 'matched' | 'failed';

export interface LoopRange {
  readonly start: number;
  readonly end: number;
}

/** One reading of a device probe: levels in and out of the probed plugin since the last reading. */
export interface ProbeReading {
  readonly inPeak: number;
  readonly inRms: number;
  readonly outPeak: number;
  readonly outRms: number;
  readonly frames: number;
}

/** Per-track levels of one song version, filled in as the meter worker runs. */
export interface LaneMeters {
  readonly names: readonly string[];
  /** Seconds per bin. */
  readonly binSec: number;
  readonly binCount: number;
  /** Bins measured so far (== binCount when done). */
  readonly doneBins: number;
  /** Peak level per bin, one array per lane (length doneBins). */
  readonly peaks: readonly Float32Array[];
  /** Average (RMS) level per bin, one array per lane; only once done. */
  readonly rms?: readonly Float32Array[];
  /** Peak level per bin of the reverb, delay and chorus returns and the master (in that order). */
  readonly busPeaks: readonly Float32Array[];
  readonly done: boolean;
  /** The mix as the engine resolved it for this version. */
  readonly mix: ResolvedMix;
  /** The song version these levels belong to (the playback payload's; the console video checks it). */
  readonly versionKey: string;
}

/** One IR track's mix as resolved by the engine (Mixer::laneInfoJson). */
export interface ResolvedMixLane {
  /** The instrument lane (sequencer row / mixer strip) it belongs to. */
  readonly lane: string;
  readonly track: string;
  readonly lowLevelType: string;
  /** The FX submix bus it is routed to (a rack chain in mix-config.json). */
  readonly fxGroup: string;
  /** Target volume, dB (null when the engine resolved none). */
  readonly volumeDb: number | null;
  readonly sendsDb: { readonly reverb: number | null; readonly delay: number | null; readonly chorus: number | null };
  /** Low-pass cutoff automation (Hz), sampled by the engine. */
  readonly lowPass?: SampledAutomation;
  /** Volume automation (dB, on top of the target volume), sampled by the engine. */
  readonly volume?: SampledAutomation;
}

/** An automation curve sampled every `step` seconds from `t0`. */
export interface SampledAutomation {
  readonly t0: number;
  readonly step: number;
  readonly values: readonly number[];
}

/** The automation's value at `t` (seconds), or undefined outside its range. */
export function automationAt(a: SampledAutomation | undefined, t: number): number | undefined {
  if (!a || a.values.length === 0) return undefined;
  const i = (t - a.t0) / a.step;
  if (i < 0 || i > a.values.length - 1) return undefined;
  const k = Math.floor(i);
  const f = i - k;
  const v0 = a.values[k]!;
  const v1 = a.values[Math.min(a.values.length - 1, k + 1)]!;
  return v0 + (v1 - v0) * f;
}

export interface ResolvedMix {
  readonly mixEnabled: boolean;
  readonly genre: string;
  readonly lanes: readonly ResolvedMixLane[];
  /** mix-config.json as the engine got it (rack chains, constants). */
  readonly config: MixConfigJson;
}

export interface MixConfigJson {
  readonly constants: { readonly masterVolumeDb: number };
  readonly rackChains: readonly { readonly bus: string; readonly plugins: readonly { readonly factory: string; readonly params: readonly number[] }[] }[];
  /** The song's own mix changes per lane (absent without any). */
  readonly laneOverrides?: Readonly<Record<string, LaneMixOverride>>;
}

/** Meter resolution: 1024 frames ≈ 23 ms at 44.1 kHz. */
const METER_BIN_FRAMES = 1024;
const METERS_CACHED = 4;

/** What the mix export is doing (worker phases, in order). */
export type MixExportPhase = 'render' | 'master' | 'mp3 unmastered' | 'mp3 mastered';
export interface MixExportProgress {
  readonly phase: MixExportPhase;
  /** 0..1 of this phase. */
  readonly share: number;
}
export interface MixExportFiles {
  readonly masteredMp3: Uint8Array;
  readonly masteredWav: Uint8Array;
  readonly unmasteredMp3: Uint8Array;
  readonly unmasteredWav: Uint8Array;
}
const MIX_EXPORT_FILES = ['mastered.mp3', 'mastered.wav', 'unmastered.mp3', 'unmastered.wav'] as const;

/** Mastering profiles cached (one per song version, like the meters). */
const PROFILES_CACHED = 4;

interface Prepared {
  payload: PlaybackPayload;
  realSamples: RealSample[];
}

/** How many prepared songs to keep ready (current song, its last edits). */
const PREPARED_LIMIT = 4;

interface RealSample {
  key: string;
  ch0: Float32Array;
  ch1: Float32Array | null;
  sampleRate: number;
}

/** Real-time master gain. Neither the server render nor legacy normalise a
 *  mix-on song, so unity matches the server. */
const MASTER_GAIN = 1.0;
/** After a seek the engine renders this much silently so reverb and delay
 *  tails are back (the mix's effects carry state). */
const SEEK_PREROLL_SEC = 1.5;
/** Frames the audio thread renders at a time (the worklet starts a held engine on a quantum's first frame). */
const RENDER_QUANTUM = 128;
/** The server renders at 44.1 kHz; the engine runs at the context's rate. */
const SAMPLE_RATE = 44100;
const utf8 = new TextEncoder();

/** Shared by every player: the engine binary and decoded samples (by URL). */
let sharedWasm: Promise<ArrayBuffer> | undefined;
const sharedDecoded = new Map<string, Promise<AudioBuffer>>();

/**
 * Where a seamless swap puts the new version: the old position (seconds) × `timeScale` (old tempo / new tempo; 1 for an
 * edit at the same tempo), within the new version, and the loop range scaled the same way (before the new version's
 * length is checked against it, so speeding up keeps the loop).
 */
export function swapPlacement(o: { position: number; durationSec: number; loopRange: LoopRange | undefined; timeScale: number }): { swapAt: number; loopRange: LoopRange | undefined } {
  const k = o.timeScale;
  const loopRange = o.loopRange && k !== 1 ? { start: o.loopRange.start * k, end: o.loopRange.end * k } : o.loopRange;
  return { swapAt: Math.min(o.position * k, o.durationSec), loopRange };
}

/** Who listens to the loudness meter's blocks (the console's master strip): see LivePlayer.watchLoudness. */
export interface LoudnessWatcher {
  /** One 100 ms block of the output, while a song plays. */
  block(b: LoudnessBlock): void;
  /** Start counting afresh (stop, a new song, play from the end). */
  reset(): void;
  /** The meter could not start (its worklet failed to load or threw). */
  error(message: string): void;
}

export class LivePlayer {
  /**
   * `matchedMastering`: master like the server's export once the song's profile is
   * ready (the song player). Off, the player keeps the stand-in (the pattern
   * player: a lone pattern is not a song to match).
   */
  constructor(private readonly opts: { readonly matchedMastering: boolean }) {
    players.add(this);
  }

  private ctx: AudioContext | undefined;
  private node: AudioWorkletNode | undefined;
  private workletAdded: Promise<void> | undefined;
  private stubPcm: Promise<Float32Array[]> | undefined;
  private loadToken = 0;
  private readonly prepared = new Map<string, Promise<Prepared>>();
  private readonly payloads = new Map<string, Promise<PlaybackPayload>>();
  private readonly mixes = new Map<string, Promise<ResolvedMix>>();
  /** Matched-mastering profiles by key (serialised MasteringProfile bytes). */
  private readonly profiles = new Map<string, Promise<Uint8Array>>();
  /** The worker computing a profile, and how to cancel it. */
  private profileJob: { key: string; worker: Worker; cancel: () => void } | undefined;
  /** The clock: the song was at `anchorPos` seconds when the context time was
   *  `anchorTime`. Re-anchored on every seek and loop change. */
  private anchorTime = 0;
  private anchorPos = 0;
  /** Where the last Play started, for Stop (which returns there). */
  private playStartPos = 0;
  private state: LiveState = {
    status: 'idle', key: undefined, durationSec: 0, step: '', error: undefined, laneNames: [], muted: [], solo: [],
    loopRange: undefined, looping: false, mastering: 'stand-in', masteringError: undefined, loadReport: undefined,
    dryVocals: false, vocalSwitches: { tightening: false, dry: false },
  };
  /** The song last asked to play, for the Dry switch's reload. */
  private lastPlay: { key: string; fetchPayload: FetchPayload } | undefined;
  private meterWorker: Worker | undefined;
  private readonly meterCache = new Map<string, LaneMeters>();
  /** The last finished measurement (kept when the mix changes), and who waits for the next. */
  private lastMeters: { readonly key: string; readonly meters: LaneMeters } | undefined;
  private readonly metersListeners = new Set<() => void>();
  private metersProblem: { readonly key: string; readonly message: string } | undefined;
  private readonly listeners = new Set<(s: LiveState) => void>();
  private readonly positionListeners = new Set<() => void>();
  /** Device views: the probed plugin (bus + slot) and who listens to its readings. */
  private probe: { bus: string; slot: number } | undefined;
  private readonly probeListeners = new Set<(r: ProbeReading | { error: string }) => void>();

  /** Probe one rack plugin (bus, slot in its chain) while playing; undefined stops. */
  setProbe(probe: { bus: string; slot: number } | undefined): void {
    this.probe = probe;
    this.postProbe();
  }

  private readonly ringListeners = new Set<(r: { input: Float32Array; output: Float32Array }) => void>();
  /** The probe's last 4096 samples in and out (about 15 a second while playing), for spectra. */
  onProbeRings(fn: (r: { input: Float32Array; output: Float32Array }) => void): () => void {
    this.ringListeners.add(fn);
    return () => this.ringListeners.delete(fn);
  }

  /** Readings of the probe (about 30 a second while playing). */
  onProbe(fn: (r: ProbeReading | { error: string }) => void): () => void {
    this.probeListeners.add(fn);
    return () => this.probeListeners.delete(fn);
  }

  private postProbe(): void {
    if (!this.node) return;
    const p = this.probe;
    this.node.port.postMessage({ type: 'probe', bus: utf8.encode(p?.bus ?? ''), slot: p ? p.slot : -1 });
  }

  /** Called when the position jumps (seek), so paused displays redraw. */
  onPositionJump(fn: () => void): () => void {
    this.positionListeners.add(fn);
    return () => this.positionListeners.delete(fn);
  }

  getState(): LiveState {
    return this.state;
  }

  subscribe(fn: (s: LiveState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Seconds into the song as heard now. Advances only while the audio is running. */
  position(): number {
    // The context clock runs ahead of the speakers by the output latency
    // (often 0.1–0.2 s with 'playback' buffering, more than a 16th note), so
    // what is heard lags what the engine renders.
    if (!this.ctx) return 0;
    const latency = (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
    return this.songTime(latency);
  }

  /** The player's AudioContext (Record track records in it, so a take lines up with the song to the sample). */
  audioContext(): AudioContext {
    return this.context();
  }

  /** The context time at which the engine renders song second `songSec` while it plays on from now (no loop jump):
   *  where to schedule a click that is heard with that point of the song. Throws unless playing. */
  contextTimeOf(songSec: number): number {
    if (!this.ctx || this.state.status !== 'playing') throw new Error('contextTimeOf: the song is not playing');
    return this.anchorTime + (songSec - this.anchorPos);
  }

  /** A player loaded with `hold`: output begins at context time `at` (rounded up to a whole 128-frame quantum, where the
   *  worklet can start). Returns the context time it begins at: the engine renders its start position then. */
  startHeld(at: number): number {
    if (!this.ctx || !this.node) throw new Error('startHeld: nothing is loaded');
    if (this.anchorTime !== Infinity) throw new Error('startHeld: the player is not held (play it with hold first)');
    if (!(at > this.ctx.currentTime)) throw new Error(`startHeld: ${at} is not ahead of the context time ${this.ctx.currentTime}`);
    const frame = Math.ceil((at * this.ctx.sampleRate) / RENDER_QUANTUM) * RENDER_QUANTUM;
    this.node.port.postMessage({ type: 'start', frame });
    this.anchorTime = frame / this.ctx.sampleRate;
    return this.anchorTime;
  }

  /** Seconds until a held engine begins (startHeld); Infinity while held with no start yet; 0 once it runs. */
  startsIn(): number {
    if (!this.ctx) return 0;
    return Math.max(0, this.anchorTime - this.ctx.currentTime);
  }

  /** Where the engine is rendering now (seconds into the song, no output latency): for scheduling sounds with it. */
  renderPosition(): number {
    return this.enginePosition();
  }

  /** How long after the engine renders a sample it is heard (the context's base and output latency, seconds). */
  outputLatency(): number {
    if (!this.ctx) return 0;
    return (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
  }

  /** Where the engine is rendering (no latency): for re-anchoring the clock. */
  private enginePosition(): number {
    return this.songTime(0);
  }

  private songTime(latency: number): number {
    if (!this.ctx || this.state.status === 'idle' || this.state.status === 'loading') return 0;
    let pos = this.anchorPos + Math.max(0, this.ctx.currentTime - this.anchorTime - latency);
    // Same rule as the worklet: crossing the loop end from inside jumps back.
    const loop = this.activeLoop();
    if (loop && this.anchorPos < loop.end && pos >= loop.end) {
      pos = loop.start + ((pos - loop.end) % (loop.end - loop.start));
    }
    return Math.min(this.state.durationSec, Math.max(0, pos));
  }

  /** Set (or clear) the loop range. Applies live; kept across songs. */
  setLoopRange(range: LoopRange | undefined): void {
    if (range && !(range.start >= 0 && range.end > range.start)) {
      throw new Error(`Bad loop range ${range.start}..${range.end}`);
    }
    this.reanchor();
    this.set({ loopRange: range, looping: range ? this.state.looping : false });
    this.postLoop();
  }

  /** Turn looping of the loop range on or off. */
  setLooping(on: boolean): void {
    if (on && !this.state.loopRange) throw new Error('Select a range to loop first.');
    this.reanchor();
    this.set({ looping: on });
    this.postLoop();
    // Turning the loop on outside the range starts it from the range.
    const loop = this.activeLoop();
    if (loop && this.node) {
      const pos = this.enginePosition();
      if (pos < loop.start || pos >= loop.end) this.seek(loop.start);
    }
  }

  /**
   * Stop: pause and go back to where the last Play started (or to the start
   * of the song with `toStart`, the double-click on Stop).
   */
  async stopAndReturn(toStart: boolean): Promise<void> {
    if (!this.node) return;
    if (this.state.status === 'playing') await this.pause();
    this.seek(toStart ? 0 : this.playStartPos);
    this.resetLoudness();
  }

  private activeLoop(): LoopRange | undefined {
    const { loopRange, looping, durationSec } = this.state;
    if (!looping || !loopRange || durationSec <= 0) return undefined;
    return loopRange.end <= durationSec ? loopRange : undefined;
  }

  private reanchor(): void {
    if (!this.ctx) return;
    // Held, or starting later: the engine stands still at anchorPos until anchorTime, which stays.
    if (this.ctx.currentTime < this.anchorTime) return;
    this.anchorPos = this.enginePosition();
    this.anchorTime = this.ctx.currentTime;
  }

  private postLoop(): void {
    if (!this.node || !this.ctx) return;
    const loop = this.activeLoop();
    const sr = this.ctx.sampleRate;
    this.node.port.postMessage(
      loop ? { type: 'loop', start: Math.round(loop.start * sr), end: Math.round(loop.end * sr) } : { type: 'loop', start: null },
    );
  }

  /** Before (re)starting: with the loop on, play from its start when outside it. */
  private enterLoopIfOutside(): void {
    const loop = this.activeLoop();
    if (!loop) return;
    const pos = this.enginePosition();
    if (pos < loop.start || pos >= loop.end) this.seek(loop.start);
  }

  /**
   * Load a song and start playing it. `fetchPayload` gets the lowered song
   * and its sample list from the brain. Call from a click handler: browsers
   * only allow audio to start from a user gesture.
   */
  async play(
    key: string,
    fetchPayload: FetchPayload,
    /** seamless: keep playing while the new version loads, then switch at the same position.
     *  reload: build `key` again even when it is the one loaded (its mix changed).
     *  keepMastering (with seamless): the new version keeps the matched mastering profile of the one playing
     *  instead of analysing the whole song again (a sung vocal section joining the song).
     *  timeScale (with seamless): the new version is the same music at another tempo, its seconds this many times the
     *  old one's (old tempo / new tempo): the swap goes on at the same place in the music and the loop range is
     *  scaled with it, on the swap itself (no seek with pre-roll mid-playback). 1 when absent (an edit). */
    /*  hold: build and place the engine but keep it silent and standing still until startHeld() names the context time
     *  it begins at (a take's count-in, spec 2026-12-11 MIDI recording). Only from a stopped player. */
    opts: { seamless?: boolean; reload?: boolean; keepMastering?: boolean; timeScale?: number; hold?: boolean } = {},
  ): Promise<void> {
    if (opts.hold && (this.node !== undefined || opts.seamless)) throw new Error('play: hold needs a stopped player (stop() first), not a swap');
    // Held for a take's count-in (or starting at a set time): a swap would build the new version without the hold and
    // start it at once, under the clicks still to come.
    if (opts.seamless && this.node !== undefined && this.ctx !== undefined && this.anchorTime > this.ctx.currentTime) {
      throw new Error('play: the player is held for a count-in and cannot swap to another version until it has started');
    }
    if (opts.timeScale !== undefined && !(Number.isFinite(opts.timeScale) && opts.timeScale > 0)) {
      throw new Error(`play: timeScale must be a positive number, got ${opts.timeScale}`);
    }
    if (opts.timeScale !== undefined && !opts.seamless) throw new Error('play: timeScale is only for a seamless swap');
    this.lastPlay = { key, fetchPayload };
    // While Dry is on, Play prepares the dry song (cached under a key of its own, so a mix, meter run or export of
    // `key` never gets it).
    const dry = this.state.dryVocals;
    const prepKey = dry ? `${key}\u0000dry` : key;
    const prepFetch: FetchPayload = dry ? (signal) => fetchPayload(signal, { dry: true }) : fetchPayload;
    const ctx = this.context();
    // A swap into a version playing already needs no resume: a pause while it loads must hold (the swap then
    // completes paused). Otherwise resume inside the gesture, before any await, so the browser allows audio.
    const swapping = Boolean(opts.seamless) && this.node !== undefined && this.state.status === 'playing';
    const resumed = swapping ? undefined : ctx.resume();
    if (!opts.reload && this.state.key === key && this.node && ['paused', 'playing', 'ended'].includes(this.state.status)) {
      if (this.state.status === 'ended') {
        this.seek(0);
        this.resetLoudness();
      }
      this.enterLoopIfOutside();
      if (this.state.status !== 'playing') this.playStartPos = this.enginePosition();
      await resumed;
      this.assertRunning(ctx);
      // Held and never started (a take stopped in its count-in): Play starts it now.
      if (this.anchorTime === Infinity) this.startHeld(ctx.currentTime + 0.02);
      this.set({ status: 'playing' });
      return;
    }
    const token = ++this.loadToken;
    const playT0 = performance.now();
    const wasPrepared = this.prepared.has(key);
    // Seamless: keep the current version playing while the new one loads,
    // then switch at the same position (an edit while listening).
    const seamless = Boolean(opts.seamless) && this.node !== undefined && this.state.status === 'playing';
    // The engine this load builds, until it plays: disposed if the load fails, so it never renders on unheard.
    let made: AudioWorkletNode | undefined;
    if (!seamless) {
      this.teardown();
      this.resetLoudness();
      this.set({ status: 'loading', key, durationSec: 0, step: 'Preparing the song…', error: undefined });
    }
    try {
      const [{ payload, realSamples }, wasmBytes, stubs] = await Promise.all([
        this.ensurePrepared(prepKey, prepFetch, (done, total) => {
          if (token === this.loadToken && !seamless) this.set({ step: `Loading sounds ${done}/${total}` });
        }),
        this.wasm(),
        this.stubs(ctx),
        this.worklet(ctx),
        // The console's loudness meter, when it is open: on the output before the first sample is heard.
        this.loudnessWatchers.size ? this.attachLoudness(ctx) : undefined,
      ]);
      if (token !== this.loadToken) return;
      const preparedAt = performance.now();
      if (!seamless) this.set({ step: 'Starting the engine…' });

      const node = (made = new AudioWorkletNode(ctx, 'casperaki-render-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: {
          wasmBytes: wasmBytes.slice(0),
          sampleRate: ctx.sampleRate,
          masterGain: MASTER_GAIN,
          mixConfig: utf8.encode(payload.mixConfig),
          // Matched mastering: the live layer plays its stand-in (+2 dB into NC-17, a -1.2 dBTP
          // true-peak ceiling; as loud as the matched master, docs/67 "Live stand-in master") until the profile
          // arrives, then the matched master. Without it, the +5 dB NC-17 stage in the
          // engine's mix (docs/67 #1). Both bound the peaks.
          ...(this.opts.matchedMastering ? { liveMastering: true } : { mastered: true }),
          seekPrerollFrames: Math.round(SEEK_PREROLL_SEC * ctx.sampleRate),
          laneGains: {},
          // The worklet scope has no TextEncoder: hand it UTF-8 bytes.
          song: utf8.encode(payload.song),
          insts: payload.insts.map((t) => utf8.encode(t)),
          samples: stubs,
          realSamples: realSamples.map((r) => ({ ...r, key: utf8.encode(r.key) })),
        },
      }));
      let laneNames: string[] = [];
      const ready = new Promise<number>((resolve, reject) => {
        node.port.onmessage = (ev: MessageEvent) => {
          const d = ev.data as { type: string; totalFrames?: number; sampleRate?: number; message?: string; laneNames?: string[] };
          if (d.type === 'ready') {
            laneNames = d.laneNames ?? [];
            resolve((d.totalFrames ?? 0) / (d.sampleRate ?? ctx.sampleRate));
          } else if (d.type === 'error' && node === this.node) this.set({ status: 'error', error: `The audio engine failed: ${d.message}` });
          else if (d.type === 'error') reject(new Error(`The audio engine failed: ${d.message}`));
          else if (d.type === 'ended' && node === this.node) this.set({ status: 'ended' });
          else if (d.type === 'probe' && node === this.node) {
            const r = d as unknown as ProbeReading;
            for (const fn of this.probeListeners) fn(r);
          } else if (d.type === 'probeRings' && node === this.node) {
            const r = d as unknown as { input: Float32Array; output: Float32Array };
            for (const fn of this.ringListeners) fn(r);
          } else if (d.type === 'probeError' && node === this.node) {
            for (const fn of this.probeListeners) fn({ error: d.message ?? 'probe failed' });
          } else if (d.type === 'mastered' && node === this.node) {
            this.set({ mastering: 'matched', masteringError: undefined });
          } else if (d.type === 'masterError' && node === this.node) {
            console.error(`[live] the matched master could not start: ${d.message}`);
            this.set({ mastering: 'failed', masteringError: d.message ?? 'unknown error' });
          }
        };
      });
      const durationSec = await ready;
      if (token !== this.loadToken) {
        dispose(node);
        return;
      }
      // Paused while the new version loaded: it goes in paused (the context stays suspended).
      const pausedMeanwhile = seamless && this.state.status === 'paused';
      if (!pausedMeanwhile) {
        await resumed;
        this.assertRunning(ctx);
      }
      // Where the new version starts: the current position when swapping in an edit (the same place in the music at a
      // new tempo, the loop scaled with it), else the start (or the loop's start).
      const placed = seamless ? swapPlacement({ position: this.enginePosition(), durationSec, loopRange: this.state.loopRange, timeScale: opts.timeScale ?? 1 }) : undefined;
      const swapAt = placed?.swapAt;
      if (placed && placed.loopRange !== this.state.loopRange) this.set({ loopRange: placed.loopRange });
      this.teardown();
      this.node = node;
      const keepsProfile = seamless && opts.keepMastering && this.currentProfile !== undefined;
      if (!keepsProfile) this.currentProfile = undefined;
      this.set({ key, laneNames, durationSec, mastering: keepsProfile ? 'matched' : this.opts.matchedMastering ? 'analysing' : 'stand-in', masteringError: undefined });
      const carried = seamless && opts.keepMastering ? this.currentProfile : undefined;
      if (carried) {
        node.port.postMessage({ type: 'profile', bytes: carried.slice() });
      } else if (this.opts.matchedMastering) this.startMatchedMaster(key, node, fetchPayload);
      // A loop past the end of this (shorter) version can't play: drop it, visibly.
      const range = this.state.loopRange;
      if (range && range.end > durationSec) this.set({ loopRange: undefined, looping: false });
      this.postLaneGains();
      this.postDryVocals(node, payload);
      this.postLoop();
      if (this.probe) this.postProbe();
      const loop = this.activeLoop();
      // Position the new engine before it is heard (messages run before its first pull).
      let startAt = 0;
      if (swapAt !== undefined) {
        // Instant jump: no pre-roll render on the audio thread mid-playback.
        node.port.postMessage({ type: 'seek', frame: Math.round(swapAt * ctx.sampleRate), preroll: 0 });
        startAt = swapAt;
      } else if (loop) {
        node.port.postMessage({ type: 'seek', frame: Math.round(loop.start * ctx.sampleRate) });
        startAt = loop.start;
        this.playStartPos = loop.start;
      } else this.playStartPos = 0;
      // An exception on the audio thread stops the node silently: say so, and start fresh next time.
      node.onprocessorerror = () => {
        if (node !== this.node) return;
        console.error(`[live] the audio engine stopped while playing ${key} (processor error)`);
        this.teardown();
        this.set({ status: 'error', error: 'The audio engine stopped while playing (an error on the audio thread). Press Play to start it again.' });
      };
      // Held: silent and still until startHeld(); its clock stands still (anchor time infinitely far) until then.
      if (opts.hold) node.port.postMessage({ type: 'hold' });
      node.connect(this.output(ctx));
      heard(this, node, key);
      this.anchorTime = opts.hold ? Infinity : ctx.currentTime;
      this.anchorPos = startAt;
      const t = this.loadTimes.get(prepKey);
      const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
      const loadReport =
        `Loaded in ${sec(performance.now() - playT0)}: ` +
        (wasPrepared || !t
          ? 'song and sounds were ready'
          : `song ${sec(t.songMs)} · ${t.fetched} of ${t.total} sounds fetched ${sec(t.soundsMs)}`) +
        ` · engine ${sec(performance.now() - preparedAt)}`;
      console.info(`[live] ${key}: ${loadReport}`);
      this.set({ status: pausedMeanwhile ? 'paused' : 'playing', step: '', loadReport });
    } catch (err) {
      if (made !== undefined && made !== this.node) dispose(made);
      if (token !== this.loadToken) return;
      this.teardown();
      this.set({ status: 'error', step: '', error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * Get a song ready in the background (lowered, samples fetched and
   * decoded) so a later play() only has to start the engine. Safe to call
   * often: an already prepared or preparing song is not fetched again.
   */
  prepare(key: string, fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>): void {
    this.ensurePrepared(key, fetchPayload, () => undefined).catch((err: unknown) => {
      // play() will retry and show the error; keep a trace for debugging.
      console.warn(`[live] preparing ${key} failed:`, err);
    });
  }

  /**
   * Get a song ready (as prepare()) and say when it is: resolves once its song is lowered and its sounds are fetched
   * and decoded, rejects when that fails. `progress` hears the sounds fetched so far.
   */
  async prepareAndWait(
    key: string,
    fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    progress: (done: number, total: number) => void,
  ): Promise<void> {
    await this.ensurePrepared(key, fetchPayload, progress);
  }

  /**
   * Pro mode, live: a track's fader trim (dB, 0 = standard), one of its sends
   * (bus 0 reverb, 1 delay, 2 chorus; dB), or a parameter (raw 0..1) of the
   * plugin at `slot` of an FX bus. Goes to the engine playing `key` only (a no-op
   * when another song or nothing is loaded: the saved mix reaches the next load).
   */
  proMix(
    key: string,
    change:
      | { laneTrim: { lane: string; db: number } }
      | { laneSend: { lane: string; bus: 0 | 1 | 2; db: number } }
      | { busParam: { bus: string; slot: number; index: number; value: number } },
  ): void {
    if (!this.node || this.state.key !== key) return;
    if ('busParam' in change) {
      this.node.port.postMessage({ type: 'proMix', busParam: { ...change.busParam, bus: utf8.encode(change.busParam.bus) } });
    } else this.node.port.postMessage({ type: 'proMix', ...change });
  }

  /**
   * Forget every fetched song, prepared song, resolved mix and meter reading
   * (their mix config is out of date after a Pro-mode save). What is loaded keeps
   * playing; the next load, meter run or export fetches again.
   */
  forgetMixes(): void {
    this.payloads.clear();
    this.prepared.clear();
    this.mixes.clear();
    this.meterCache.clear();
  }

  /**
   * The Dry switch (docs/superpowers/specs/2026-12-05-vocal-render-design.md): the song that plays is fetched again
   * with its vocals dry (or as produced), swapped in at the same place when playing; when not playing, the next Play
   * loads it. It stays on through edits of the song; the editor turns it off when another song opens.
   */
  async setDryVocals(on: boolean): Promise<void> {
    if (on === this.state.dryVocals) return;
    this.set({ dryVocals: on });
    const last = this.lastPlay;
    if (!last || this.state.key !== last.key) return;
    if (this.state.status === 'playing') await this.play(last.key, last.fetchPayload, { seamless: true, reload: true, keepMastering: true });
    else this.stop();
  }

  /** A dry song's vocal group plays with no aux sends and its bus plugins bypassed (the engine's mixer_set_group_dry). */
  private postDryVocals(node: AudioWorkletNode, payload: PlaybackPayload): void {
    this.set({ vocalSwitches: payload.vocalSwitches });
    if (!payload.dryVocals) return;
    const bus = (JSON.parse(payload.mixConfig) as { typeToFxGroup?: Record<string, string> }).typeToFxGroup?.['vocalsLaSinger'];
    if (bus === undefined) throw new Error('live player: the mix config has no fxGroup for vocalsLaSinger, so the vocals cannot play dry');
    node.port.postMessage({ type: 'dryGroup', bus: utf8.encode(bus), on: true });
  }

  /** Mute or unmute a track (by lane name). Applies live. */
  setMuted(lane: string, on: boolean): void {
    const muted = new Set(this.state.muted);
    if (on) muted.add(lane);
    else muted.delete(lane);
    this.set({ muted: [...muted] });
    this.postLaneGains();
  }

  /** Solo or unsolo a track. With any track soloed, only soloed tracks play. */
  setSolo(lane: string, on: boolean): void {
    const solo = new Set(this.state.solo);
    if (on) solo.add(lane);
    else solo.delete(lane);
    this.set({ solo: [...solo] });
    this.postLaneGains();
  }

  /** Replace the whole mute set (empty = nothing muted). Applies live. */
  setMutedLanes(lanes: readonly string[]): void {
    this.set({ muted: [...lanes] });
    this.postLaneGains();
  }

  /** Replace the whole solo set (empty = nothing soloed). Applies live. */
  setSoloLanes(lanes: readonly string[]): void {
    this.set({ solo: [...lanes] });
    this.postLaneGains();
  }

  private postLaneGains(): void {
    if (!this.node) return;
    const { laneNames, muted, solo } = this.state;
    // A vocal track's wet lane follows its track (one track in the editor, two engine lanes).
    this.node.port.postMessage({ type: 'laneGains', gains: laneGains(laneNames, muted, solo) });
  }

  /**
   * Measure every track's level for one song version in a background worker
   * (the engine renders it as fast as it can, silently). `onUpdate` gets the
   * levels as they fill in. Returns a function that cancels the run. Results
   * are cached per key.
   */
  meters(
    key: string,
    fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    onUpdate: (m: LaneMeters) => void,
    onError: (message: string) => void,
  ): () => void {
    const cached = this.meterCache.get(key);
    if (cached) {
      this.lastMeters = { key, meters: cached };
      for (const fn of this.metersListeners) fn();
      onUpdate(cached);
      return () => undefined;
    }
    this.meterWorker?.terminate();
    this.metersProblem = undefined;
    let cancelled = false;
    const failed = (message: string) => {
      if (cancelled) return;
      this.metersProblem = { key, message };
      for (const fn of this.metersListeners) fn();
      onError(message);
    };
    const worker = new Worker(`/workers/casperaki-meter-worker.js?v=${__ENGINE_VERSION__}`, { type: 'module' });
    this.meterWorker = worker;
    worker.onerror = (ev) => {
      failed(`The engine worker failed: ${ev.message || 'it could not start'}`);
    };
    const ctx = this.context();
    void Promise.all([this.ensurePrepared(key, fetchPayload, () => undefined), this.wasm(), this.stubs(ctx)])
      .then(([{ payload, realSamples }, wasmBytes, stubs]) => {
        if (cancelled) return;
        let names: string[] = [];
        let binSec = 0;
        let binCount = 0;
        let mix: ResolvedMix | undefined;
        worker.onmessage = (ev: MessageEvent) => {
          const d = ev.data as {
            type: string; names?: string[]; binSec?: number; binCount?: number; doneBins?: number; peaks?: Float32Array[]; message?: string;
            mix?: Omit<ResolvedMix, 'config'>;
            busPeaks?: Float32Array[];
            rms?: Float32Array[];
          };
          if (d.type === 'lanes') {
            names = d.names!;
            binSec = d.binSec!;
            binCount = d.binCount!;
            if (!d.mix) throw new Error('The meter worker sent no mix.');
            mix = { ...d.mix, config: JSON.parse(payload.mixConfig) as MixConfigJson };
          } else if (d.type === 'progress' || d.type === 'done') {
            if (!mix) throw new Error('Track levels arrived before the lanes.');
            if (!d.busPeaks) throw new Error('The meter worker sent no bus levels.');
            const m: LaneMeters = { names, binSec, binCount, doneBins: d.doneBins!, peaks: d.peaks!, busPeaks: d.busPeaks, done: d.type === 'done', mix, versionKey: payload.versionKey, ...(d.rms ? { rms: d.rms } : {}) };
            if (m.done) {
              this.lastMeters = { key, meters: m };
              for (const fn of this.metersListeners) fn();
              this.meterCache.set(key, m);
              while (this.meterCache.size > METERS_CACHED) this.meterCache.delete(this.meterCache.keys().next().value!);
              worker.terminate();
            }
            if (!cancelled) onUpdate(m);
          } else if (d.type === 'error') {
            worker.terminate();
            console.error(`[live] measuring track levels failed: ${d.message}`);
            failed(`The engine could not measure this version: ${d.message}`);
          }
        };
        worker.postMessage({
          type: 'meter',
          wasmBytes: wasmBytes.slice(0),
          sampleRate: ctx.sampleRate,
          meterBinFrames: METER_BIN_FRAMES,
          song: utf8.encode(payload.song),
          insts: payload.insts.map((t) => utf8.encode(t)),
          samples: stubs,
          realSamples: realSamples.map((r) => ({ ...r, key: utf8.encode(r.key) })),
          mixConfig: utf8.encode(payload.mixConfig),
        });
      })
      .catch((err: unknown) => {
        console.error('[live] preparing track levels failed:', err);
        failed(`Preparing this version for the engine failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    return () => {
      cancelled = true;
      if (this.meterWorker === worker) {
        worker.terminate();
        this.meterWorker = undefined;
      }
    };
  }

  /** The finished track levels of `key`, when it is the version measured last (the timeline measures; a second run
   *  would cancel its own). With the faders as they were then: mix.config.laneOverrides. */
  measured(key: string | undefined): LaneMeters | undefined {
    return key !== undefined && this.lastMeters?.key === key ? this.lastMeters.meters : undefined;
  }

  /** Why the track levels of `key` could not be measured. */
  measureProblem(key: string | undefined): string | undefined {
    return key !== undefined && this.metersProblem?.key === key ? this.metersProblem.message : undefined;
  }

  /** Calls `fn` whenever a version's track levels are finished or could not be measured. */
  onMeasured(fn: () => void): () => void {
    this.metersListeners.add(fn);
    return () => this.metersListeners.delete(fn);
  }

  /**
   * The matched-mastering profile of one song version: rendered unmastered in a
   * worker and analysed (the same analysis as the server's casperaki_master).
   * Cached per key; a profile still being computed for another key is cancelled. Profiles are also kept in the
   * browser (masteringProfileStore.ts), so after a page reload a song analysed before starts with its matched master.
   */
  profileOf(key: string, fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>): Promise<Uint8Array> {
    const cached = this.profiles.get(key);
    if (cached) return cached;
    if (this.profileJob && this.profileJob.key !== key) this.profileJob.cancel();
    const ctx = this.context();
    const job = Promise.all([this.ensurePrepared(key, fetchPayload, () => undefined), this.wasm(), this.stubs(ctx)]).then(
      async ([{ payload, realSamples }, wasmBytes, stubs]) => {
        const storeKey = await profileStoreKey(payload, __ENGINE_VERSION__, ctx.sampleRate);
        const stored = await loadProfile(storeKey);
        if (stored) return stored;
        const bytes = await new Promise<Uint8Array>((resolve, reject) => {
          if (this.profiles.get(key) !== job) {
            reject(new ProfileCancelled(key));
            return;
          }
          const worker = new Worker(`/workers/casperaki-meter-worker.js?v=${__ENGINE_VERSION__}`, { type: 'module' });
          const done = () => {
            worker.terminate();
            if (this.profileJob?.worker === worker) this.profileJob = undefined;
          };
          this.profileJob = { key, worker, cancel: () => { done(); this.profiles.delete(key); reject(new ProfileCancelled(key)); } };
          worker.onerror = (ev) => {
            done();
            reject(new Error(`The engine worker failed: ${ev.message || 'it could not start'}`));
          };
          worker.onmessage = (ev: MessageEvent) => {
            const d = ev.data as { type: string; bytes?: Uint8Array; message?: string };
            done();
            if (d.type === 'profile' && d.bytes) resolve(d.bytes);
            else reject(new Error(`Matching the master failed: ${d.message ?? d.type}`));
          };
          worker.postMessage({
            type: 'profile',
            wasmBytes: wasmBytes.slice(0),
            sampleRate: ctx.sampleRate,
            song: utf8.encode(payload.song),
            insts: payload.insts.map((t) => utf8.encode(t)),
            samples: stubs,
            realSamples: realSamples.map((r) => ({ ...r, key: utf8.encode(r.key) })),
            mixConfig: utf8.encode(payload.mixConfig),
            ...(payload.masteringReference ? { masteringReference: payload.masteringReference } : {}),
          });
        });
        await saveProfile(storeKey, bytes);
        return bytes;
      },
    );
    job.catch(() => {
      if (this.profiles.get(key) === job) this.profiles.delete(key);
    });
    this.profiles.set(key, job);
    while (this.profiles.size > PROFILES_CACHED) this.profiles.delete(this.profiles.keys().next().value!);
    return job;
  }

  /** Compute (or reuse) the profile for the playing node and hand it over. */
  /** The matched mastering profile of the version playing (carried over by keepMastering swaps). */
  private currentProfile: Uint8Array | undefined;

  private startMatchedMaster(key: string, node: AudioWorkletNode, fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>): void {
    this.profileOf(key, fetchPayload).then(
      (bytes) => {
        if (node !== this.node) return;
        this.currentProfile = bytes;
        node.port.postMessage({ type: 'profile', bytes: bytes.slice() });
      },
      (err: unknown) => {
        if (node !== this.node || err instanceof ProfileCancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[live] matching the master for ${key} failed:`, err);
        this.set({ mastering: 'failed', masteringError: message });
      },
    );
  }

  /** Jump to `seconds` into the loaded song (playing or paused). */
  seek(seconds: number): void {
    if (!this.node || !this.ctx) return;
    const target = Math.min(Math.max(0, seconds), this.state.durationSec);
    this.node.port.postMessage({ type: 'seek', frame: Math.round(target * this.ctx.sampleRate) });
    this.anchorPos = target;
    // Held, or starting later: the new position is where it starts.
    this.anchorTime = Math.max(this.ctx.currentTime, this.anchorTime);
    // A seek while stopped moves where Stop returns to (as in a DAW).
    if (this.state.status !== 'playing') this.playStartPos = target;
    this.positionListeners.forEach((fn) => fn());
    if (this.state.status === 'ended') this.set({ status: 'paused' });
  }

  /** Whether `key` is loaded and can be sought without reloading. */
  isLoaded(key: string): boolean {
    return this.state.key === key && this.node !== undefined && this.state.status !== 'loading';
  }

  async pause(): Promise<void> {
    if (!this.ctx || this.state.status !== 'playing') return;
    await this.ctx.suspend();
    this.set({ status: 'paused' });
  }

  /** Stop and forget the loaded song (e.g. when it was edited or deleted). */
  stop(): void {
    this.loadToken++;
    this.teardown();
    this.resetLoudness();
    this.set({ status: 'idle', key: undefined, durationSec: 0, step: '', error: undefined });
  }

  /** The lowered song for `key` (fetched once; kept while it is prepared or recent). */
  payloadOf(key: string, fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>): Promise<PlaybackPayload> {
    let p = this.payloads.get(key);
    if (!p) {
      p = fetchPayload(new AbortController().signal);
      p.catch(() => this.payloads.delete(key));
      this.payloads.set(key, p);
      while (this.payloads.size > PREPARED_LIMIT * 2) this.payloads.delete(this.payloads.keys().next().value!);
    }
    return p;
  }

  /**
   * The mix the engine resolves for `key` (buses, sends, volumes), quickly:
   * built from the lowered song alone in a short-lived worker, without
   * fetching or decoding any sample. Cached per key.
   */
  mixOf(key: string, fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>): Promise<ResolvedMix> {
    let job = this.mixes.get(key);
    if (job) return job;
    const ctx = this.context();
    job = Promise.all([this.payloadOf(key, fetchPayload), this.wasm(), this.stubs(ctx)]).then(
      ([payload, wasmBytes, stubs]) =>
        new Promise<ResolvedMix>((resolve, reject) => {
          const worker = new Worker(`/workers/casperaki-meter-worker.js?v=${__ENGINE_VERSION__}`, { type: 'module' });
          worker.onerror = (ev) => {
            worker.terminate();
            reject(new Error(`The engine worker failed: ${ev.message || 'it could not start'}`));
          };
          worker.onmessage = (ev: MessageEvent) => {
            const d = ev.data as { type: string; mix?: Omit<ResolvedMix, 'config'>; message?: string };
            worker.terminate();
            if (d.type === 'mix' && d.mix) resolve({ ...d.mix, config: JSON.parse(payload.mixConfig) as MixConfigJson });
            else reject(new Error(`The engine could not resolve the mix: ${d.message ?? d.type}`));
          };
          worker.postMessage({
            type: 'mix',
            wasmBytes: wasmBytes.slice(0),
            sampleRate: ctx.sampleRate,
            song: utf8.encode(payload.song),
            insts: payload.insts.map((t) => utf8.encode(t)),
            samples: stubs,
            realSamples: [],
            mixConfig: utf8.encode(payload.mixConfig),
          });
        }),
    );
    job.catch(() => this.mixes.delete(key));
    this.mixes.set(key, job);
    while (this.mixes.size > METERS_CACHED) this.mixes.delete(this.mixes.keys().next().value!);
    return job;
  }

  /** One plugin's impulse response (a fresh instance with these settings), rendered in a worker. */
  async impulse(factory: string, params: readonly number[], seconds: number): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }> {
    const ctx = this.context();
    const wasmBytes = await this.wasm();
    return new Promise((resolve, reject) => {
      const worker = new Worker(`/workers/casperaki-meter-worker.js?v=${__ENGINE_VERSION__}`, { type: 'module' });
      worker.onerror = (ev) => {
        worker.terminate();
        reject(new Error(`The engine worker failed: ${ev.message || 'it could not start'}`));
      };
      worker.onmessage = (ev: MessageEvent) => {
        const d = ev.data as { type: string; left?: Float32Array; right?: Float32Array; sampleRate?: number; message?: string };
        worker.terminate();
        if (d.type === 'impulse') resolve({ left: d.left!, right: d.right!, sampleRate: d.sampleRate! });
        else reject(new Error(`The engine could not measure the impulse response: ${d.message ?? d.type}`));
      };
      worker.postMessage({ type: 'impulse', wasmBytes: wasmBytes.slice(0), sampleRate: ctx.sampleRate, factory, params: [...params], seconds });
    });
  }

  /**
   * Render a song offline in a worker (the full mix, with effects), for a
   * WAV download. `onProgress` gets the share done (0..1).
   */
  async renderAudio(
    key: string,
    fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    onProgress: (share: number) => void,
  ): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }> {
    const ctx = this.context();
    const [{ payload, realSamples }, wasmBytes, stubs] = await Promise.all([
      this.ensurePrepared(key, fetchPayload, () => undefined),
      this.wasm(),
      this.stubs(ctx),
    ]);
    return new Promise((resolve, reject) => {
      const worker = new Worker(`/workers/casperaki-meter-worker.js?v=${__ENGINE_VERSION__}`, { type: 'module' });
      worker.onerror = (ev) => {
        worker.terminate();
        reject(new Error(`The engine worker failed: ${ev.message || 'it could not start'}`));
      };
      worker.onmessage = (ev: MessageEvent) => {
        const d = ev.data as { type: string; done?: number; total?: number; left?: Float32Array; right?: Float32Array; sampleRate?: number; message?: string };
        if (d.type === 'progress') onProgress(d.total ? d.done! / d.total : 0);
        else if (d.type === 'rendered') {
          worker.terminate();
          resolve({ left: d.left!, right: d.right!, sampleRate: d.sampleRate! });
        } else if (d.type === 'error') {
          worker.terminate();
          reject(new Error(`The engine could not render: ${d.message}`));
        }
      };
      worker.postMessage({
        type: 'render',
        wasmBytes: wasmBytes.slice(0),
        sampleRate: ctx.sampleRate,
        song: utf8.encode(payload.song),
        insts: payload.insts.map((t) => utf8.encode(t)),
        samples: stubs,
        realSamples: realSamples.map((r) => ({ ...r, key: utf8.encode(r.key) })),
        mixConfig: utf8.encode(payload.mixConfig),
      });
    });
  }

  /**
   * The song's mix downloads, made in the browser like the server's render: the
   * full song rendered unmastered in a worker (24-bit WAV), mastered from frame 0
   * with the same code as `casperaki_master sergree` (24-bit WAV), and both
   * encoded with LAME VBR -V2 (lame.wasm, a separate module). `onProgress` gets
   * what is being done and the share of it done.
   */
  async mixExport(
    key: string,
    fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    onProgress: (p: MixExportProgress) => void,
    /** Only these tracks heard (the pattern lab's solo download). */
    soloLanes?: readonly string[],
    /** Only this part of the song, in seconds (the timeline's selection); the whole song when absent. */
    range?: LoopRange,
  ): Promise<MixExportFiles> {
    const ctx = this.context();
    const [{ payload, realSamples }, wasmBytes, stubs, lameBytes] = await Promise.all([
      this.ensurePrepared(key, fetchPayload, () => undefined),
      this.wasm(),
      this.stubs(ctx),
      fetchOk(`/wasm/lame.wasm?v=${__ENGINE_VERSION__}`).then((r) => r.arrayBuffer()),
    ]);
    return new Promise((resolve, reject) => {
      const worker = new Worker(`/workers/casperaki-meter-worker.js?v=${__ENGINE_VERSION__}`, { type: 'module' });
      worker.onerror = (ev) => {
        worker.terminate();
        reject(new Error(`The engine worker failed: ${ev.message || 'it could not start'}`));
      };
      worker.onmessage = (ev: MessageEvent) => {
        const d = ev.data as { type: string; phase?: MixExportPhase; share?: number; files?: Record<string, Uint8Array>; message?: string };
        if (d.type === 'exportProgress') onProgress({ phase: d.phase!, share: d.share! });
        else if (d.type === 'mixExport') {
          worker.terminate();
          const f = d.files!;
          const missing = MIX_EXPORT_FILES.filter((name) => !f[name]);
          if (missing.length) {
            reject(new Error(`The engine worker made no ${missing.join(', ')}.`));
            return;
          }
          resolve({ masteredMp3: f['mastered.mp3']!, masteredWav: f['mastered.wav']!, unmasteredMp3: f['unmastered.mp3']!, unmasteredWav: f['unmastered.wav']! });
        } else if (d.type === 'error') {
          worker.terminate();
          reject(new Error(`The engine could not make the mix: ${d.message}`));
        }
      };
      worker.postMessage({
        type: 'mixExport',
        wasmBytes: wasmBytes.slice(0),
        lameBytes,
        sampleRate: ctx.sampleRate,
        song: utf8.encode(payload.song),
        insts: payload.insts.map((t) => utf8.encode(t)),
        samples: stubs,
        realSamples: realSamples.map((r) => ({ ...r, key: utf8.encode(r.key) })),
        mixConfig: utf8.encode(payload.mixConfig),
        ...(payload.masteringReference ? { masteringReference: payload.masteringReference } : {}),
        ...(soloLanes ? { soloLanes: [...soloLanes] } : {}),
        ...(range ? { range: { start: range.start, end: range.end } } : {}),
      }, [lameBytes]);
    });
  }

  /** Per prepared song: how long its parts took (for the load report). */
  private readonly loadTimes = new Map<string, { songMs: number; soundsMs: number; fetched: number; total: number }>();

  private ensurePrepared(
    key: string,
    fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    progress: (done: number, total: number) => void,
  ): Promise<Prepared> {
    const existing = this.prepared.get(key);
    if (existing) {
      // Most recently used goes last.
      this.prepared.delete(key);
      this.prepared.set(key, existing);
      return existing;
    }
    const ctx = this.context();
    const t0 = performance.now();
    const timing = { songMs: 0, soundsMs: 0, fetched: 0, total: 0 };
    this.loadTimes.set(key, timing);
    const job = this.payloadOf(key, fetchPayload).then(async (payload) => {
      const t1 = performance.now();
      timing.songMs = t1 - t0;
      timing.total = new Set(payload.samples.map((x) => x.url)).size;
      const realSamples = await this.loadSamples(ctx, payload.samples, (done, total) => {
        timing.fetched = total;
        progress(done, total);
      });
      timing.soundsMs = performance.now() - t1;
      return { payload, realSamples };
    });
    job.catch(() => this.prepared.delete(key));
    this.prepared.set(key, job);
    while (this.prepared.size > PREPARED_LIMIT) this.prepared.delete(this.prepared.keys().next().value!);
    return job;
  }

  private context(): AudioContext {
    // A closed context (the browser can close it) is replaced, with its worklet module and level tap.
    if (this.ctx?.state === 'closed') {
      this.ctx = undefined;
      this.workletAdded = undefined;
      this.tap = undefined;
      this.tapDestination = undefined;
      this.loudnessNode = undefined;
      this.loudnessAttach = undefined;
      // The listening level's node belonged to the closed context; the next output() makes one with the same level.
      this.outGain = undefined;
    }
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'playback', sampleRate: SAMPLE_RATE });
    return this.ctx;
  }

  /** After resume(): the browser must really be playing audio, else say so (never play silence). */
  private assertRunning(ctx: AudioContext): void {
    if (ctx.state !== 'running') {
      throw new Error(`The browser's audio is ${ctx.state}, not running. Click Play again (browsers start audio only after a click).`);
    }
  }

  private tap: AnalyserNode | undefined;
  private tapBuf: Float32Array | undefined;
  /** The page's own listening level, between the engine and the tap (see setOutputGainDb). */
  private outGain: GainNode | undefined;
  private outGainDb = 0;

  /** The page's own listening level (dB, 0 = as mixed), between the engine and the speakers; not part of the mix. */
  setOutputGainDb(db: number): void {
    if (!Number.isFinite(db)) throw new Error(`setOutputGainDb: the level must be a number of dB, got ${db}`);
    this.outGainDb = db;
    if (this.outGain) this.outGain.gain.value = 10 ** (db / 20);
  }

  private tapDestination: MediaStreamAudioDestinationNode | undefined;
  /** The recording side of the tap: its own context, which is never suspended (see tapOutput). */
  private tapRecording: { ctx: AudioContext; stream: MediaStream } | undefined;

  /**
   * The player's output as a stream (the AI producer records it): a copy of what the speakers get, after the listening
   * level; the normal output stays connected. Makes the audio context when none exists yet.
   *
   * The player suspends its context whenever it pauses or stops, and a suspended context sends no audio at all: a
   * recording of it would have no audio (not even silence) between plays. So the copy goes through a second context that
   * always runs and turns the gaps into silence, keeping the recording continuous in time.
   */
  tapOutput(): MediaStream {
    const ctx = this.context();
    const out = this.output(ctx);
    if (!this.tapDestination) {
      this.tapDestination = ctx.createMediaStreamDestination();
      out.connect(this.tapDestination);
      // A replaced player context (context()) gets a new copy into the same recording side.
      if (this.tapRecording) this.tapRecording.ctx.createMediaStreamSource(this.tapDestination.stream).connect(this.tapRecordingDestination!);
    }
    if (!this.tapRecording) {
      const rec = new AudioContext({ latencyHint: 'playback', sampleRate: SAMPLE_RATE });
      const dest = rec.createMediaStreamDestination();
      rec.createMediaStreamSource(this.tapDestination.stream).connect(dest);
      // A silent source keeps the recording side producing audio while the player's copy sends nothing.
      const silence = rec.createConstantSource();
      silence.offset.value = 0;
      silence.connect(dest);
      silence.start();
      if (rec.state !== 'running') void rec.resume();
      this.tapRecordingDestination = dest;
      this.tapRecording = { ctx: rec, stream: dest.stream };
    }
    return this.tapRecording.stream;
  }
  private tapRecordingDestination: MediaStreamAudioDestinationNode | undefined;

  /** Lets go of the tap (the producer's recording stopped): its own context is closed and the copy disconnected. */
  closeTap(): void {
    if (this.tapDestination) this.outGain?.disconnect(this.tapDestination);
    this.tapDestination = undefined;
    this.tapRecordingDestination = undefined;
    const rec = this.tapRecording;
    this.tapRecording = undefined;
    if (rec) void rec.ctx.close();
  }

  /** The loudest sample of the output just now, in dBFS (−Infinity when silent or nothing plays). */
  outputPeakDb(): number {
    if (!this.tap || !this.node || this.state.status !== 'playing') return -Infinity;
    this.tapBuf ??= new Float32Array(this.tap.fftSize);
    this.tap.getFloatTimeDomainData(this.tapBuf);
    let peak = 0;
    for (const v of this.tapBuf) peak = Math.max(peak, Math.abs(v));
    return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  }

  /** Clear what one song's view left on the player: solo, mutes and the loop (a new card starts clean). */
  clearMixState(): void {
    this.set({ solo: [], muted: [], loopRange: undefined, looping: false });
    this.postLaneGains();
    this.postLoop();
  }

  /** The engine output goes to the speakers through the listening level only: the engine's mastering
   *  stage (NC-17) already limits the peaks, so no browser compressor colours
   *  the sound (it used to, unlike the server export). */
  private output(ctx: AudioContext): AudioNode {
    // A pass-through level tap (for "playing, but nothing is audible" checks), after the listening level.
    if (!this.outGain) {
      this.tap = ctx.createAnalyser();
      this.tap.fftSize = 2048;
      this.tap.connect(ctx.destination);
      this.outGain = ctx.createGain();
      this.outGain.gain.value = 10 ** (this.outGainDb / 20);
      this.outGain.connect(this.tap);
    }
    return this.outGain;
  }

  private readonly loudnessWatchers = new Set<LoudnessWatcher>();
  private loudnessNode: AudioWorkletNode | undefined;
  private loudnessAttach: Promise<void> | undefined;

  /**
   * The loudness meter (src/audio/loudness.ts): while anyone watches, an AudioWorklet on the output after the listening
   * level (what the listener hears) posts every 100 ms block of a playing song to `w`. The last watcher gone, the meter
   * is taken off the output. Returns the unsubscribe.
   */
  watchLoudness(w: LoudnessWatcher): () => void {
    this.loudnessWatchers.add(w);
    // Playing already (the console opened mid-song): attach now. Otherwise the next play() attaches it.
    if (this.ctx && this.ctx.state !== 'closed' && this.node) {
      this.attachLoudness(this.ctx).catch((err: unknown) => this.loudnessFailed(err));
    }
    return () => {
      this.loudnessWatchers.delete(w);
      if (this.loudnessWatchers.size === 0 && this.loudnessNode) {
        this.loudnessNode.port.onmessage = null;
        this.outGain?.disconnect(this.loudnessNode);
        this.loudnessNode = undefined;
        this.loudnessAttach = undefined;
      }
    };
  }

  private attachLoudness(ctx: AudioContext): Promise<void> {
    this.loudnessAttach ??= (async () => {
      await ctx.audioWorklet.addModule(`/worklets/casperaki-loudness-worklet.js?v=${__ENGINE_VERSION__}`);
      const node = new AudioWorkletNode(ctx, 'casperaki-loudness-meter', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: loudnessWorkletOptions(ctx.sampleRate),
      });
      node.port.onmessage = (ev: MessageEvent) => {
        const d = ev.data as { type: string } & LoudnessBlock;
        if (d.type !== 'block') throw new Error(`loudness meter: unknown message ${d.type}`);
        // Only what a playing song sounds (a stopped or loading player is silence, not the song).
        if (this.state.status !== 'playing') return;
        for (const w of this.loudnessWatchers) w.block(d);
      };
      node.onprocessorerror = () => this.loudnessFailed(new Error('the meter stopped (an error on the audio thread)'));
      this.output(ctx).connect(node);
      this.loudnessNode = node;
    })();
    this.loudnessAttach.catch(() => {
      // A failed attach is reported (loudnessFailed) and may be tried again by the next play or watcher.
      this.loudnessAttach = undefined;
    });
    return this.loudnessAttach;
  }

  private loudnessFailed(err: unknown): void {
    const message = `The loudness meter could not run: ${err instanceof Error ? err.message : String(err)}`;
    console.error(`[live] ${message}`);
    for (const w of this.loudnessWatchers) w.error(message);
  }

  /** Start the loudness meter's integration and peak afresh (also on stop, a new song, a replay from the end). */
  resetLoudness(): void {
    this.loudnessNode?.port.postMessage({ type: 'reset' });
    for (const w of this.loudnessWatchers) w.reset();
  }

  private teardown(): void {
    if (this.node) {
      dispose(this.node);
      this.node = undefined;
    }
  }

  private wasm(): Promise<ArrayBuffer> {
    sharedWasm ??= fetchOk(`/wasm/engine-render.wasm?v=${__ENGINE_VERSION__}`).then((r) => r.arrayBuffer());
    return sharedWasm;
  }

  private worklet(ctx: AudioContext): Promise<void> {
    this.workletAdded ??= ctx.audioWorklet.addModule(`/worklets/casperaki-render-worklet.js?v=${__ENGINE_VERSION__}`);
    return this.workletAdded;
  }

  private stubs(ctx: AudioContext): Promise<Float32Array[]> {
    this.stubPcm ??= Promise.all(
      ['kick.ogg', 'snare.ogg', 'hat.ogg', 'tone.ogg', 'bass-c2.ogg'].map(async (n) => {
        const ab = await this.decode(ctx, `/api/playback/stubs/${n}`);
        return ab.getChannelData(0).slice();
      }),
    );
    return this.stubPcm;
  }

  private decode(ctx: AudioContext, url: string): Promise<AudioBuffer> {
    let p = sharedDecoded.get(url);
    if (!p) {
      p = fetchOk(url)
        .then((r) => r.arrayBuffer())
        .then((b) => ctx.decodeAudioData(b));
      // A failed fetch must not stay cached.
      p.catch(() => sharedDecoded.delete(url));
      sharedDecoded.set(url, p);
    }
    return p;
  }

  private async loadSamples(
    ctx: AudioContext,
    plan: PlaybackSample[],
    progress: (done: number, total: number) => void,
  ): Promise<RealSample[]> {
    const urls = [...new Set(plan.map((s) => s.url))];
    // Count only what still has to be fetched: sounds another song (or version) already
    // loaded are shared by URL (a sample's URL names its file and slice).
    const toFetch = new Set(urls.filter((u) => !sharedDecoded.has(u)));
    let done = 0;
    if (toFetch.size) progress(0, toFetch.size);
    const buffers = new Map<string, AudioBuffer>();
    await Promise.all(
      urls.map(async (u) => {
        try {
          buffers.set(u, await this.decode(ctx, u));
        } catch (err) {
          const keys = plan.filter((x) => x.url === u).map((x) => `${x.kind} ${x.key}`).join(', ');
          throw new Error(`The sample for ${keys} (${u}) could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (toFetch.has(u)) progress(++done, toFetch.size);
      }),
    );
    return plan.map((s) => {
      const ab = buffers.get(s.url)!;
      if (s.kind === 'fret') {
        if (s.index === undefined || !s.count) throw new Error(`Fret sample ${s.key} has no slice index.`);
        const from = Math.round((s.index / s.count) * ab.length);
        const to = Math.round(((s.index + 1) / s.count) * ab.length);
        return samplerSample(s.key, ab, from, to);
      }
      // Loops and transitions play as recorded; sampler voices get the
      // Tracktion sampler's start fade (matches the native render).
      return s.kind === 'wave' ? waveSample(s.key, ab) : samplerSample(s.key, ab, 0, ab.length);
    });
  }

  private set(patch: Partial<LiveState>): void {
    const starts = patch.status === 'playing' && this.state.status !== 'playing';
    this.state = { ...this.state, ...patch };
    if (starts) onlyOnePlays(this);
    for (const fn of this.listeners) fn(this.state);
  }
}

async function fetchOk(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r;
}

function channels(ab: AudioBuffer, from: number, to: number): [Float32Array, Float32Array | null] {
  return [ab.getChannelData(0).slice(from, to), ab.numberOfChannels > 1 ? ab.getChannelData(1).slice(from, to) : null];
}

function waveSample(key: string, ab: AudioBuffer): RealSample {
  const [ch0, ch1] = channels(ab, 0, ab.length);
  return { key, ch0, ch1, sampleRate: ab.sampleRate };
}

function samplerSample(key: string, ab: AudioBuffer, from: number, to: number): RealSample {
  const [ch0, ch1] = channels(ab, from, to);
  // Tracktion's sampler fades a non-silent start in over 30 samples.
  if (ch0.length > 0 && (Math.abs(ch0[0]!) > 0.01 || (ch1 && Math.abs(ch1[0]!) > 0.01))) {
    const len = Math.min(30, ch0.length);
    const step = Math.PI / 2 / len;
    for (let i = 0; i < len; i++) {
      const g = 1 - Math.cos(i * step);
      ch0[i] = ch0[i]! * g;
      if (ch1) ch1[i] = ch1[i]! * g;
    }
  }
  return { key, ch0, ch1, sampleRate: ab.sampleRate };
}

/** A profile computation dropped because another song's started (not an error). */
class ProfileCancelled extends Error {
  constructor(key: string) {
    super(`mastering profile for ${key} cancelled`);
  }
}

/** Every player of this page. */
const players = new Set<LivePlayer>();
type EngineNode = { readonly port: MessagePort; disconnect(): void };
/** Every engine connected to an output, with its player and song: only each player's current one may be (owner
 *  2026-12-13: a stutter again after a freshly sung vocal and Add vocal FX's Done). */
const connected = new Map<EngineNode, { player: LivePlayer; key: string }>();

/** `node` is now `player`'s audible engine: any other engine of that player still connected is a leak. It is stopped
 *  and named in the console (where it came from is not known yet). */
export function heard(player: LivePlayer, node: EngineNode, key: string): void {
  for (const [other, e] of connected) {
    if (e.player !== player || other === node) continue;
    console.error(`[live] a second engine of this player was still connected (playing ${e.key}) when ${key} started: stopped it`);
    dispose(other);
  }
  connected.set(node, { player, key });
}

/** Sound previews (a take in a task's steps, an effect in Add vocal FX): one sound at a time with the players too. */
const previews = new Set<HTMLMediaElement>();

/** `el` is about to play a preview: every player pauses, and so does every other preview. */
export function previewStarts(el: HTMLMediaElement): void {
  previews.add(el);
  for (const p of players) if (p.getState().status === 'playing') void p.pause();
  for (const other of previews) if (other !== el) other.pause();
}

/** This page among the open Casperaki pages. */
const PAGE_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
let soundChannel: BroadcastChannel | undefined;

/** One engine plays at a time (owner 2026-12-13: two engines playing at once stutter): a player that starts playing
 *  pauses every other player of this page, and tells the other Casperaki pages (tabs, windows) to pause theirs. */
function onlyOnePlays(playing: LivePlayer): void {
  for (const p of players) if (p !== playing && p.getState().status === 'playing') void p.pause();
  for (const el of previews) el.pause();
  if (soundChannel === undefined) {
    soundChannel = new BroadcastChannel('casperaki-sound');
    soundChannel.onmessage = (ev: MessageEvent) => {
      const d = ev.data as { type?: string; page?: string };
      if (d.type !== 'playing' || d.page === PAGE_ID) return;
      for (const p of players) if (p.getState().status === 'playing') void p.pause();
    };
  }
  soundChannel.postMessage({ type: 'playing', page: PAGE_ID });
}

/** The song's player: the play bar, songs list and sequencer. */
export const livePlayer = new LivePlayer({ matchedMastering: true });
/**
 * The detail window's own player: plays the open pattern on its own, with
 * its own loop and playhead, independent of the song's transport.
 */
export const patternPlayer = new LivePlayer({ matchedMastering: false });
// For debugging from the browser console and automated browser tests.
Object.assign(globalThis, { __casperakiLive: livePlayer, __casperakiPattern: patternPlayer, __casperakiEngines: () => [...connected.values()].map((e) => e.key) });

/** An engine the player is done with: disconnected and told to stop (the worklet's 'dispose'), so its processor ends
 *  and its memory is freed; a disconnected processor would otherwise keep rendering (owner 2026-12-11: stutter after
 *  note edits, gone after a refresh). */
export function dispose(node: { readonly port: MessagePort; disconnect(): void }): void {
  connected.delete(node);
  node.port.onmessage = null;
  node.port.postMessage({ type: 'dispose' });
  node.disconnect();
}
