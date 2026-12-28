// The sound of MAKE's book examples, made in the browser (Web Audio): a soft piano-like voice for notes, a small drum
// kit for drum grids, and the effects a "listen" example switches on and off. Nothing is downloaded and no sign-in is
// needed, so the books play for anyone who opens them.

import type { Beat, Drum, Effect } from './format';

/** A note to play: its key (MIDI number, 60 = middle C), when and how long (seconds from the start), how loud (0-1). */
export interface Note {
  pitch: number;
  at: number;
  length: number;
  loudness: number;
}

let shared: AudioContext | undefined;
/** The page's one audio context, made on the first Play (browsers allow sound only after a tap). */
export function audio(): AudioContext {
  shared ??= new AudioContext();
  if (shared.state === 'suspended') void shared.resume();
  return shared;
}

const freq = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

function playNote(ctx: AudioContext, out: AudioNode, n: Note, t0: number) {
  const start = t0 + n.at;
  const end = start + n.length;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(0.32 * n.loudness, start + 0.006);
  env.gain.exponentialRampToValueAtTime(0.12 * n.loudness, start + Math.min(0.5, n.length));
  env.gain.setValueAtTime(0.12 * n.loudness, end);
  env.gain.exponentialRampToValueAtTime(0.0001, end + 0.25);
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.setValueAtTime(Math.min(9000, freq(n.pitch) * 6), start);
  tone.frequency.exponentialRampToValueAtTime(Math.min(4000, freq(n.pitch) * 2.5), start + 0.4);
  tone.connect(env).connect(out);
  for (const [type, mult, level] of [['triangle', 1, 1], ['sine', 2, 0.25], ['sine', 0.5, 0.2]] as const) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq(n.pitch) * mult;
    const g = ctx.createGain();
    g.gain.value = level;
    o.connect(g).connect(tone);
    o.start(start);
    o.stop(end + 0.3);
  }
}

let noiseBuffer: AudioBuffer | undefined;
function noise(ctx: AudioContext): AudioBufferSourceNode {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = noiseBuffer;
  return s;
}

function hit(ctx: AudioContext, out: AudioNode, drum: Drum, t: number) {
  const env = (level: number, decay: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    g.connect(out);
    return g;
  };
  const filtered = (type: BiquadFilterType, f: number, level: number, decay: number) => {
    const s = noise(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.value = f;
    s.connect(flt).connect(env(level, decay));
    s.start(t);
    s.stop(t + decay + 0.05);
  };
  const thump = (from: number, to: number, level: number, decay: number) => {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + decay * 0.8);
    o.connect(env(level, decay));
    o.start(t);
    o.stop(t + decay + 0.05);
  };
  switch (drum) {
    case 'kick': return thump(150, 42, 0.9, 0.45);
    case 'snare': thump(190, 150, 0.25, 0.12); return filtered('bandpass', 1900, 0.55, 0.2);
    case 'hat': return filtered('highpass', 8000, 0.22, 0.05);
    case 'open': return filtered('highpass', 7000, 0.2, 0.35);
    case 'clap': for (const d of [0, 0.012, 0.024]) filtered('bandpass', 1200, 0.4, 0.09 + d); return;
    case 'tom': return thump(160, 95, 0.6, 0.3);
    case 'crash': return filtered('highpass', 4500, 0.28, 1.4);
  }
}

/** How long a drum grid lasts and when each step starts (seconds). */
export function beatTimes(beat: Beat): { step: number; length: number } {
  const step = 60 / beat.tempo / beat.stepsPerBeat;
  return { step, length: step * beat.rows[0]!.steps.length };
}

/** The effect's path from `input` to `out`, and how to switch it on and off while it plays (a quick crossfade). */
function effectPath(ctx: AudioContext, input: AudioNode, out: AudioNode, effect: Effect): (on: boolean) => void {
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  input.connect(dry).connect(out);
  wet.connect(out);
  let into: AudioNode;
  switch (effect) {
    case 'reverb': {
      const c = ctx.createConvolver();
      const len = ctx.sampleRate * 2.6;
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5;
      }
      c.buffer = ir;
      const both = ctx.createGain();
      input.connect(both);
      both.connect(c).connect(wet);
      const keep = ctx.createGain();
      both.connect(keep).connect(wet);
      return crossfade(ctx, dry, wet, 1, 1);
    }
    case 'echo': {
      const d = ctx.createDelay(2);
      d.delayTime.value = 0.36;
      const fb = ctx.createGain();
      fb.gain.value = 0.45;
      const sum = ctx.createGain();
      input.connect(sum);
      sum.connect(wet);
      sum.connect(d);
      d.connect(fb).connect(d);
      d.connect(wet);
      return crossfade(ctx, dry, wet, 1, 1);
    }
    case 'bass-cut':
    case 'treble-cut': {
      const f = ctx.createBiquadFilter();
      f.type = effect === 'bass-cut' ? 'highpass' : 'lowpass';
      f.frequency.value = effect === 'bass-cut' ? 700 : 900;
      f.Q.value = 0.9;
      into = f;
      break;
    }
    case 'pan': {
      const p = ctx.createStereoPanner();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.4;
      const depth = ctx.createGain();
      depth.gain.value = 1;
      lfo.connect(depth).connect(p.pan);
      lfo.start();
      into = p;
      break;
    }
    case 'louder': {
      const g = ctx.createGain();
      g.gain.value = 2.2;
      into = g;
      return route(ctx, input, into, wet, dry, 0.45);
    }
    case 'compress': {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = -32;
      c.ratio.value = 10;
      c.attack.value = 0.003;
      c.release.value = 0.15;
      const makeUp = ctx.createGain();
      makeUp.gain.value = 2.4;
      c.connect(makeUp);
      input.connect(c);
      makeUp.connect(wet);
      return crossfade(ctx, dry, wet, 1, 1);
    }
    case 'distort': {
      const w = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * 6) * 0.6;
      }
      w.curve = curve;
      into = w;
      break;
    }
  }
  return route(ctx, input, into, wet, dry, 1);
}

function route(ctx: AudioContext, input: AudioNode, node: AudioNode, wet: GainNode, dry: GainNode, dryLevel: number) {
  input.connect(node).connect(wet);
  return crossfade(ctx, dry, wet, dryLevel, 1);
}

function crossfade(ctx: AudioContext, dry: GainNode, wet: GainNode, dryLevel: number, wetLevel: number) {
  const set = (on: boolean) => {
    const t = ctx.currentTime;
    dry.gain.setTargetAtTime(on ? 0 : dryLevel, t, 0.02);
    wet.gain.setTargetAtTime(on ? wetLevel : 0, t, 0.02);
  };
  dry.gain.value = dryLevel;
  wet.gain.value = 0;
  return set;
}

export interface Playing {
  /** When the music started (the audio clock, seconds). */
  t0: number;
  stop(): void;
  /** Switch the example's effect on or off while it plays (a "listen" example only). */
  setEffect(on: boolean): void;
}

/** Plays notes and/or a drum grid (looped `loops` times), through an effect when one is given. */
export function play(opts: { notes?: Note[]; beat?: Beat; loops?: number; effect?: Effect; effectOn?: boolean }): Playing {
  const ctx = audio();
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);
  const input = ctx.createGain();
  const setEffect = opts.effect ? effectPath(ctx, input, master, opts.effect) : (input.connect(master), () => undefined);
  setEffect(Boolean(opts.effectOn));
  const t0 = ctx.currentTime + 0.08;
  for (const n of opts.notes ?? []) playNote(ctx, input, n, t0);
  if (opts.beat) {
    const { step, length } = beatTimes(opts.beat);
    for (let loop = 0; loop < (opts.loops ?? 1); loop++)
      for (const r of opts.beat.rows) r.steps.forEach((on, i) => on && hit(ctx, input, r.drum, t0 + loop * length + i * step));
  }
  return {
    t0,
    setEffect,
    stop() {
      const t = ctx.currentTime;
      master.gain.setTargetAtTime(0, t, 0.03);
      setTimeout(() => master.disconnect(), 300);
    },
  };
}
