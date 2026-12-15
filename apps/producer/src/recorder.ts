// The recorder: what the Studio shows (CDP screencast frames, each saved with the time it was drawn) and what it plays
// (the page's own audio, from the bridge's audio tap: 1-second WebM/Opus chunks with the time each started). All times
// are epoch milliseconds on this machine's clock, so frames and audio line up.

import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Protocol } from 'puppeteer-core';

import type { Studio } from './studio.js';

export interface SegmentFiles {
  readonly frames: { file: string; atMs: number }[];
  /** In order. The chunks of one stream (one tap: 1, 2, … in the order the taps began) are one WebM file together (its
   *  first chunk holds the header); a reload of the page starts a new tap, so a new stream, on the same time line. */
  readonly audio: { file: string; atMs: number; stream: number }[];
  /** When the recording stopped (the last frame lasts until then). */
  readonly endMs: number;
}

export interface Recording {
  stop(): Promise<SegmentFiles>;
  /** What is wrong with the recording's audio now (`nowMs`, this machine's clock): no chunk for more than
   *  AUDIO_SILENCE_MS while recording, or a failed tap restart. Null when the audio is coming in. */
  audioProblem(nowMs?: number): string | null;
}

/** A chunk comes every second: this long without one while recording means the page's audio tap has stopped. */
export const AUDIO_SILENCE_MS = 10_000;
/** After the page navigates, how long the new document may take to show its bridge before the tap is started on it. */
const REARM_TIMEOUT_MS = 120_000;

/** How long stop() waits for the audio chunk that covers the recording's end. */
const LAST_CHUNK_TIMEOUT_MS = 5000;

/** The pages that have recorded: the bridge's audio tap runs once per page, so one recording per Studio. */
const recorded = new WeakSet<object>();

/** Each frame's and audio chunk's file and time, one JSON line as each arrives: a recording that was never stopped
 *  (the process died) is rebuilt from it (recoverRecording). */
const INDEX_FILE = 'index.jsonl';
type IndexLine = { kind: 'frame'; file: string; atMs: number } | { kind: 'audio'; file: string; atMs: number; stream: number };

const pad = (n: number) => String(n).padStart(6, '0');
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Starts recording the Studio's screen and audio into `segmentDir` (made if missing; it must be empty): frames/*.jpg
 * and audio/*.webm.
 */
export async function startRecording(studio: Studio, segmentDir: string, opts: { readonly rearmPollMs?: number } = {}): Promise<Recording> {
  const rearmPollMs = opts.rearmPollMs ?? 500;
  const { page } = studio;
  if (recorded.has(page)) throw new Error('startRecording: this Studio has already recorded (its audio tap runs once per page)');
  mkdirSync(segmentDir, { recursive: true });
  if (readdirSync(segmentDir).length > 0) throw new Error(`startRecording: ${segmentDir} is not empty`);
  recorded.add(page);
  const indexFile = join(segmentDir, INDEX_FILE);
  const index = (line: IndexLine) => appendFileSync(indexFile, `${JSON.stringify(line)}\n`);
  const framesDir = join(segmentDir, 'frames');
  const audioDir = join(segmentDir, 'audio');
  mkdirSync(framesDir);
  mkdirSync(audioDir);

  const frames: { file: string; atMs: number }[] = [];
  const audio: { file: string; atMs: number; stream: number }[] = [];
  /** Each tap's stream number, in the order the taps began. */
  const streams = new Map<string, number>();
  /** When the last chunk arrived (this machine's clock), or the recording started. */
  let lastChunkArrivedMs = Date.now();
  /** A tap restart after a navigation that failed (the audio check reports it). */
  let rearmFailure: string | undefined;
  // The first thing that went wrong while recording: stop() throws it.
  let failure: Error | undefined;
  let stopped = false;
  let onChunk: (() => void) | undefined;

  const cdp = await page.createCDPSession();
  cdp.on('Page.screencastFrame', (e: Protocol.Page.ScreencastFrameEvent) => {
    if (stopped) return;
    if (e.metadata.timestamp === undefined) {
      failure ??= new Error('the screencast sent a frame without a timestamp');
    } else {
      const file = join(framesDir, `${pad(frames.length + 1)}.jpg`);
      // An event handler's throw would go nowhere: a failed write is the recording's failure, which stop() throws.
      try {
        writeFileSync(file, Buffer.from(e.data, 'base64'));
        const atMs = e.metadata.timestamp * 1000;
        index({ kind: 'frame', file, atMs });
        frames.push({ file, atMs });
      } catch (err) {
        failure ??= new Error(`writing frame ${file} failed: ${messageOf(err)}`, { cause: err });
      }
    }
    // Chrome sends the next frame only after this one is acknowledged.
    cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch((err: unknown) => {
      if (!stopped) failure ??= new Error(`acknowledging a screencast frame failed: ${String(err)}`);
    });
  });

  await page.exposeFunction('__producerAudioChunk', (base64: string, startedAtMs: number, tapId: string) => {
    // The tap cannot be stopped (it runs as long as the page): what it sends after the recording is not part of it.
    if (stopped) return;
    if (typeof tapId !== 'string' || tapId === '') {
      failure ??= new Error('an audio chunk came without its tap id');
      return;
    }
    if (!streams.has(tapId)) streams.set(tapId, streams.size + 1);
    const stream = streams.get(tapId)!;
    const file = join(audioDir, `${pad(audio.length + 1)}.webm`);
    writeFileSync(file, Buffer.from(base64, 'base64'));
    index({ kind: 'audio', file, atMs: startedAtMs, stream });
    audio.push({ file, atMs: startedAtMs, stream });
    lastChunkArrivedMs = Date.now();
    onChunk?.();
  });

  /** Starts the page's audio tap when it is not running: 'none' while the document has no bridge yet. */
  const ensureTap = () =>
    page.evaluate(() => {
      const bridge = window.__casperakiProducer;
      if (!bridge) return 'none';
      if (bridge.audioTapRunning()) return 'running';
      bridge.startAudioTap();
      return 'started';
    });

  // A new document (a reload, or the Studio opened at another address) has no tap: it is started again once the new
  // document's bridge is up. A navigation inside the page keeps its tap (bridge.ts), and nothing is started.
  let rearming = false;
  page.on('framenavigated', (frame) => {
    if (stopped || frame !== page.mainFrame() || rearming) return;
    rearming = true;
    void (async () => {
      const deadline = Date.now() + REARM_TIMEOUT_MS;
      let last = 'none';
      while (!stopped && Date.now() < deadline) {
        try {
          last = await ensureTap();
          if (last !== 'none') return;
        } catch (err) {
          // the document is still being replaced: asked again
          last = messageOf(err);
        }
        await new Promise((r) => setTimeout(r, rearmPollMs));
      }
      if (!stopped) rearmFailure = `the audio tap was not started again after the page navigated: no bridge within ${REARM_TIMEOUT_MS / 1000} s (last: ${last})`;
    })().finally(() => {
      rearming = false;
    });
  });

  // Ends the screencast for good (detaching ends it too, should stopping have failed), whatever the outcome; an error
  // of the caller's is rethrown, with a failed detach added to its message.
  const finish = async (err: unknown): Promise<void> => {
    stopped = true;
    onChunk = undefined;
    let detachError: unknown;
    try {
      await cdp.detach();
    } catch (e) {
      detachError = e;
    }
    if (err !== undefined) {
      if (detachError === undefined) throw err;
      throw new Error(`${messageOf(err)} (and closing the screencast session failed: ${messageOf(detachError)})`, { cause: err });
    }
    if (detachError !== undefined) throw detachError;
  };

  try {
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    const started = await ensureTap();
    if (started === 'none') throw new Error('The Studio has no producer bridge (was the casperakiProducer session flag set before it loaded?)');
    if (started === 'running') throw new Error('The page already has an audio tap running: a recording is made on a freshly opened Studio');
  } catch (err) {
    await finish(err);
  }

  return {
    audioProblem(nowMs = Date.now()) {
      if (stopped) return null;
      if (rearmFailure !== undefined) return rearmFailure;
      if (failure) return failure.message;
      const silentMs = nowMs - lastChunkArrivedMs;
      if (silentMs <= AUDIO_SILENCE_MS) return null;
      return `no audio chunk has arrived for ${Math.round(silentMs / 1000)} s (${audio.length} chunk${audio.length === 1 ? '' : 's'} in all, the last starting at ${audio[audio.length - 1]?.atMs ?? 'none'}): the page's audio tap has stopped`;
    },
    async stop() {
      let endMs = 0;
      try {
        // The end is read after the screencast stopped, so no frame is after it.
        await cdp.send('Page.stopScreencast');
        endMs = await page.evaluate(() => performance.timeOrigin + performance.now());
        // The chunk that covers endMs is complete once the chunk after it (starting after endMs) has arrived.
        await new Promise<void>((resolve, reject) => {
          const done = () => audio.length > 0 && audio[audio.length - 1]!.atMs > endMs;
          if (done()) return resolve();
          const timer = setTimeout(() => {
            onChunk = undefined;
            reject(new Error(`stop: no audio chunk starting after the recording's end arrived within ${LAST_CHUNK_TIMEOUT_MS} ms (${audio.length} chunks in all)`));
          }, LAST_CHUNK_TIMEOUT_MS);
          onChunk = () => {
            if (!done()) return;
            clearTimeout(timer);
            onChunk = undefined;
            resolve();
          };
        });
      } catch (err) {
        await finish(err);
      }
      await finish(undefined);
      if (failure) throw new Error(`The recording failed: ${failure.message}`, { cause: failure });
      // A failed audio tap makes every bridge call throw: this surfaces it.
      await studio.snapshot();
      if (frames.length === 0) throw new Error('The recording has no frames: the screencast sent none');
      return { frames, audio, endMs };
    },
  };
}

/**
 * A recording that was never stopped, rebuilt from its index: its frames and audio chunks with their times. It ends at
 * the latest of the last time written (a frame's or a chunk's start) and `loggedEndMs`, the latest end of the session
 * log's segments in it (null when none): the screencast sends no frame while the screen stands still, so the last frame
 * can be earlier than what the log shows. A last line without its newline is kept when it is a whole entry; one cut
 * short by the crash is dropped and reported. Any other broken line throws, naming it.
 */
export function recoverRecording(segmentDir: string, loggedEndMs: number | null): SegmentFiles {
  const file = join(segmentDir, INDEX_FILE);
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  // Text after the last newline: the line being written when the process died (empty when it ended cleanly).
  const tail = lines.pop()!;
  const parse = (l: string, n: number): IndexLine => {
    let line: IndexLine;
    try {
      line = JSON.parse(l) as IndexLine;
    } catch (err) {
      throw new Error(`recoverRecording: ${file} line ${n} is not JSON: ${messageOf(err)}`, { cause: err });
    }
    if ((line.kind !== 'frame' && line.kind !== 'audio') || typeof line.file !== 'string' || typeof line.atMs !== 'number') {
      throw new Error(`recoverRecording: ${file} line ${n} is not a frame or audio entry: ${l}`);
    }
    if (line.kind === 'audio' && typeof line.stream !== 'number') throw new Error(`recoverRecording: ${file} line ${n} is an audio chunk without its stream number: ${l}`);
    return line;
  };
  const entries = lines.map((l, i) => parse(l, i + 1));
  if (tail !== '') {
    let whole = true;
    try {
      JSON.parse(tail);
    } catch {
      whole = false;
    }
    // A half-written line (not JSON) is expected after a crash: reported and left out. A whole line of the wrong shape
    // is a real fault: parse throws it.
    if (whole) entries.push(parse(tail, lines.length + 1));
    else console.error(`[recorder] ${file}: the last line was never finished and is dropped: ${tail}`);
  }
  const frames: { file: string; atMs: number }[] = [];
  const audio: { file: string; atMs: number; stream: number }[] = [];
  for (const e of entries) {
    if (e.kind === 'frame') frames.push({ file: e.file, atMs: e.atMs });
    else audio.push({ file: e.file, atMs: e.atMs, stream: e.stream });
  }
  if (frames.length === 0) throw new Error(`recoverRecording: ${file} lists no frames`);
  const endMs = Math.max(frames[frames.length - 1]!.atMs, audio.length > 0 ? audio[audio.length - 1]!.atMs : -Infinity, loggedEndMs ?? -Infinity);
  return { frames, audio, endMs };
}

/** ffconcat's quoting: inside '…', a ' is written '\''. */
const quote = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

/**
 * An ffmpeg concat list (ffconcat) that shows each frame until the next one, and the last one until `endMs`. Throws for
 * no frames, frames out of time order, or an `endMs` not after the last frame.
 */
export function framesToConcatList(frames: readonly { file: string; atMs: number }[], endMs: number): string {
  if (frames.length === 0) throw new Error('framesToConcatList: there are no frames');
  const lines = ['ffconcat version 1.0'];
  frames.forEach((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1]!.atMs : endMs;
    if (next <= f.atMs) {
      throw new Error(
        i + 1 < frames.length
          ? `framesToConcatList: frames out of time order: ${frames[i + 1]!.file} (${next} ms) is not after ${f.file} (${f.atMs} ms)`
          : `framesToConcatList: endMs ${endMs} is not after the last frame ${f.file} (${f.atMs} ms)`,
      );
    }
    lines.push(`file ${quote(f.file)}`, `duration ${((next - f.atMs) / 1000).toFixed(3)}`);
  });
  // The concat reader ignores the last entry's duration: list the last frame once more so it is held until endMs.
  lines.push(`file ${quote(frames[frames.length - 1]!.file)}`);
  return `${lines.join('\n')}\n`;
}
