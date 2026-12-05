// Casperaki loudness meter: AudioWorkletProcessor (the console's master-strip meter).
//
// Sees every sample of the live player's output (a side branch, nothing comes out of it) and, for each 100 ms block,
// posts { type: 'block', meanSquares: [left, right], truePeak } to the page:
//   meanSquares  mean square of each channel after the ITU-R BS.1770 K-weighting (two biquad stages per channel)
//   truePeak     the largest absolute value of the 4x oversampled signal in the block (any channel, linear)
// The page (src/audio/loudness.ts) does the windows, gating and integration, and computes the filters handed in here.
//
// processorOptions (src/audio/loudness.ts loudnessWorkletOptions):
//   sampleRate      number  the rate the filters were computed for (must be the context's)
//   blockFrames     number  frames per 100 ms block
//   kWeighting      [{b0,b1,b2,a1,a2}, {…}]  the two stages, a0 = 1
//   truePeakPhases  Float64Array[]  one FIR per oversampled phase, newest input first
// Messages in: { type: 'reset' } starts a new block (the filters keep their state).

class CasperakiLoudnessProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions;
    if (!o) throw new Error('casperaki-loudness: no processorOptions');
    if (o.sampleRate !== sampleRate) throw new Error(`casperaki-loudness: filters for ${o.sampleRate} Hz, context at ${sampleRate} Hz`);
    if (!(Number.isInteger(o.blockFrames) && o.blockFrames > 0)) throw new Error(`casperaki-loudness: bad blockFrames ${o.blockFrames}`);
    if (!Array.isArray(o.kWeighting) || o.kWeighting.length !== 2) throw new Error('casperaki-loudness: kWeighting must be two stages');
    if (!Array.isArray(o.truePeakPhases) || o.truePeakPhases.length === 0) throw new Error('casperaki-loudness: no truePeakPhases');
    this.blockFrames = o.blockFrames;
    const [s1, s2] = o.kWeighting;
    this.k = [s1.b0, s1.b1, s1.b2, s1.a1, s1.a2, s2.b0, s2.b1, s2.b2, s2.a1, s2.a2];
    this.phases = o.truePeakPhases.map((p) => Float64Array.from(p));
    this.taps = this.phases[0].length;
    for (const p of this.phases) if (p.length !== this.taps) throw new Error('casperaki-loudness: truePeakPhases of unequal length');
    // Per channel: the two stages' transposed direct form II state, and the true-peak input history (a ring, twice as
    // long so a window of `taps` samples is always contiguous).
    this.channels = [0, 1].map(() => ({ z: new Float64Array(4), hist: new Float64Array(2 * this.taps), at: 0 }));
    this.sums = new Float64Array(2);
    this.frames = 0;
    this.peak = 0;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'reset') this.startBlock();
    };
  }

  startBlock() {
    this.sums.fill(0);
    this.frames = 0;
    this.peak = 0;
  }

  process(inputs) {
    const input = inputs[0];
    // Nothing connected (or the source stopped): no audio, nothing measured.
    if (!input || input.length === 0) return true;
    if (input.length !== 2) throw new Error(`casperaki-loudness: stereo input expected, got ${input.length} channels`);
    const n = input[0].length;
    const [b10, b11, b12, a11, a12, b20, b21, b22, a21, a22] = this.k;
    const taps = this.taps;
    const phases = this.phases;
    let i = 0;
    while (i < n) {
      const end = Math.min(n, i + (this.blockFrames - this.frames));
      for (let c = 0; c < 2; c++) {
        const x = input[c];
        const ch = this.channels[c];
        const z = ch.z;
        const hist = ch.hist;
        let z0 = z[0], z1 = z[1], z2 = z[2], z3 = z[3];
        let sum = 0;
        let peak = this.peak;
        let at = ch.at;
        for (let f = i; f < end; f++) {
          const v = x[f];
          // K-weighting, stage 1 (shelf) then stage 2 (high-pass), transposed direct form II.
          const y1 = b10 * v + z0;
          z0 = b11 * v - a11 * y1 + z1;
          z1 = b12 * v - a12 * y1;
          const y2 = b20 * y1 + z2;
          z2 = b21 * y1 - a21 * y2 + z3;
          z3 = b22 * y1 - a22 * y2;
          sum += y2 * y2;
          // True peak: the newest sample into the history (both halves), then every oversampled phase.
          at = at === 0 ? taps - 1 : at - 1;
          hist[at] = v;
          hist[at + taps] = v;
          for (let p = 0; p < phases.length; p++) {
            const h = phases[p];
            let acc = 0;
            for (let j = 0; j < taps; j++) acc += hist[at + j] * h[j];
            const a = acc < 0 ? -acc : acc;
            if (a > peak) peak = a;
          }
        }
        z[0] = z0; z[1] = z1; z[2] = z2; z[3] = z3;
        ch.at = at;
        this.sums[c] += sum;
        this.peak = peak;
      }
      this.frames += end - i;
      i = end;
      if (this.frames === this.blockFrames) {
        this.port.postMessage({
          type: 'block',
          meanSquares: [this.sums[0] / this.blockFrames, this.sums[1] / this.blockFrames],
          truePeak: this.peak,
        });
        this.startBlock();
      }
    }
    return true;
  }
}

registerProcessor('casperaki-loudness-meter', CasperakiLoudnessProcessor);
