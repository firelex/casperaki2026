// Recording from the microphone through an AudioWorklet (hum to song, Record track): each block comes with the
// AudioContext time of its first sample, so a take lines up with what played in the same context to the sample.

/** The worklet: posts every input block (mono) with the context time of its first sample until told to stop. */
export const RECORDER_WORKLET = `
class HumRecorder extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.port.onmessage = (e) => { if (e.data === 'stop') this.on = false; }; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && this.on) this.port.postMessage({ t: currentTime, d: ch.slice(0) });
    return this.on;
  }
}
registerProcessor('hum-recorder', HumRecorder);
`;

/** 16-bit mono PCM WAV of the chunks. */
export function encodeWav(chunks: readonly Float32Array[], sampleRate: number): Blob {
  const n = chunks.reduce((s, c) => s + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i]!)) * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** A metronome click at context time `at` (higher on the bar's first beat). */
export function click(ctx: AudioContext, at: number, accent: boolean) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.frequency.value = accent ? 1760 : 1100;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(accent ? 0.5 : 0.3, at + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
  osc.connect(g).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.08);
}

/**
 * The samples from `songStartAt` on (the context time the song reached the take's start): the count-in and anything
 * recorded before the song got there are dropped. `firstSampleAt` is the context time of the first chunk's first
 * sample. Throws when the recording ended before the song reached its start.
 */
export function trimLeadIn(chunks: readonly Float32Array[], sampleRate: number, firstSampleAt: number, songStartAt: number): Float32Array[] {
  let drop = Math.max(0, Math.round((songStartAt - firstSampleAt) * sampleRate));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  if (drop >= total) throw new Error('The recording stopped before the song reached the start: nothing was recorded.');
  const out: Float32Array[] = [];
  for (const c of chunks) {
    if (drop >= c.length) {
      drop -= c.length;
      continue;
    }
    out.push(drop > 0 ? c.subarray(drop) : c);
    drop = 0;
  }
  return out;
}

export interface MicTake {
  readonly chunks: Float32Array[];
  /** Context time of the first recorded sample (undefined until the first block arrives). */
  readonly firstSampleAt: () => number | undefined;
  /** Stops the microphone and the worklet. */
  stop(): void;
}

const withModule = new WeakSet<BaseAudioContext>();

/** Starts recording the microphone (no echo cancellation, noise suppression or gain control) in `ctx`; nothing of it
 *  is heard. */
export async function recordMicrophone(ctx: AudioContext): Promise<MicTake> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  if (!withModule.has(ctx)) {
    const url = URL.createObjectURL(new Blob([RECORDER_WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    withModule.add(ctx);
  }
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'hum-recorder');
  const sink = ctx.createGain();
  sink.gain.value = 0;
  source.connect(node).connect(sink).connect(ctx.destination);
  const chunks: Float32Array[] = [];
  let first: number | undefined;
  node.port.onmessage = (e: MessageEvent<{ t: number; d: Float32Array }>) => {
    if (first === undefined) first = e.data.t;
    chunks.push(e.data.d);
  };
  return {
    chunks,
    firstSampleAt: () => first,
    stop: () => {
      node.port.postMessage('stop');
      stream.getTracks().forEach((x) => x.stop());
      source.disconnect();
      node.disconnect();
      sink.disconnect();
    },
  };
}
