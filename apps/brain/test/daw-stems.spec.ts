// The DAW export's stems: one per track, a vocal track's lanes (dry, wet, the wetter chorus's lifted wet lanes) in one
// stem (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md, "The wetter chorus").
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { stemPlan, sumWavFiles } from '../src/export/stems.js';

/** A 24-bit stereo PCM WAV of these interleaved integer samples. */
function wav24(samples: number[], rate = 44100): Buffer {
  const data = Buffer.alloc(samples.length * 3);
  samples.forEach((v, i) => data.writeIntLE(v, i * 3, 3));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 6, 28);
  h.writeUInt16LE(6, 32);
  h.writeUInt16LE(24, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
const samplesOf = (b: Buffer) => Array.from({ length: (b.length - 44) / 3 }, (_, i) => b.readIntLE(44 + i * 3, 3));

describe('the stems of a DAW export', () => {
  const lanes = ['Drums', 'Vocal wet', 'Vocal wet+preChorus', 'Vocal wet+chorus', 'Backing vocals 1 wet+chorus', 'Sample Transitions FX'];

  it('one stem per track: a vocal track\'s lanes together, in the engine\'s order', () => {
    expect(stemPlan(lanes, [])).toEqual([
      { name: 'Drums', lanes: ['Drums'] },
      { name: 'Vocal', lanes: ['Vocal wet', 'Vocal wet+preChorus', 'Vocal wet+chorus'] },
      { name: 'Backing vocals 1', lanes: ['Backing vocals 1 wet+chorus'] },
      { name: 'Sample Transitions FX', lanes: ['Sample Transitions FX'] },
    ]);
  });

  it('the chosen tracks only; a track the engine does not play is an error naming it', () => {
    expect(stemPlan(lanes, ['Vocal'])).toEqual([{ name: 'Vocal', lanes: ['Vocal wet', 'Vocal wet+preChorus', 'Vocal wet+chorus'] }]);
    expect(() => stemPlan(lanes, ['Vocal wet+chorus'])).toThrow(/Vocal wet\+chorus/u);
    expect(() => stemPlan(lanes, ['Keys'])).toThrow(/Keys/u);
  });

  it('a stem of several lanes is their renders summed, sample by sample', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daw-stems-'));
    writeFileSync(join(dir, 'a.wav'), wav24([1, -2, 1000, 8000000]));
    writeFileSync(join(dir, 'b.wav'), wav24([3, 4, -1000, -8000000]));
    sumWavFiles([join(dir, 'a.wav'), join(dir, 'b.wav')], join(dir, 'sum.wav'));
    const out = readFileSync(join(dir, 'sum.wav'));
    expect(out.subarray(0, 44)).toEqual(wav24([0, 0, 0, 0]).subarray(0, 44));
    expect(samplesOf(out)).toEqual([4, 2, 0, 0]);
  });

  it('summing renders of different formats or lengths, or past full scale, throws', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daw-stems-'));
    writeFileSync(join(dir, 'a.wav'), wav24([1, 2]));
    writeFileSync(join(dir, 'long.wav'), wav24([1, 2, 3, 4]));
    writeFileSync(join(dir, 'rate.wav'), wav24([1, 2], 48000));
    writeFileSync(join(dir, 'loud.wav'), wav24([8000000, 0]));
    expect(() => sumWavFiles([join(dir, 'a.wav'), join(dir, 'long.wav')], join(dir, 'x.wav'))).toThrow(/length/u);
    expect(() => sumWavFiles([join(dir, 'a.wav'), join(dir, 'rate.wav')], join(dir, 'x.wav'))).toThrow(/format/u);
    expect(() => sumWavFiles([join(dir, 'loud.wav'), join(dir, 'loud.wav')], join(dir, 'x.wav'))).toThrow(/full scale/u);
  });
});
