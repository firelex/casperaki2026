#!/usr/bin/env node
// Backings-silent check (owner 2026-11-29: a telephone or underwater line is lost under backings singing the same words,
// so the section's backing vocals are silent under it). A section with a lead SoulX take, a "Backing vocals 1" and a
// "Backing vocals 2" SoulX take and a telephone patch on the lead over [s, e] is rendered with the native renderer, the
// backing lanes alone (CASPERAKI_SOLO="Backing vocals"), twice: once with the patch unticked (the backings whole), once
// ticked. Two renders of each:
//   dry (mix off: the lanes' clips only, no effect returns): inside [s, e] the ticked render must be at least 60 dB below
//     the unticked one, and outside [s - X, e + X] the two must be the same (difference at least 90 dB down);
//   mix (CASPERAKI_MIX=1, with the reverb and delay returns): printed only. The backings' own reverb and delay tails run
//     on into the span, as they do after any word the backings stop singing.
// VOCAL_FX_BACKING_UNTOUCHED=1 leaves the patch unticked in both renders, to prove the check can fail.
//
// Needs (no defaults): CASPERAKI_RENDER_BIN (casperaki_render), CASPERAKI_SAMPLE_LIBRARY_ROOT, and ffmpeg on the PATH.
// CASPERAKI_MIX_CONFIG, when set, is passed on to the renderer as the brain does.
// Run after `pnpm -C packages/arrangement build` and `pnpm -C packages/engine-adapter build`.
//   node packages/engine-adapter/scripts/vocal-fx-backing-silence-check.mjs

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyVocalFx } from '@casperaki/arrangement';
import { canonicalStringifySong, FX_XFADE_SEC, parseSong, sectionStartSec, vocalTakeFingerprint } from '@casperaki/song-schema';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`vocal-fx-backing-silence-check: set ${name}`);
  return v;
};
const renderBin = need('CASPERAKI_RENDER_BIN');
const sampleRoot = need('CASPERAKI_SAMPLE_LIBRARY_ROOT');
const untouched = process.env.VOCAL_FX_BACKING_UNTOUCHED === '1';
const X = FX_XFADE_SEC;

const song0 = parseSong(JSON.parse(readFileSync(resolve(here, '../../arrangement/test/fixtures/golden/orchestrate/brightPop/brightPop-vertical-slice.song.json'), 'utf8')));
const segment = song0.songStructure[1].name;
const S = sectionStartSec(song0, segment);
const takeFile = resolve(here, '../test/fixtures/vocal-fx-split/take.ogg');
const takeDur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', takeFile], { encoding: 'utf8' }));
const s = 5.0;
const e = 8.0;
if (e + 1 > takeDur) throw new Error(`vocal-fx-backing-silence-check: the fixture take is ${takeDur} s, too short for the span ${s}-${e} s and a second after it`);

const work = mkdtempSync(join(tmpdir(), 'vocal-fx-backing-'));
const takes = join(work, 'takes');
mkdirSync(takes);
const tracks = ['Vocal', 'Backing vocals 1', 'Backing vocals 2'];
const fps = Object.fromEntries(tracks.map((t) => [t, vocalTakeFingerprint(song0, segment, t)]));
for (const t of tracks) copyFileSync(takeFile, join(takes, `${fps[t]}.ogg`));
// The telephone patch's sound does not matter here (only the backing lanes are rendered): a slice of the take.
const patchFile = join(work, 'patch.ogg');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(s - X), '-t', String(e - s + 2 * X), '-i', takeFile, '-c:a', 'libvorbis', '-q:a', '6', '-ar', '44100', '-ac', '2', patchFile]);
const patchSha = createHash('sha256').update(readFileSync(patchFile)).digest('hex');
copyFileSync(patchFile, join(takes, `${patchSha}.ogg`));

const withTakes = parseSong({
  ...song0,
  aiArtifacts: tracks.map((t) => ({
    id: `backing-check-${t}`, kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
    conditioning: { hashes: [fps[t]] }, output: { uri: `vocal-take:${fps[t]}.ogg`, sha256: fps[t], lufs: -24, durationSeconds: takeDur },
    attachedTo: { scope: 'segment', segment, instrument: t },
  })),
});
const withPatch = (on) =>
  applyVocalFx(withTakes, {
    dropped: [],
    patches: [{ segment, sha256: patchSha, durationSeconds: e - s + 2 * X, takeSha256: fps.Vocal, on, fx: { effect: 'telephone', mode: 'replace', startSec: s, endSec: e, words: 'backing check', reason: 'the backings must be silent under it' } }],
  });

function render(name, song, mix) {
  const dir = join(work, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'song-in.json'), canonicalStringifySong(song));
  const env = { ...process.env, CASPERAKI_SAMPLE_LIBRARY_ROOT: sampleRoot };
  execFileSync('node', [join(root, 'apps/engine-spike/scripts/emit-brain-roundtrip.mjs')], {
    env: { ...env, BRAIN_SONG_FILE: join(dir, 'song-in.json'), OUT_DIR: dir, CASPERAKI_VOCAL_TAKES_DIR: takes },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const wav = join(dir, 'out.wav');
  execFileSync(renderBin, [dir, wav, join(root, 'apps/engine-spike/samples'), sampleRoot], {
    env: { ...env, CASPERAKI_BITS: '24', CASPERAKI_MIX: mix ? '1' : '0', CASPERAKI_SOLO: 'Backing vocals' },
    stdio: 'inherit',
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

const energy = (w, from, to) => {
  const a = Math.round(from * w.rate);
  const z = Math.round(to * w.rate);
  let sum = 0;
  for (const ch of w.channels) for (let i = a; i < z; i++) sum += ch[i] * ch[i];
  return sum;
};
const db = (x) => 10 * Math.log10(x);
/** Energy of (b - a) over [from, to), relative to a's energy there (dB). */
const diffDb = (a, b, from, to) => {
  if (a.rate !== b.rate || a.channels.length !== b.channels.length) throw new Error('vocal-fx-backing-silence-check: the two renders differ in format');
  const i0 = Math.round(from * a.rate);
  const i1 = Math.round(to * a.rate);
  let d = 0;
  let w = 0;
  for (let c = 0; c < a.channels.length; c++) for (let i = i0; i < i1; i++) { const x = b.channels[c][i] - a.channels[c][i]; d += x * x; w += a.channels[c][i] ** 2; }
  return db(d / w);
};

const from = S + s;
const to = S + e;
const sectionEnd = S + takeDur;
console.log(`section ${segment} starts at ${S} s; telephone span ${from}-${to} s; backing takes end at ${sectionEnd} s; work dir ${work}`);
const failures = [];
for (const mix of [false, true]) {
  const label = mix ? 'mix' : 'dry';
  const off = render(`${label}-off`, withPatch(false), mix);
  const on = render(`${label}-on`, withPatch(!untouched), mix);
  const inside = db(energy(on, from, to) / energy(off, from, to));
  const before = diffDb(off, on, S, from - X);
  const after = diffDb(off, on, to + X, sectionEnd);
  console.log(`${label}: backings over the span ${db(energy(off, from, to) / ((to - from) * off.rate * off.channels.length)).toFixed(2)} dB whole; ticked minus unticked inside the span ${inside.toFixed(2)} dB`);
  console.log(`${label}: difference (ticked minus unticked) before the span ${before.toFixed(2)} dB, after it ${after.toFixed(2)} dB, relative to the unticked render`);
  if (mix) continue;
  if (!(inside <= -60)) failures.push(`dry: the backings inside the span are only ${inside.toFixed(2)} dB below the whole backings (limit -60)`);
  if (!(before <= -90)) failures.push(`dry: before the span the backings changed (difference ${before.toFixed(2)} dB, limit -90)`);
  if (!(after <= -90)) failures.push(`dry: after the span the backings changed (difference ${after.toFixed(2)} dB, limit -90)`);
}
if (failures.length > 0) throw new Error(`vocal-fx-backing-silence-check FAILED:\n- ${failures.join('\n- ')}`);
console.log('vocal-fx-backing-silence-check: OK');
