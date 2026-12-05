// The console's loudness meter: the K-weighting and true-peak filters (src/audio/loudness.ts), the audio-thread
// processor that applies them (public/worklets/casperaki-loudness-worklet.js, run here in a sandbox with a stand-in
// AudioWorklet scope), and the windows, gating and integration over its 100 ms blocks.

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { integratedLufs, kWeighting, LoudnessMeter, loudnessWorkletOptions, type LoudnessBlock } from '../src/audio/loudness';

const WORKLET = readFileSync(new URL('../public/worklets/casperaki-loudness-worklet.js', import.meta.url), 'utf8');

/** Runs the worklet over `left`/`right` in 128-frame quanta at `rate`; returns the blocks it posted. */
function runWorklet(rate: number, left: Float32Array, right: Float32Array): LoudnessBlock[] {
  const posted: LoudnessBlock[] = [];
  let Processor: (new (o: unknown) => { process(inputs: Float32Array[][]): boolean }) | undefined;
  class AudioWorkletProcessor {
    port = { postMessage: (m: LoudnessBlock & { type: string }) => posted.push(m), onmessage: null as unknown };
  }
  runInNewContext(WORKLET, {
    AudioWorkletProcessor,
    sampleRate: rate,
    registerProcessor: (name: string, cls: typeof Processor) => {
      expect(name).toBe('casperaki-loudness-meter');
      Processor = cls;
    },
    Float64Array,
    Math,
    Array,
    Number,
    Error,
  });
  if (!Processor) throw new Error('the worklet registered no processor');
  const proc = new Processor({ processorOptions: loudnessWorkletOptions(rate) });
  for (let i = 0; i < left.length; i += 128) {
    proc.process([[left.subarray(i, i + 128), right.subarray(i, i + 128)]]);
  }
  return posted;
}

/** A sine of `hz` at `peakDbfs` (peak), `seconds` long, starting at `phase` radians. */
function sine(rate: number, hz: number, peakDbfs: number, seconds: number, phase = 0): Float32Array {
  const a = 10 ** (peakDbfs / 20);
  const out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < out.length; i++) out[i] = a * Math.sin((2 * Math.PI * hz * i) / rate + phase);
  return out;
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function measure(rate: number, signal: Float32Array): LoudnessMeter {
  const m = new LoudnessMeter();
  for (const b of runWorklet(rate, signal, signal)) m.push(b);
  return m;
}

describe('K-weighting', () => {
  it('at 48 kHz matches the coefficients published in ITU-R BS.1770-4', () => {
    const [shelf, hp] = kWeighting(48000);
    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-8);
    close(shelf.b0, 1.53512485958697);
    close(shelf.b1, -2.69169618940638);
    close(shelf.b2, 1.19839281085285);
    close(shelf.a1, -1.69065929318241);
    close(shelf.a2, 0.73248077421585);
    expect([hp.b0, hp.b1, hp.b2]).toEqual([1, -2, 1]);
    close(hp.a1, -1.99004745483398);
    close(hp.a2, 0.99007225036621);
  });
});

describe('loudness of a test tone (EBU Tech 3341)', () => {
  for (const rate of [48000, 44100]) {
    it(`a 997 Hz sine at −23 dBFS on both channels reads −23.0 LUFS integrated and short-term (${rate} Hz)`, () => {
      const r = measure(rate, sine(rate, 997, -23, 20)).reading();
      expect(r.integrated).toBeCloseTo(-23, 1);
      expect(Math.abs(r.integrated! + 23)).toBeLessThan(0.1);
      expect(Math.abs(r.shortTerm! + 23)).toBeLessThan(0.1);
      expect(Math.abs(r.momentary! + 23)).toBeLessThan(0.1);
      expect(r.seconds).toBeCloseTo(20, 5);
    });
  }

  it('reports nothing before its window is full', () => {
    const r = measure(48000, sine(48000, 997, -23, 2)).reading();
    expect(r.momentary).toBeDefined();
    expect(r.shortTerm).toBeUndefined();
    const empty = new LoudnessMeter().reading();
    expect([empty.momentary, empty.shortTerm, empty.integrated, empty.truePeakDb]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('gating', () => {
  const rate = 48000;
  it('silence and a −80 dBFS stretch do not pull the integrated loudness down (absolute gate)', () => {
    const signal = concat(sine(rate, 997, -23, 10), new Float32Array(rate * 10), sine(rate, 997, -80, 10));
    const r = measure(rate, signal).reading();
    expect(Math.abs(r.integrated! + 23)).toBeLessThan(0.1);
    expect(r.momentary).toBeLessThan(-70);
  });

  it('a stretch more than 10 LU below the rest is left out (relative gate); a louder one counts', () => {
    const quiet = measure(rate, concat(sine(rate, 997, -23, 10), sine(rate, 997, -40, 10))).reading();
    expect(Math.abs(quiet.integrated! + 23)).toBeLessThan(0.1);
    const both = measure(rate, concat(sine(rate, 997, -23, 10), sine(rate, 997, -29, 10))).reading();
    // Both halves count: the power mean of −23 and −29 LUFS.
    const expected = 10 * Math.log10((10 ** (-2.3) + 10 ** (-2.9)) / 2);
    expect(Math.abs(both.integrated! - expected)).toBeLessThan(0.15);
  });

  it('only silence has no integrated loudness; a reset forgets everything', () => {
    expect(integratedLufs([0, 0, 0])).toBeUndefined();
    const m = measure(rate, sine(rate, 997, -23, 5));
    m.reset();
    expect(m.reading().integrated).toBeUndefined();
    expect(m.reading().seconds).toBe(0);
  });
});

describe('true peak', () => {
  it('finds the peak between the samples (a sine at a quarter of the rate, sampled 45° off its crests)', () => {
    const rate = 48000;
    const signal = sine(rate, rate / 4, -6, 1, Math.PI / 4);
    let samplePeak = 0;
    for (const v of signal) samplePeak = Math.max(samplePeak, Math.abs(v));
    const samplePeakDb = 20 * Math.log10(samplePeak);
    expect(samplePeakDb).toBeCloseTo(-9.03, 1);
    const tp = measure(rate, signal).reading().truePeakDb!;
    expect(tp).toBeGreaterThan(samplePeakDb + 2.5);
    expect(Math.abs(tp - -6)).toBeLessThan(0.3);
  });

  it('is never below the sample peak', () => {
    const rate = 44100;
    const signal = sine(rate, 997, -1, 1);
    const tp = measure(rate, signal).reading().truePeakDb!;
    expect(tp).toBeGreaterThanOrEqual(20 * Math.log10(Math.max(...signal.map(Math.abs))) - 1e-6);
    expect(Math.abs(tp - -1)).toBeLessThan(0.05);
  });
});
