#!/usr/bin/env node
// Split-without-effect check (docs/superpowers/specs/2026-11-29-vocal-fx-design.md section 1): a "patch" that is just
// the take's own audio over [s, e] (plus the 10 ms handles), played through the split clips of a replace patch, must
// sound like the take played whole. The Vocal bus alone (CASPERAKI_SOLO=vocals) is rendered twice with the native
// renderer: once whole, once split. Over [s, e] the two RMS levels must be within 0.5 dB, and at each of the two edges
// the largest sample-to-sample jump of the split render must be no bigger than the whole render's.
//
// Needs (no defaults): CASPERAKI_RENDER_BIN (casperaki_render), CASPERAKI_SAMPLE_LIBRARY_ROOT, and ffmpeg on the PATH.
// CASPERAKI_MIX_CONFIG, when set, is passed on to the renderer as the brain does.
// Run after `pnpm -C packages/arrangement build` and `pnpm -C packages/engine-adapter build`.
//   node packages/engine-adapter/scripts/vocal-fx-split-check.mjs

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
  if (!v) throw new Error(`vocal-fx-split-check: set ${name}`);
  return v;
};
const renderBin = need('CASPERAKI_RENDER_BIN');
const sampleRoot = need('CASPERAKI_SAMPLE_LIBRARY_ROOT');
const X = FX_XFADE_SEC;

const song0 = parseSong(JSON.parse(readFileSync(resolve(here, '../../arrangement/test/fixtures/golden/orchestrate/brightPop/brightPop-vertical-slice.song.json'), 'utf8')));
const segment = song0.songStructure[1].name;
const S = sectionStartSec(song0, segment);
const takeFile = resolve(here, '../test/fixtures/vocal-fx-split/take.ogg');
const takeDur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', takeFile], { encoding: 'utf8' }));
const s = 5.0;
const e = 8.0;
if (e + X > takeDur) throw new Error(`vocal-fx-split-check: the fixture take is ${takeDur} s, too short for the span ${s}-${e} s`);

const work = mkdtempSync(join(tmpdir(), 'vocal-fx-split-'));
const takes = join(work, 'takes');
mkdirSync(takes);
const fp = vocalTakeFingerprint(song0, segment, 'Vocal');
copyFileSync(takeFile, join(takes, `${fp}.ogg`));
// The patch is the take's own audio over [s - X, e + X], encoded like a real patch (OGG Vorbis q6, 44.1 kHz stereo).
const patchFile = join(work, 'patch.ogg');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(s - X), '-t', String(e - s + 2 * X), '-i', takeFile, '-c:a', 'libvorbis', '-q:a', '6', '-ar', '44100', '-ac', '2', patchFile]);
const patchSha = createHash('sha256').update(readFileSync(patchFile)).digest('hex');
copyFileSync(patchFile, join(takes, `${patchSha}.ogg`));

const withTake = {
  ...song0,
  aiArtifacts: [
    {
      id: 'split-check-take', kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
      conditioning: { hashes: [fp] }, output: { uri: `vocal-take:${fp}.ogg`, sha256: fp, lufs: -24, durationSeconds: takeDur },
      attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    },
  ],
};
const whole = parseSong(withTake);
const split = applyVocalFx(whole, {
  dropped: [],
  patches: [{ segment, sha256: patchSha, durationSeconds: e - s + 2 * X, takeSha256: fp, on: true, fx: { effect: 'hardTune', mode: 'replace', startSec: s, endSec: e, words: 'split check', reason: 'the patch is the take itself' } }],
});

function render(name, song) {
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
    env: { ...env, CASPERAKI_BITS: '24', CASPERAKI_MIX: '1', CASPERAKI_SOLO: 'vocals' },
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

const rmsDb = (w, from, to) => {
  const a = Math.round(from * w.rate);
  const z = Math.round(to * w.rate);
  let sum = 0;
  for (const ch of w.channels) for (let i = a; i < z; i++) sum += ch[i] * ch[i];
  return 10 * Math.log10(sum / (w.channels.length * (z - a)));
};
const maxJump = (w, at, half = 0.005) => {
  const a = Math.round((at - half) * w.rate);
  const z = Math.round((at + half) * w.rate);
  let m = 0;
  for (const ch of w.channels) for (let i = a + 1; i < z; i++) m = Math.max(m, Math.abs(ch[i] - ch[i - 1]));
  return m;
};

const wholeWav = render('whole', whole);
const splitWav = render('split', split);
const from = S + s;
const to = S + e;
const rW = rmsDb(wholeWav, from, to);
const rS = rmsDb(splitWav, from, to);
console.log(`section ${segment} starts at ${S} s; span ${from}-${to} s; work dir ${work}`);
console.log(`RMS over the span: whole ${rW.toFixed(3)} dB, split ${rS.toFixed(3)} dB, difference ${(rS - rW).toFixed(3)} dB`);
const failures = [];
if (rW < -60) failures.push(`the whole render is nearly silent over the span (${rW.toFixed(1)} dB): the take did not play`);
if (Math.abs(rS - rW) > 0.5) failures.push(`RMS differs by ${(rS - rW).toFixed(3)} dB (limit 0.5)`);
for (const [label, at] of [['start edge', from], ['end edge', to]]) {
  const jw = maxJump(wholeWav, at);
  const js = maxJump(splitWav, at);
  console.log(`${label} (${at} s): largest sample jump whole ${jw.toExponential(4)}, split ${js.toExponential(4)}`);
  if (js > jw) failures.push(`${label}: split jump ${js} is bigger than the whole render's ${jw}`);
}
if (failures.length > 0) throw new Error(`vocal-fx-split-check FAILED:\n- ${failures.join('\n- ')}`);
console.log('vocal-fx-split-check: OK');
