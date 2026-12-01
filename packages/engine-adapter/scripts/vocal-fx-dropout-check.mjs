#!/usr/bin/env node
// Dropout check (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R4): a 2-section excerpt of the golden brightPop song
// (preChorus1, then chorus1) with a lead take on preChorus1 and a dropout from 12.006 s into it to the chorus, rendered
// with the native renderer (the WASM engine's code) through the emit script, as the brain renders.
//
// The band is rendered alone by muting the lead's lane in Pro mode (laneOverrides "Vocal wet" at -100 dB: the take
// still plays for the song, so the dropout applies). The render without the dropout is the same engine envelope with
// the dropout's volume automation taken out. The engine seeds its humanization (velocities) from the song text
// (Resolver.h: Random::seedFromString(songJson)), so any change to the envelope, this one too, plays the humanized
// lanes (bass, synths) a little differently everywhere: around the span their levels are compared within
// RESEED_DB (measured: a song.json with one unrelated field added moves a synth pad's level by up to 2 dB a window),
// and the lanes without humanization (kicks, drums, the transition sounds) sample for sample.
// Reported, with and without it: the band's level before the span, in it, in its second half (after the reverb and
// delay returns' tails) and after it, for the whole band and for each group bus alone (CASPERAKI_SOLO); the transition
// sounds (the fx group: the shared transition track and the noise risers) keep playing by the coordinator's ruling.
// Then Review Focus 3: with the drums muted in Pro mode as well, the drums alone stay silent everywhere, the dropout's
// return to 0 dB included.
//
// Needs (no defaults): CASPERAKI_RENDER_BIN (casperaki_render), CASPERAKI_SAMPLE_LIBRARY_ROOT, CASPERAKI_MIX_CONFIG (the
// standard mix-config.json), and ffprobe on the PATH. Run after building song-schema, arrangement and engine-adapter.
//   node packages/engine-adapter/scripts/vocal-fx-dropout-check.mjs

import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalStringifySong, parseSong, sectionStartSec, vocalTakeFingerprint } from '@casperaki/song-schema';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`vocal-fx-dropout-check: set ${name}`);
  return v;
};
const renderBin = need('CASPERAKI_RENDER_BIN');
const sampleRoot = need('CASPERAKI_SAMPLE_LIBRARY_ROOT');
const baseConfig = JSON.parse(readFileSync(need('CASPERAKI_MIX_CONFIG'), 'utf8'));

const golden = JSON.parse(readFileSync(resolve(here, '../../arrangement/test/fixtures/golden/orchestrate/brightPop/brightPop-vertical-slice.song.json'), 'utf8'));
const PRE = 'preChorus1';
const NEXT = 'chorus1';
const keep = new Set([PRE, NEXT]);
const excerpt0 = parseSong({
  ...golden,
  songStructure: golden.songStructure.filter((s) => keep.has(s.name)),
  arrangement: Object.fromEntries(Object.entries(golden.arrangement).filter(([k]) => keep.has(k))),
});
const sectionSec = sectionStartSec(excerpt0, NEXT) - sectionStartSec(excerpt0, PRE);
const WORD = 12.006;

const takeFile = resolve(here, '../test/fixtures/vocal-fx-split/take.ogg');
const takeDur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', takeFile], { encoding: 'utf8' }));
const work = mkdtempSync(join(tmpdir(), 'vocal-fx-dropout-'));
const takes = join(work, 'takes');
mkdirSync(takes);
const fp = vocalTakeFingerprint(excerpt0, PRE, 'Vocal');
copyFileSync(takeFile, join(takes, `${fp}.ogg`));

const songWith = (dropoutOn) =>
  parseSong({
    ...excerpt0,
    aiArtifacts: [
      {
        id: 'dropout-check-take', kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
        conditioning: { hashes: [fp] }, output: { uri: `vocal-take:${fp}.ogg`, sha256: fp, lufs: -24, durationSeconds: takeDur },
        attachedTo: { scope: 'segment', segment: PRE, instrument: 'Vocal' },
      },
      {
        id: 'vocal-fx:preChorus1:dropout:check', kind: 'vocal-fx', modelId: 'casperaki-vocal-fx', modelVersion: '1',
        conditioning: { hashes: [fp] },
        attachedTo: { scope: 'segment', segment: PRE, instrument: 'Vocal' },
        vocalFx: { effect: 'dropout', mode: 'band', startSec: WORD, endSec: sectionSec, words: 'check', reason: 'the dropout check' },
        ...(dropoutOn ? {} : { muted: true }),
      },
    ],
  });

/** The engine envelope of `song` in a new folder `name` (the emit script, as the brain runs it). */
function emit(name, song) {
  const dir = join(work, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'song-in.json'), canonicalStringifySong(song));
  execFileSync('node', [join(root, 'apps/engine-spike/scripts/emit-brain-roundtrip.mjs')], {
    env: { ...process.env, CASPERAKI_SAMPLE_LIBRARY_ROOT: sampleRoot, BRAIN_SONG_FILE: join(dir, 'song-in.json'), OUT_DIR: dir, CASPERAKI_VOCAL_TAKES_DIR: takes },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return dir;
}

/** A copy of an emitted envelope with the dropout's volume automation taken out (a block the dropout made is removed,
 *  the points of another block are left as the adapter had them: none here, the excerpt has no fades). */
function withoutDropout(dir, name) {
  const out = join(work, name);
  cpSync(dir, out, { recursive: true });
  const song = JSON.parse(readFileSync(join(out, 'song.json'), 'utf8'));
  let removed = 0;
  for (const seg of Object.values(song.arrangement)) {
    for (const [inst, block] of Object.entries(seg.signalProcessors)) {
      if (block.type !== 'dropout') throw new Error(`vocal-fx-dropout-check: ${inst} has a ${block.type} block, which this check does not expect`);
      delete seg.signalProcessors[inst];
      removed++;
    }
  }
  if (removed === 0) throw new Error('vocal-fx-dropout-check: the envelope has no dropout automation to take out');
  writeFileSync(join(out, 'song.json'), JSON.stringify(song));
  return out;
}

/** The envelope in `dir` rendered with the mix on, the lanes `laneOverrides` set in Pro mode, `solo` alone. */
function render(dir, wavName, laneOverrides, solo) {
  const cfg = join(dir, `${wavName}.mix-config.json`);
  writeFileSync(cfg, JSON.stringify({ ...baseConfig, laneOverrides }));
  const wav = join(dir, `${wavName}.wav`);
  execFileSync(renderBin, [dir, wav, join(root, 'apps/engine-spike/samples'), sampleRoot], {
    env: { ...process.env, CASPERAKI_SAMPLE_LIBRARY_ROOT: sampleRoot, CASPERAKI_MIX_CONFIG: cfg, CASPERAKI_BITS: '24', CASPERAKI_MIX: '1', ...(solo ? { CASPERAKI_SOLO: solo } : {}) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return readWav(wav);
}

/** Minimal PCM/float WAV reader: { rate, channels: Float64Array[] }. */
function readWav(path) {
  const b = readFileSync(path);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${path} is not a WAV file`);
  let pos = 12;
  let fmt;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(body), ch: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data') {
      if (!fmt) throw new Error(`${path}: data before fmt`);
      const bytes = fmt.bits / 8;
      const n = Math.floor(Math.min(size, b.length - body) / (bytes * fmt.ch));
      const channels = Array.from({ length: fmt.ch }, () => new Float64Array(n));
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < fmt.ch; c++) {
          const o = body + (i * fmt.ch + c) * bytes;
          channels[c][i] =
            fmt.tag === 3 ? (fmt.bits === 32 ? b.readFloatLE(o) : b.readDoubleLE(o))
            : fmt.bits === 24 ? b.readIntLE(o, 3) / 8388608
            : fmt.bits === 16 ? b.readInt16LE(o) / 32768
            : (() => { throw new Error(`${path}: unsupported ${fmt.bits}-bit WAV`); })();
        }
      }
      return { rate: fmt.rate, channels };
    }
    pos = body + size + (size % 2);
  }
  throw new Error(`${path}: no data chunk`);
}

const rmsDb = (w, from, to) => {
  const a = Math.round(from * w.rate);
  const z = Math.round(to * w.rate);
  let sum = 0;
  for (const ch of w.channels) for (let i = a; i < z; i++) sum += ch[i] * ch[i];
  return sum === 0 ? -Infinity : 10 * Math.log10(sum / (w.channels.length * (z - a)));
};
const peakDb = (w, from, to) => {
  const a = Math.round(from * w.rate);
  const z = Math.round(to * w.rate);
  let m = 0;
  for (const ch of w.channels) for (let i = a; i < z; i++) m = Math.max(m, Math.abs(ch[i]));
  return m === 0 ? -Infinity : 20 * Math.log10(m);
};
const diffDb = (a, b, from, to) => {
  const i0 = Math.round(from * a.rate);
  const i1 = Math.round(to * a.rate);
  let d = 0;
  let w = 0;
  for (let c = 0; c < a.channels.length; c++) for (let i = i0; i < i1; i++) { const x = b.channels[c][i] - a.channels[c][i]; d += x * x; w += a.channels[c][i] ** 2; }
  return d === 0 ? -Infinity : 10 * Math.log10(d / w);
};
const f = (x) => (x === -Infinity ? '-inf' : x.toFixed(1));

const s = WORD;
const e = sectionSec;
const W = {
  before: [s - 2, s - 0.05],
  span: [s + 0.02, e - 0.02],
  late: [(s + e) / 2, e - 0.02],
  after: [e + 0.02, e + 2],
};
const lead = { 'Vocal wet': { volumeDb: -100 } };
/** How far a humanized lane's level may move around the span (dB): the reseed's spread, see above. */
const RESEED_DB = 3.5;
/** The group buses whose lanes are not humanized: sample for sample the same before the span. */
const EXACT = new Set(['kicks', 'drums', 'fx']);
const onDir = emit('dropout-on', songWith(true));
const offDir = withoutDropout(onDir, 'dropout-off');
const row = (label, off, on) =>
  `${label.padEnd(12)} | ${Object.values(W).map(([a, z]) => `${f(rmsDb(off, a, z)).padStart(6)} ${f(rmsDb(on, a, z)).padStart(6)}`).join(' | ')} | ${f(diffDb(off, on, 0, s - 0.011)).padStart(5)}`;
console.log(`excerpt ${PRE} (0-${e} s) + ${NEXT}; dropout ${s}-${e} s (fades ${0.01} s); the lead muted in Pro mode; work dir ${work}`);
console.log('RMS dBFS, without / with the dropout:');
console.log('             |  before (10.0-12.0) |  span (12.0-16.0)   |  2nd half (14-16)   |  after (16-18)      | on-off before the span (dB)');
const failures = [];
const bandOff = render(offDir, 'band', lead);
const bandOn = render(onDir, 'band', lead);
console.log(row('whole band', bandOff, bandOn));
for (const k of ['before', 'after']) {
  const d = rmsDb(bandOn, ...W[k]) - rmsDb(bandOff, ...W[k]);
  if (Math.abs(d) > 1) failures.push(`the whole band ${k} the span moved ${d.toFixed(2)} dB (limit 1)`);
}
if (rmsDb(bandOn, ...W.span) > rmsDb(bandOff, ...W.span) - 6) failures.push('the whole band is not lower in the span');
// the chorus downbeat: the fade back up ends one engine block before it (dropouts.ts ENGINE_BLOCK_SEC), so its first
// 10 ms play at full level
const downbeat = (w) => peakDb(w, e, e + 0.01);
console.log(`the chorus downbeat (its first 10 ms), peak: without ${f(downbeat(bandOff))} dBFS, with ${f(downbeat(bandOn))} dBFS (difference ${(downbeat(bandOn) - downbeat(bandOff)).toFixed(2)} dB)`);
if (Math.abs(downbeat(bandOn) - downbeat(bandOff)) > 0.5) failures.push(`the chorus downbeat's peak moved ${(downbeat(bandOn) - downbeat(bandOff)).toFixed(2)} dB (limit 0.5)`);
for (const group of ['kicks', 'drums', 'percussion', 'bass', 'keys', 'synths', 'leadSynths', 'fx']) {
  const off = render(offDir, `solo-${group}`, lead, group);
  const on = render(onDir, `solo-${group}`, lead, group);
  if (rmsDb(off, 0, e + 2) < -90) continue; // the group does not play in the excerpt
  console.log(row(group, off, on));
  console.log(`${''.padEnd(12)}   downbeat peak (first 10 ms of ${NEXT}): ${f(peakDb(off, e, e + 0.01))} / ${f(peakDb(on, e, e + 0.01))} dBFS`);
  if (EXACT.has(group) && diffDb(off, on, 0, s - 0.011) > -90) failures.push(`${group}: the render before the span changed`);
  for (const k of ['before', 'after']) {
    const d = rmsDb(on, ...W[k]) - rmsDb(off, ...W[k]);
    if (Math.abs(d) > RESEED_DB) failures.push(`${group}: its level ${k} the span moved ${d.toFixed(2)} dB (limit ${RESEED_DB})`);
  }
  if (group === 'fx') {
    if (diffDb(off, on, 0, off.channels[0].length / off.rate) > -90) failures.push('fx: the transition sounds changed (they are out of the dropout\'s reach and must play as they did)');
  } else if (rmsDb(on, ...W.late) > -60) failures.push(`${group}: not silent in the span's second half (${f(rmsDb(on, ...W.late))} dB)`);
}

// Review Focus 3: the drums muted in Pro mode stay muted, the dropout's way back to 0 dB included
const muted = render(onDir, 'drums-muted', { ...lead, Drums: { volumeDb: -100 } }, 'Drums');
const len = muted.channels[0].length / muted.rate;
console.log(`drums muted in Pro mode, dropout on, the drums alone: peak ${f(peakDb(muted, 0, len))} dBFS over the whole render, ${f(peakDb(muted, e, len))} dBFS after the span`);
if (peakDb(muted, 0, len) > -120) failures.push('the drums muted in Pro mode sound somewhere: the dropout unmuted them');
if (failures.length > 0) throw new Error(`vocal-fx-dropout-check FAILED:\n- ${failures.join('\n- ')}`);
console.log('vocal-fx-dropout-check: OK');
