// Record track (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the song plays from the chosen
// start while the microphone records in the player's own AudioContext, so the take lines up with the song to the
// sample. An optional count-in (one bar of clicks before the start; the song plays it when there is a bar before the
// start) and an optional click on every beat while recording. Stopping drops what was recorded before the song was
// heard at the start and gives the take as a WAV.

import { livePlayer } from '../audio/livePlayer';
import { click, encodeWav, recordMicrophone, trimLeadIn } from '../audio/recorder';

const BEATS_PER_BAR = 4;

export interface TrackRecording {
  /** Stops playback and the microphone: the take from the start on, as a WAV. */
  stop(): Promise<Blob>;
  /** Stops without a take. */
  cancel(): void;
}

export interface RecordOptions {
  readonly startSec: number;
  readonly bpm: number;
  readonly countIn: boolean;
  readonly click: boolean;
  /** Plays the song from `sec` (loads it first when needed); resolves once it plays. */
  play(sec: number): Promise<void>;
  pause(): void;
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Starts recording along with the song. Call from a click handler (the browser allows audio only then). */
export async function startTrackRecording(o: RecordOptions): Promise<TrackRecording> {
  const ctx = livePlayer.audioContext();
  const resumed = ctx.resume();
  const mic = await recordMicrophone(ctx);
  await resumed;
  livePlayer.setLooping(false);
  const spb = 60 / o.bpm;
  const bar = BEATS_PER_BAR * spb;
  let timer: number | undefined;
  try {
    if (o.countIn && o.startSec - bar >= 0) {
      // The bar before the start plays, with a click on each of its beats.
      await o.play(o.startSec - bar);
      for (let k = 0; k < BEATS_PER_BAR; k++) click(ctx, livePlayer.contextTimeOf(o.startSec - bar + k * spb), k === 0);
    } else if (o.countIn) {
      // No bar before the start (the song's first section): the clicks alone, then the song.
      const t0 = ctx.currentTime + 0.3;
      for (let k = 0; k < BEATS_PER_BAR; k++) click(ctx, t0 + k * spb, k === 0);
      await wait((t0 + bar - ctx.currentTime) * 1000 - 30);
      await o.play(o.startSec);
    } else await o.play(o.startSec);
  } catch (err) {
    mic.stop();
    o.pause();
    throw err;
  }
  // When the start is heard (what the singer plays along to), in context time.
  const songStartAt = livePlayer.contextTimeOf(o.startSec) + livePlayer.outputLatency();
  if (o.click) {
    let k = 0;
    timer = window.setInterval(() => {
      while (livePlayer.contextTimeOf(o.startSec + k * spb) < ctx.currentTime + 0.25) {
        const at = livePlayer.contextTimeOf(o.startSec + k * spb);
        if (at >= ctx.currentTime) click(ctx, at, k % BEATS_PER_BAR === 0);
        k++;
      }
    }, 25);
  }
  const end = () => {
    if (timer !== undefined) window.clearInterval(timer);
    mic.stop();
    o.pause();
  };
  return {
    stop: async () => {
      end();
      const first = mic.firstSampleAt();
      if (first === undefined || mic.chunks.length === 0) throw new Error('Nothing was recorded. Check that the browser may use the microphone.');
      return encodeWav(trimLeadIn(mic.chunks, ctx.sampleRate, first, songStartAt), ctx.sampleRate);
    },
    cancel: end,
  };
}
