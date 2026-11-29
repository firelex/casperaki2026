// The stems of a DAW export: one per track. A vocal track plays on several engine lanes (its dry, wet and the wetter
// chorus's lifted wet lanes, @casperaki/song-schema vocal-lanes.ts) but is one track in the mixer and one stem here.
// casperaki_render renders one lane at a time (CASPERAKI_STEM_LANE), so a stem of several lanes is their renders
// summed sample by sample (the mix is the sum of its lanes, so the sum is the track's stem).

import { readFileSync, writeFileSync } from 'node:fs';

import { trackOfLane } from '@casperaki/song-schema';

import { parseWavHeader } from '../routes/renders.js';

/** The stems to export: the tracks of the engine's lanes `lanes` (in their order), each with its lanes; only the tracks
 *  in `requested` when it is not empty. Throws for a requested track the engine does not play. */
export function stemPlan(lanes: readonly string[], requested: readonly string[]): { name: string; lanes: string[] }[] {
  const stems: { name: string; lanes: string[] }[] = [];
  for (const lane of lanes) {
    const name = trackOfLane(lane);
    const stem = stems.find((s) => s.name === name);
    if (stem) stem.lanes.push(lane);
    else stems.push({ name, lanes: [lane] });
  }
  const unknown = requested.filter((t) => !stems.some((s) => s.name === t));
  if (unknown.length) throw new Error(`not tracks the engine plays: ${unknown.join(', ')}`);
  return requested.length ? stems.filter((s) => requested.includes(s.name)) : stems;
}

/** Writes to `out` the sample-by-sample sum of the integer PCM WAV files `parts` (the same format and length; the
 *  header of the first). Throws when they differ or a sum passes full scale. */
export function sumWavFiles(parts: readonly string[], out: string): void {
  if (parts.length === 0) throw new Error('sumWavFiles: no files to sum');
  const bufs = parts.map((p) => readFileSync(p));
  const heads = bufs.map((b) => parseWavHeader(b));
  const h = heads[0]!;
  if (h.audioFormat !== 1 || (h.bitsPerSample !== 16 && h.bitsPerSample !== 24)) {
    throw new Error(`sumWavFiles: ${parts[0]} is not 16- or 24-bit integer PCM (format ${h.audioFormat}, ${h.bitsPerSample} bits)`);
  }
  heads.forEach((x, i) => {
    if (x.audioFormat !== h.audioFormat || x.bitsPerSample !== h.bitsPerSample || x.channels !== h.channels || x.sampleRate !== h.sampleRate) {
      throw new Error(`sumWavFiles: ${parts[i]} has another format than ${parts[0]}`);
    }
    if (x.dataSize !== h.dataSize) throw new Error(`sumWavFiles: ${parts[i]} has another length (${x.dataSize} bytes of audio) than ${parts[0]} (${h.dataSize})`);
  });
  const bytes = h.bitsPerSample / 8;
  const max = 2 ** (h.bitsPerSample - 1) - 1;
  const min = -(2 ** (h.bitsPerSample - 1));
  const sum = Buffer.from(bufs[0]!.subarray(0, h.dataStart + h.dataSize));
  for (let o = 0; o + bytes <= h.dataSize; o += bytes) {
    let v = 0;
    bufs.forEach((b, i) => (v += b.readIntLE(heads[i]!.dataStart + o, bytes)));
    if (v > max || v < min) throw new Error(`sumWavFiles: the sum of ${parts.join(', ')} passes full scale at byte ${o} of the audio`);
    sum.writeIntLE(v, h.dataStart + o, bytes);
  }
  writeFileSync(out, sum);
}
