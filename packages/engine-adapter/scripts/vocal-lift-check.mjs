#!/usr/bin/env node
// The wetter chorus, measured (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md, "The wetter chorus"): the
// same SoulX take sung in verse1 and in chorus1 of the Bright Pop golden song, rendered natively with the Vocal bus
// alone (CASPERAKI_SOLO=vocals). Each return is isolated by rendering again with that send off on every vocal lane
// (a Pro-mode change of the Vocal track's send to -100, which reaches all its lanes) and subtracting sample by sample. The script prints each
// return's RMS level over each section and the chorus's lift over the verse (expected: the genre's lift, e.g. Bright
// Pop and Casperaki Pop reverb +4 dB, delay +3 dB).
//
// Needs (no defaults): CASPERAKI_RENDER_BIN (casperaki_render), CASPERAKI_SAMPLE_LIBRARY_ROOT, CASPERAKI_MIX_CONFIG (the
// standard mix-config.json). VOCAL_LIFT_GENRE picks the song's genre (default: the golden song's own, brightPop).
// VOCAL_LIFT_PRO_REVERB_DB=<dB> plays the song with a Pro-mode reverb send of that level on the Vocal track (saved for
// "Vocal wet", as the mixer saves it): compare its returns with a run without it.
// Run after `pnpm -C packages/song-schema build`, `pnpm -C packages/arrangement build` and
// `pnpm -C packages/engine-adapter build`.
//   node packages/engine-adapter/scripts/vocal-lift-check.mjs

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyMixOverrides, canonicalStringifySong, parseSong, sectionStartSec, vocalSendLiftDb, vocalTakeFingerprint } from '@casperaki/song-schema';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`vocal-lift-check: set ${name}`);
  return v;
};
const renderBin = need('CASPERAKI_RENDER_BIN');
const sampleRoot = need('CASPERAKI_SAMPLE_LIBRARY_ROOT');
const baseMixConfig = readFileSync(need('CASPERAKI_MIX_CONFIG'), 'utf8');
const proReverb = process.env.VOCAL_LIFT_PRO_REVERB_DB === undefined ? undefined : Number(process.env.VOCAL_LIFT_PRO_REVERB_DB);
if (proReverb !== undefined && !Number.isFinite(proReverb)) throw new Error('vocal-lift-check: VOCAL_LIFT_PRO_REVERB_DB must be a number');

const golden = parseSong(JSON.parse(readFileSync(resolve(here, '../../arrangement/test/fixtures/golden/orchestrate/brightPop/brightPop-vertical-slice.song.json'), 'utf8')));
const song0 = process.env.VOCAL_LIFT_GENRE ? parseSong({ ...golden, genre: process.env.VOCAL_LIFT_GENRE }) : golden;
const VERSE = 'verse1';
const CHORUS = 'chorus1';
const takeFile = resolve(here, '../test/fixtures/vocal-fx-split/take.ogg');
const takeDur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', takeFile], { encoding: 'utf8' }));

const work = mkdtempSync(join(tmpdir(), 'vocal-lift-'));
const takes = join(work, 'takes');
mkdirSync(takes);
const take = (segment) => {
  const fp = vocalTakeFingerprint(song0, segment, 'Vocal');
  copyFileSync(takeFile, join(takes, `${fp}.ogg`));
  return {
    id: `lift-check-${segment}`, kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
    conditioning: { hashes: [fp] }, output: { uri: `vocal-take:${fp}.ogg`, sha256: fp, lufs: -24, durationSeconds: takeDur },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
  };
};
const song = parseSong({ ...song0, aiArtifacts: [take(VERSE), take(CHORUS)] });

/** Renders the song's vocals; `off` turns that send off on every vocal lane. Returns the WAV and the vocal lanes. */
function render(name, off) {
  const dir = join(work, name);
  mkdirSync(dir);
  const pro = { ...(proReverb !== undefined ? { reverb: proReverb } : {}), ...(off ? { [off]: -100 } : {}) };
  const mixConfig = join(dir, 'mix-config.json');
  writeFileSync(mixConfig, Object.keys(pro).length ? applyMixOverrides(baseMixConfig, { lanes: { 'Vocal wet': pro }, buses: {} }, song) : baseMixConfig);
  writeFileSync(join(dir, 'song-in.json'), canonicalStringifySong(song));
  const env = { ...process.env, CASPERAKI_SAMPLE_LIBRARY_ROOT: sampleRoot };
  execFileSync('node', [join(root, 'apps/engine-spike/scripts/emit-brain-roundtrip.mjs')], {
    env: { ...env, BRAIN_SONG_FILE: join(dir, 'song-in.json'), OUT_DIR: dir, CASPERAKI_VOCAL_TAKES_DIR: takes },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const lanes = [];
  for (const f of readdirSync(dir).filter((n) => /^inst-\d+\.json$/u.test(n))) {
    const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    if (j.type !== 'audioClips') continue;
    lanes.push({ name: j.name, fxSends: j.fxSends, fxSendsLift: j.fxSendsLift, clips: j.clips.map((c) => c.segment ?? c.startSec) });
  }
  const wav = join(dir, 'out.wav');
  execFileSync(renderBin, [dir, wav, join(root, 'apps/engine-spike/samples'), sampleRoot], {
    // A fixed gain: the three renders must not be normalised apart.
    env: { ...env, CASPERAKI_BITS: '24', CASPERAKI_MIX: '1', CASPERAKI_SOLO: 'vocals', CASPERAKI_GAIN: '1', CASPERAKI_MIX_CONFIG: mixConfig },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return { wav: readWav(wav), lanes };
}

/** Minimal PCM WAV reader: { rate, channels: Float64Array[] }. */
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
      if (!fmt || fmt.tag !== 1 || fmt.bits !== 24) throw new Error(`${path}: want 24-bit PCM`);
      const n = Math.floor(Math.min(size, b.length - body) / (3 * fmt.ch));
      const channels = Array.from({ length: fmt.ch }, () => new Float64Array(n));
      for (let i = 0; i < n; i++) for (let c = 0; c < fmt.ch; c++) channels[c][i] = b.readIntLE(body + (i * fmt.ch + c) * 3, 3) / 8388608;
      return { rate: fmt.rate, channels };
    }
    pos = body + size + (size % 2);
  }
  throw new Error(`${path}: no data chunk`);
}

/** RMS level (dB) of a - b over [from, to) seconds. */
function diffRmsDb(a, b, from, to) {
  const i0 = Math.round(from * a.rate);
  const i1 = Math.round(to * a.rate);
  let sum = 0;
  for (let c = 0; c < a.channels.length; c++) for (let i = i0; i < i1; i++) sum += (a.channels[c][i] - b.channels[c][i]) ** 2;
  return 10 * Math.log10(sum / (a.channels.length * (i1 - i0)));
}

const all = render('all');
const noReverb = render('no-reverb', 'reverb');
const noDelay = render('no-delay', 'delay');
const zero = { channels: all.wav.channels.map((c) => new Float64Array(c.length)), rate: all.wav.rate };
const window = (segment) => {
  const s = sectionStartSec(song, segment);
  return [s, s + takeDur];
};
const level = (a, b, seg) => diffRmsDb(a.wav, b.wav ?? b, ...window(seg));
const result = {
  genre: song.genre,
  proReverbDb: proReverb ?? null,
  lanes: all.lanes,
  expectedLiftDb: vocalSendLiftDb(song.genre, 'chorus'),
  windowSec: { [VERSE]: window(VERSE), [CHORUS]: window(CHORUS) },
  reverbReturnDb: { [VERSE]: level(all, noReverb, VERSE), [CHORUS]: level(all, noReverb, CHORUS) },
  delayReturnDb: { [VERSE]: level(all, noDelay, VERSE), [CHORUS]: level(all, noDelay, CHORUS) },
  vocalBusDb: { [VERSE]: level(all, zero, VERSE), [CHORUS]: level(all, zero, CHORUS) },
};
result.reverbLiftDb = result.reverbReturnDb[CHORUS] - result.reverbReturnDb[VERSE];
result.delayLiftDb = result.delayReturnDb[CHORUS] - result.delayReturnDb[VERSE];
console.log(JSON.stringify(result, null, 2));
const off = (got, want) => Math.abs(got - want);
if (off(result.reverbLiftDb, result.expectedLiftDb.reverb) > 0.5 || off(result.delayLiftDb, result.expectedLiftDb.delay) > 0.5) {
  console.error(`vocal-lift-check: FAIL — the chorus returns are not lifted by the genre's lift (within 0.5 dB)`);
  process.exit(1);
}
console.log('vocal-lift-check: PASS');
