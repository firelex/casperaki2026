// Loudness metering after ITU-R BS.1770-4 / EBU R128 (EBU Tech 3341): the page-side half of the console's loudness
// meter. The audio-thread half (public/worklets/casperaki-loudness-worklet.js) K-weights every sample of the live
// player's output with the filters computed here, and posts each 100 ms block's per-channel mean square and the block's
// true peak (4x oversampled, with the interpolation filter computed here). This module turns those blocks into the
// momentary (400 ms), short-term (3 s) and gated integrated loudness and the true-peak maximum.

/** One biquad stage, normalised so a0 = 1: y[n] = b0 x[n] + b1 x[n-1] + b2 x[n-2] - a1 y[n-1] - a2 y[n-2]. */
export interface Biquad {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

/**
 * The two K-weighting stages of BS.1770 for `sampleRate`: the high-frequency shelf (about +4 dB above 2 kHz, modelling
 * the head) and the "RLB" high-pass (about 38 Hz). BS.1770 publishes the coefficients only at 48 kHz; these are the
 * analog prototypes behind them (shelf centre 1681.97 Hz, gain 3.99984 dB, Q 0.70718; high-pass 38.135 Hz, Q 0.50033),
 * taken to `sampleRate` with the pre-warped bilinear transform, which gives back the published values at 48 kHz.
 */
export function kWeighting(sampleRate: number): readonly [Biquad, Biquad] {
  if (!(Number.isFinite(sampleRate) && sampleRate >= 8000)) throw new Error(`kWeighting: a sample rate of at least 8000 Hz is needed, got ${sampleRate}`);
  const shelf = (() => {
    const f0 = 1681.974450955533;
    const gainDb = 3.999843853973347;
    const q = 0.7071752369554196;
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const vh = 10 ** (gainDb / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return {
      b0: (vh + (vb * k) / q + k * k) / a0,
      b1: (2 * (k * k - vh)) / a0,
      b2: (vh - (vb * k) / q + k * k) / a0,
      a1: (2 * (k * k - 1)) / a0,
      a2: (1 - k / q + k * k) / a0,
    };
  })();
  const highPass = (() => {
    const f0 = 38.13547087602444;
    const q = 0.5003270373238773;
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const a0 = 1 + k / q + k * k;
    // BS.1770 keeps the numerator at 1, -2, 1 (unity gain well above the corner, not normalised by a0).
    return { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  })();
  return [shelf, highPass];
}

/** Oversampling factor of the true-peak meter (BS.1770-4 Annex 2: 4x for 48 kHz and below). */
export const TRUE_PEAK_OVERSAMPLING = 4;
/** Taps per phase of the true-peak interpolator. */
export const TRUE_PEAK_TAPS = 16;

/**
 * The 4x true-peak interpolator, as one FIR per output phase (`TRUE_PEAK_TAPS` taps each, newest input first): a
 * Blackman-windowed sinc with its cut-off at the input's Nyquist frequency. Phase 0 passes the input samples through
 * exactly (so the true peak is never below the sample peak); every phase has unity gain at DC.
 */
export function truePeakPhases(): Float64Array[] {
  const l = TRUE_PEAK_OVERSAMPLING;
  const len = l * TRUE_PEAK_TAPS;
  const centre = len / 2; // an integer multiple of l: phase 0 lands on the input samples
  const phases = Array.from({ length: l }, () => new Float64Array(TRUE_PEAK_TAPS));
  for (let k = 0; k < len; k++) {
    const t = (k - centre) / l;
    const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    // Blackman window over len + 1 points centred on `centre` (k = 0 sits at its first, zero, point).
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * k) / len) + 0.08 * Math.cos((4 * Math.PI * k) / len);
    phases[k % l]![Math.floor(k / l)] = sinc * w;
  }
  for (const p of phases) {
    const sum = p.reduce((a, b) => a + b, 0);
    for (let j = 0; j < p.length; j++) p[j] = p[j]! / sum;
  }
  return phases;
}

/** Length of a measurement block (the gating blocks' 75 % overlap step), seconds. */
export const BLOCK_SEC = 0.1;

/** Frames in one 100 ms block at `sampleRate` (a whole number, or an error). */
export function blockFrames(sampleRate: number): number {
  const n = sampleRate / 10;
  if (!Number.isInteger(n)) throw new Error(`blockFrames: ${sampleRate} Hz has no whole number of frames in 100 ms`);
  return n;
}

/** What the worklet posts every 100 ms. */
export interface LoudnessBlock {
  /** Mean square of each channel's K-weighted signal over the block (left, right). */
  readonly meanSquares: readonly number[];
  /** The highest absolute value of the 4x oversampled (unweighted) signal in the block, any channel; linear. */
  readonly truePeak: number;
}

/** The processorOptions the worklet takes. */
export interface LoudnessWorkletOptions {
  readonly sampleRate: number;
  readonly blockFrames: number;
  readonly kWeighting: readonly Biquad[];
  readonly truePeakPhases: readonly Float64Array[];
}

export function loudnessWorkletOptions(sampleRate: number): LoudnessWorkletOptions {
  return { sampleRate, blockFrames: blockFrames(sampleRate), kWeighting: kWeighting(sampleRate), truePeakPhases: truePeakPhases() };
}

/** Channel weights of BS.1770 for one or two channels (left, right; no surround). */
const CHANNEL_WEIGHTS = [1, 1];

/** Loudness (LUFS) of a weighted sum of channel mean squares. */
export function lufsOfPower(power: number): number {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}

function weightedPower(meanSquares: readonly number[]): number {
  if (meanSquares.length < 1 || meanSquares.length > CHANNEL_WEIGHTS.length) {
    throw new Error(`loudness: blocks of one or two channels only, got ${meanSquares.length}`);
  }
  let p = 0;
  meanSquares.forEach((z, i) => {
    if (!(z >= 0)) throw new Error(`loudness: a channel's mean square must be a number ≥ 0, got ${z}`);
    p += CHANNEL_WEIGHTS[i]! * z;
  });
  return p;
}

const MOMENTARY_BLOCKS = 4; // 400 ms
const SHORT_TERM_BLOCKS = 30; // 3 s
/** BS.1770-4 gates: blocks quieter than −70 LUFS are not counted, nor blocks 10 LU below the ungated-by-it mean. */
export const ABSOLUTE_GATE_LUFS = -70;
export const RELATIVE_GATE_LU = -10;

export interface LoudnessReading {
  /** Momentary loudness (last 400 ms), LUFS; undefined until 400 ms have been measured. */
  readonly momentary: number | undefined;
  /** Short-term loudness (last 3 s), LUFS; undefined until 3 s have been measured. */
  readonly shortTerm: number | undefined;
  /** Gated integrated loudness since the last reset, LUFS; undefined until a gating block passes both gates. */
  readonly integrated: number | undefined;
  /** The highest true peak since the last reset, dBTP; undefined before the first block. */
  readonly truePeakDb: number | undefined;
  /** Seconds measured since the last reset. */
  readonly seconds: number;
}

/** Windows, gating and integration over the worklet's 100 ms blocks. */
export class LoudnessMeter {
  /** Weighted power of every 100 ms block since the reset. */
  private blocks: number[] = [];
  /** Weighted power of every 400 ms gating block (one per 100 ms step, once four blocks exist). */
  private gating: number[] = [];
  private peak = 0;

  push(block: LoudnessBlock): void {
    if (!(block.truePeak >= 0)) throw new Error(`loudness: the true peak must be a number ≥ 0, got ${block.truePeak}`);
    this.blocks.push(weightedPower(block.meanSquares));
    this.peak = Math.max(this.peak, block.truePeak);
    if (this.blocks.length >= MOMENTARY_BLOCKS) this.gating.push(this.meanOfLast(MOMENTARY_BLOCKS));
  }

  reset(): void {
    this.blocks = [];
    this.gating = [];
    this.peak = 0;
  }

  reading(): LoudnessReading {
    const n = this.blocks.length;
    return {
      momentary: n >= MOMENTARY_BLOCKS ? lufsOfPower(this.meanOfLast(MOMENTARY_BLOCKS)) : undefined,
      shortTerm: n >= SHORT_TERM_BLOCKS ? lufsOfPower(this.meanOfLast(SHORT_TERM_BLOCKS)) : undefined,
      integrated: integratedLufs(this.gating),
      truePeakDb: n > 0 ? (this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity) : undefined,
      seconds: n * BLOCK_SEC,
    };
  }

  private meanOfLast(count: number): number {
    let s = 0;
    for (let i = this.blocks.length - count; i < this.blocks.length; i++) s += this.blocks[i]!;
    return s / count;
  }
}

/** BS.1770-4 integrated loudness of 400 ms gating blocks (their weighted powers); undefined if none passes the gates. */
export function integratedLufs(gatingPowers: readonly number[]): number | undefined {
  const absPower = 10 ** ((ABSOLUTE_GATE_LUFS + 0.691) / 10);
  let sum = 0;
  let count = 0;
  for (const p of gatingPowers) {
    if (p > absPower) {
      sum += p;
      count++;
    }
  }
  if (count === 0) return undefined;
  const relPower = (sum / count) * 10 ** (RELATIVE_GATE_LU / 10);
  const gate = Math.max(absPower, relPower);
  sum = 0;
  count = 0;
  for (const p of gatingPowers) {
    if (p > gate) {
      sum += p;
      count++;
    }
  }
  return count === 0 ? undefined : lufsOfPower(sum / count);
}
