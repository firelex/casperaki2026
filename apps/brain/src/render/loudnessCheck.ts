// The loudness check (docs/superpowers/specs/2026-12-06-loudness-check-design.md): the song rendered as export makes
// it (the editor's Pro mix, mastered towards the song's reference), measured per section: the mastered mix's loudness
// and true peak, the unmastered mix's loudness, and chosen group buses rendered alone. Each project's last check is
// kept (in memory) so the next one says what changed, and whether the audio changed at all.

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalStringifySong, sectionStartSec, type MixOverrides, type Song } from '@casperaki/song-schema';

import { parseWavHeader } from '../routes/renders.js';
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
}

export interface LoudnessCheck {
  readonly checkedAt: string;
  readonly groups: readonly CheckGroup[];
  readonly sections: readonly SectionLoudness[];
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
  return song.songStructure.map((s) => {
    const startSec = sectionStartSec(song, s.name);
    return { section: s.name, startSec, endSec: startSec + (s.bars.length * 4 * 60) / song.bpm };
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
  const lines = [
    'Loudness per section (LUFS; mix = mastered, as exported; groups alone, before mastering):',
    ...rows.map(
      (s) =>
        `${s.section}: mix ${fmt(s.mix.lufs)} LUFS, peak ${fmt(s.mix.peakDb)} dBTP, before mastering ${fmt(s.unmasteredLufs)}` +
        Object.entries(s.groups).map(([g, v]) => `, ${g} ${fmt(v)}`).join(''),
    ),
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
      for (const w of sectionWindows(song)) {
        const [mix, before, ...groupLevels] = await Promise.all([
          measureWindow(ffmpegBin, mastered, w.startSec, w.endSec),
          measureWindow(ffmpegBin, unmastered, w.startSec, w.endSec),
          ...alone.map(([, wav]) => measureWindow(ffmpegBin, wav, w.startSec, w.endSec)),
        ]);
        sections.push({ ...w, mix: mix!, unmasteredLufs: before!.lufs, groups: Object.fromEntries(alone.map(([g], i) => [g, groupLevels[i]!.lufs])) });
      }
      // The samples only (the header stays out of the comparison).
      const buf = readFileSync(unmastered);
      const { dataStart, dataSize } = parseWavHeader(buf);
      const audioHash = createHash('sha256').update(buf.subarray(dataStart, dataStart + dataSize)).digest('hex');
      const check: LoudnessCheck = { checkedAt: this.deps.clock(), groups: [...groups], sections, audioHash };
      const before = this.last.get(project);
      this.last.set(project, check);
      return before ? { check, comparison: compareChecks(before, check) } : { check };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
