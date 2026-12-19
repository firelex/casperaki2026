// The loudness check (docs/superpowers/specs/2026-12-06-loudness-check-design.md): the song rendered as export makes
// it (the editor's Pro mix, mastered towards the song's reference), measured per section: the mastered mix's loudness
// and true peak, the unmastered mix's loudness, and chosen group buses rendered alone. Each project's last check is
// kept (in memory) so the next one says what changed, and whether the audio changed at all.

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { beatsPerBar, canonicalStringifySong, sectionStartSec, timeSignatureOf, type MixOverrides, type Song } from '@casperaki/song-schema';

import { parseWavHeader, readerFor } from '../routes/renders.js';
import type { RenderService } from './renderService.js';

/** The mix's group buses (mix-config typeToFxGroup), each renderable alone. */
export const CHECK_GROUPS = ['vocals', 'drums', 'kicks', 'bass', 'synths', 'leadSynths', 'keys', 'electricGuitars', 'acousticGuitars', 'orchestral', 'percussion', 'fx'] as const;
export type CheckGroup = (typeof CHECK_GROUPS)[number];
/** Each group is one more render (about 20 s). */
export const MAX_CHECK_GROUPS = 3;
/** A difference smaller than this (dB) is reported as no change. */
const SAME_DB = 0.05;

export interface Measured {
  /** Integrated loudness (LUFS); null when the stretch is silent. */
  readonly lufs: number | null;
  /** True peak (dBTP); null when silent. */
  readonly peakDb: number | null;
}

/** The frequency bands a section's sound is split into (Hz, low inclusive): how much of it is sub, bass, body, presence,
 *  brightness and air (owner 2026-12-13: is the chorus brighter and fuller than the verse?). */
export const BANDS = [
  ['sub', 20, 60],
  ['bass', 60, 250],
  ['lowMid', 250, 1000],
  ['mid', 1000, 4000],
  ['high', 4000, 12000],
  ['air', 12000, 20000],
] as const;
export type Band = (typeof BANDS)[number][0];
/** Each band's share of a section's sound, in dB against all of it (0 = all of it; -20 = a hundredth). */
export type BandShares = Readonly<Record<Band, number>>;

export interface SectionLoudness {
  readonly section: string;
  readonly startSec: number;
  readonly endSec: number;
  /** The mastered mix. */
  readonly mix: Measured;
  /** The mix before mastering. */
  readonly unmasteredLufs: number | null;
  /** Each checked group alone (unmastered: mastering works on the whole mix). */
  readonly groups: Readonly<Record<string, number | null>>;
  /** The unmastered mix's bands (bandShares); null when the section is silent. */
  readonly bands: BandShares | null;
}

export interface LoudnessCheck {
  readonly checkedAt: string;
  readonly groups: readonly CheckGroup[];
  readonly sections: readonly SectionLoudness[];
  /** Each section's level and brightness against the first verse (againstVerse). */
  readonly againstVerse: readonly { section: string; levelDb: number | null; brightDb: number | null }[];
  /** Of the unmastered mix's samples: equal hashes = the same audio. */
  readonly audioHash: string;
}

export interface SectionChange {
  readonly section: string;
  /** Mastered mix loudness now minus then (dB); null when either was silent. */
  readonly mixDb: number | null;
  readonly unmasteredDb: number | null;
  readonly groups: Readonly<Record<string, number | null>>;
}

export interface Comparison {
  readonly previousAt: string;
  /** The unmastered audio is bit for bit the same as at the last check. */
  readonly identical: boolean;
  readonly sections: readonly SectionChange[];
}

export interface CheckResult {
  readonly check: LoudnessCheck;
  /** Absent for the project's first check (since the brain started). */
  readonly comparison?: Comparison;
}

/** Where each section lies in the render (seconds), from the song's structure and tempo. */
export function sectionWindows(song: Song): { section: string; startSec: number; endSec: number }[] {
  const per = beatsPerBar(timeSignatureOf(song));
  return song.songStructure.map((s) => {
    const startSec = sectionStartSec(song, s.name);
    return { section: s.name, startSec, endSec: startSec + (s.bars.length * per * 60) / song.bpm };
  });
}

/** Loudness and true peak of a stretch of a WAV file (ffmpeg's EBU R128 meter). */
export function measureWindow(ffmpegBin: string, wav: string, startSec: number, endSec: number): Promise<Measured> {
  const args = ['-hide_banner', '-nostats', '-ss', startSec.toFixed(3), '-t', (endSec - startSec).toFixed(3), '-i', wav, '-af', 'ebur128=peak=true', '-f', 'null', '-'];
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin, args, { maxBuffer: 64 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) return reject(new Error(`ffmpeg could not measure ${wav} ${startSec}-${endSec} s: ${stderr.trim().split('\n').slice(-3).join(' ') || err.message}`));
      const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
      const i = /I:\s*(-?[\d.]+|-inf) LUFS/u.exec(summary);
      const p = /Peak:\s*(-?[\d.]+|-inf) dBFS/u.exec(summary);
      if (!i || !p) return reject(new Error(`ffmpeg printed no loudness summary for ${wav} ${startSec}-${endSec} s`));
      const lufs = i[1] === '-inf' || Number(i[1]) <= -70 ? null : Number(i[1]);
      const peakDb = p[1] === '-inf' || lufs === null ? null : Number(p[1]);
      resolve({ lufs, peakDb });
    });
  });
}

/** A WAV file's samples, its channels averaged. */
export function monoSamples(buf: Buffer, name: string): { samples: Float32Array; sampleRate: number } {
  const h = parseWavHeader(buf);
  const read = readerFor(h.audioFormat, h.bitsPerSample);
  if (read === undefined) throw new Error(`${name}: WAV format ${h.audioFormat} at ${h.bitsPerSample} bits cannot be read`);
  const bytes = h.bitsPerSample / 8;
  const frames = Math.floor(h.dataSize / (bytes * h.channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < h.channels; c++) sum += read(buf, h.dataStart + (i * h.channels + c) * bytes);
    samples[i] = sum / h.channels;
  }
  return { samples, sampleRate: h.sampleRate };
}

/** An in-place radix-2 FFT (re, im of a power-of-two length). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
}

const FRAME = 4096;

/** Each band's share of the sound from startSec to endSec (BANDS; dB against 20 Hz-20 kHz), from the power spectrum
 *  averaged over Hann windows of FRAME samples, half overlapping; null when the stretch is silent. */
export function bandShares(samples: Float32Array, sampleRate: number, startSec: number, endSec: number): BandShares | null {
  const from = Math.max(0, Math.floor(startSec * sampleRate));
  const to = Math.min(samples.length, Math.floor(endSec * sampleRate));
  const power = new Float64Array(FRAME / 2);
  const hann = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  let frames = 0;
  for (let at = from; at + FRAME <= to; at += FRAME / 2) {
    for (let i = 0; i < FRAME; i++) {
      re[i] = samples[at + i]! * hann[i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < FRAME / 2; k++) power[k] = power[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
    frames++;
  }
  if (frames === 0) return null;
  const sum = (lo: number, hi: number) => {
    let s = 0;
    for (let k = 0; k < FRAME / 2; k++) {
      const hz = (k * sampleRate) / FRAME;
      if (hz >= lo && hz < hi) s += power[k]!;
    }
    return s;
  };
  const total = sum(20, 20000);
  if (total / frames < 1e-6) return null;
  return Object.fromEntries(BANDS.map(([band, lo, hi]) => [band, Math.round(10 * Math.log10(Math.max(sum(lo, hi), total * 1e-9) / total) * 10) / 10])) as BandShares;
}

const diff = (now: number | null, then: number | null | undefined) => (now === null || then === null || then === undefined ? null : Math.round((now - then) * 10) / 10);

/** What changed since `before` (sections and groups both checks have). */
export function compareChecks(before: LoudnessCheck, now: LoudnessCheck): Comparison {
  return {
    previousAt: before.checkedAt,
    identical: before.audioHash === now.audioHash,
    sections: now.sections.flatMap((s) => {
      const then = before.sections.find((b) => b.section === s.section);
      if (!then) return [];
      const groups = Object.fromEntries(Object.entries(s.groups).filter(([g]) => g in then.groups).map(([g, v]) => [g, diff(v, then.groups[g])]));
      return [{ section: s.section, mixDb: diff(s.mix.lufs, then.mix.lufs), unmasteredDb: diff(s.unmasteredLufs, then.unmasteredLufs), groups }];
    }),
  };
}

const fmt = (v: number | null) => (v === null ? 'silent' : `${v.toFixed(1)}`);
const signed = (v: number | null) => (v === null ? 'n/a' : Math.abs(v) < SAME_DB ? '±0' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`);

/** The check in words for the assistant (only `sections` when given). */
export function checkText(r: CheckResult, sections?: readonly string[]): string {
  const rows = r.check.sections.filter((s) => !sections || sections.includes(s.section));
  const verse = r.check.againstVerse;
  const lines = [
    'Loudness per section (LUFS; mix = mastered, as exported; groups alone, before mastering), then its sound in bands (dB of the whole section, before mastering: sub 20-60 Hz, bass 60-250, low-mid 250-1k, mid 1-4k, high 4-12k, air 12-20k; higher high/air = brighter, higher sub/bass/low-mid = fuller low end), and the level and brightness against the first verse:',
    ...rows.map((s) => {
      const v = verse.find((x) => x.section === s.section)!;
      return (
        `${s.section}: mix ${fmt(s.mix.lufs)} LUFS, peak ${fmt(s.mix.peakDb)} dBTP, before mastering ${fmt(s.unmasteredLufs)}` +
        Object.entries(s.groups).map(([g, x]) => `, ${g} ${fmt(x)}`).join('') +
        (s.bands ? `; bands ${BANDS.map(([b]) => `${b} ${s.bands![b].toFixed(1)}`).join(', ')}` : '; silent') +
        `; against the verse: level ${signed(v.levelDb)}, brightness ${signed(v.brightDb)}`
      );
    }),
  ];
  const c = r.comparison;
  if (!c) lines.push('There is no earlier check of this song to compare with.');
  else if (c.identical) lines.push(`Compared with the last check (${c.previousAt}): the audio is exactly the same, so the changes since then make no audible difference.`);
  else {
    lines.push(`Changes since the last check (${c.previousAt}), in dB:`);
    for (const s of c.sections.filter((x) => !sections || sections.includes(x.section))) {
      lines.push(`${s.section}: mix ${signed(s.mixDb)}, before mastering ${signed(s.unmasteredDb)}${Object.entries(s.groups).map(([g, v]) => `, ${g} ${signed(v)}`).join('')}`);
    }
  }
  return lines.join('\n');
}

/** How much brighter a section is: its high and air bands together (dB of the whole section). */
export function brightnessOf(bands: BandShares): number {
  return 10 * Math.log10(10 ** (bands.high / 10) + 10 ** (bands.air / 10));
}

/** Each section's level (before mastering) and brightness against the song's first verse (the first section when the
 *  song has no verse); null where either is silent. */
export function againstVerse(sections: readonly SectionLoudness[]): { section: string; levelDb: number | null; brightDb: number | null }[] {
  const ref = sections.find((s) => /^verse/iu.test(s.section)) ?? sections[0];
  return sections.map((s) => ({
    section: s.section,
    levelDb: ref === undefined ? null : diff(s.unmasteredLufs, ref.unmasteredLufs),
    brightDb: ref?.bands && s.bands ? Math.round((brightnessOf(s.bands) - brightnessOf(ref.bands)) * 10) / 10 : null,
  }));
}

export interface LoudnessChecksDeps {
  readonly renders: Pick<RenderService, 'renderMix' | 'master'>;
  readonly ffmpegBin: string;
  /** A folder for the checks' renders (each check's own subfolder, removed when done). */
  readonly workDir: string;
  /** The render's mix config for these Pro-mode changes (undefined: the standard mix). */
  readonly mixConfigFor: (overrides: MixOverrides | undefined, song: Song) => string | undefined;
  readonly clock: () => string;
}

export class LoudnessChecks {
  private readonly last = new Map<string, LoudnessCheck>();

  constructor(private readonly deps: LoudnessChecksDeps) {}

  /** Renders and measures `song`; `project`: the key its last check is kept under. */
  async check(project: string, song: Song, overrides: MixOverrides | undefined, groups: readonly CheckGroup[]): Promise<CheckResult> {
    if (groups.length > MAX_CHECK_GROUPS) throw new Error(`a loudness check renders at most ${MAX_CHECK_GROUPS} groups alone (asked for ${groups.length})`);
    const unknown = groups.filter((g) => !(CHECK_GROUPS as readonly string[]).includes(g));
    if (unknown.length) throw new Error(`not group buses: ${unknown.join(', ')}`);
    const { renders, ffmpegBin } = this.deps;
    const dir = join(this.deps.workDir, randomUUID());
    try {
      const canonical = canonicalStringifySong(song, 2);
      const mixConfig = this.deps.mixConfigFor(overrides, song);
      const unmastered = await renders.renderMix(join(dir, 'mix'), canonical, mixConfig);
      const mastered = join(dir, 'mastered.wav');
      await renders.master(unmastered, mastered, canonical, join(dir, 'master.log'));
      const alone: [CheckGroup, string][] = [];
      for (const g of groups) alone.push([g, await renders.renderMix(join(dir, `group-${g}`), canonical, mixConfig, g)]);
      const sections: SectionLoudness[] = [];
      const buf = readFileSync(unmastered);
      const mono = monoSamples(buf, 'the unmastered mix');
      for (const w of sectionWindows(song)) {
        const [mix, before, ...groupLevels] = await Promise.all([
          measureWindow(ffmpegBin, mastered, w.startSec, w.endSec),
          measureWindow(ffmpegBin, unmastered, w.startSec, w.endSec),
          ...alone.map(([, wav]) => measureWindow(ffmpegBin, wav, w.startSec, w.endSec)),
        ]);
        sections.push({
          ...w,
          mix: mix!,
          unmasteredLufs: before!.lufs,
          groups: Object.fromEntries(alone.map(([g], i) => [g, groupLevels[i]!.lufs])),
          bands: bandShares(mono.samples, mono.sampleRate, w.startSec, w.endSec),
        });
      }
      // The samples only (the header stays out of the comparison).
      const { dataStart, dataSize } = parseWavHeader(buf);
      const audioHash = createHash('sha256').update(buf.subarray(dataStart, dataStart + dataSize)).digest('hex');
      const check: LoudnessCheck = { checkedAt: this.deps.clock(), groups: [...groups], sections, againstVerse: againstVerse(sections), audioHash };
      const before = this.last.get(project);
      this.last.set(project, check);
      return before ? { check, comparison: compareChecks(before, check) } : { check };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
