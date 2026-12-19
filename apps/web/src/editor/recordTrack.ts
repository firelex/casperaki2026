// Record track (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the song plays from the chosen
// start while the microphone records in the player's own AudioContext, so the take lines up with the song to the
// sample. An optional count-in (one bar of clicks before the start, 4, 3 or 2 a bar as the song's metre counts: see
// metronome.ts; the song plays it when there is a bar before the start) and an optional click on every pulse while
// recording. Stopping drops what was recorded before the song was
// heard at the start and gives the take as a WAV.

import { beatsPerBar, beatsPerPulse, pulsesPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { livePlayer } from '../audio/livePlayer';
import { alignTake, click, encodeWav, recordMicrophone } from '../audio/recorder';
import { countInClicks } from './sequencer/metronome';

/** The count-in is one bar of the song's metre. */
const COUNT_IN_BARS = 1;

export interface TrackRecording {
  /** Stops playback and the microphone: the take from the start on, as a WAV. */
  stop(): Promise<Blob>;
  /** Stops without a take. */
  cancel(): void;
}

export interface RecordOptions {
  readonly startSec: number;
  readonly bpm: number;
  /** The song's metre: its bar and its clicks. */
  readonly timeSignature: TimeSignature;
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
  const bar = COUNT_IN_BARS * beatsPerBar(o.timeSignature) * spb;
  const countIn = countInClicks(0, spb, o.timeSignature, COUNT_IN_BARS);
  let timer: number | undefined;
  try {
    if (o.countIn && o.startSec - bar >= 0) {
      // The bar before the start plays, with a click on each of its pulses.
      await o.play(o.startSec - bar);
      for (const c of countIn) click(ctx, livePlayer.contextTimeOf(o.startSec - bar + c.at), c.accent);
    } else if (o.countIn) {
      // No bar before the start (the song's first section): the clicks alone, then the song.
      const t0 = ctx.currentTime + 0.3;
      for (const c of countIn) click(ctx, t0 + c.at, c.accent);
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
    // A click on every pulse from the start (the start is a bar line), the first of each bar accented.
    const secPerClick = spb * beatsPerPulse(o.timeSignature);
    const perBar = pulsesPerBar(o.timeSignature);
    let k = 0;
    timer = window.setInterval(() => {
      while (livePlayer.contextTimeOf(o.startSec + k * secPerClick) < ctx.currentTime + 0.25) {
        const at = livePlayer.contextTimeOf(o.startSec + k * secPerClick);
        if (at >= ctx.currentTime) click(ctx, at, k % perBar === 0);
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
      if (mic.blocks.length === 0) throw new Error('Nothing was recorded. Check that the browser may use the microphone.');
      return encodeWav(alignTake(mic.blocks, ctx.sampleRate, songStartAt), ctx.sampleRate);
    },
    cancel: end,
  };
}

/** Plays a take (a recording or a file about to be uploaded) with the song from `startSec`, as it will sit: the song
 *  from the start, the take's first sample heard with it. Resolves once both play; the function it gives stops both. */
export async function playTakeWithSong(o: { take: Blob; startSec: number; play(sec: number): Promise<void>; pause(): void; onEnded(): void }): Promise<() => void> {
  const ctx = livePlayer.audioContext();
  const resumed = ctx.resume();
  const buffer = await ctx.decodeAudioData(await o.take.arrayBuffer());
  await resumed;
  livePlayer.setLooping(false);
  await o.play(o.startSec);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  // Scheduled where the engine renders the start, so both are heard together (they share the output's latency).
  source.start(Math.max(ctx.currentTime, livePlayer.contextTimeOf(o.startSec)));
  let stopped = false;
  source.onended = () => {
    if (stopped) return;
    stopped = true;
    o.pause();
    o.onEnded();
  };
  return () => {
    if (stopped) return;
    stopped = true;
    source.stop();
    source.disconnect();
    o.pause();
  };
}
