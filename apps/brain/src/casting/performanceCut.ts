// The casting's recut performance (docs/superpowers/specs/2026-12-05-talent-submit-design.md, "The recut"): the song's
// intro, then the pre-chorus right before the first chorus (else the first chorus), to the end of that first chorus;
// the verses in between are skipped. This module owns the cut: which parts of the song are kept, where a moment of the
// song falls in the performance (or that it was cut away), and the cut audio. Every user of the performance's song
// time goes through it.

import { execFileSync } from 'node:child_process';

/** A kept part of the song, in song time (seconds). */
export interface SongSpan {
  readonly fromSeconds: number;
  readonly toSeconds: number;
}

export interface PerformanceCut {
  /** The kept parts of the song, in order, none touching another (touching parts are one). */
  readonly spans: readonly SongSpan[];
  /** The performance's length: the kept parts end to end. */
  readonly seconds: number;
}

interface TimedSection {
  readonly name: string;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/** A section's kind from its name ("Pre-chorus 1", "preChorus1", "Chorus 2"): lower case, without spaces, hyphens and
 *  the trailing number. */
const kindOf = (name: string): string => name.toLowerCase().replace(/[\s-]+/gu, '').replace(/\d+$/u, '');
export const isChorusSection = (name: string): boolean => kindOf(name) === 'chorus';
export const isPreChorusSection = (name: string): boolean => kindOf(name) === 'prechorus';

/** The cut from the kept spans (in order, each longer than nothing; touching spans are merged). */
export function cutOf(spans: readonly SongSpan[]): PerformanceCut {
  if (spans.length === 0) throw new Error('performance cut: no part of the song is kept');
  const merged: SongSpan[] = [];
  for (const s of spans) {
    if (!(s.toSeconds > s.fromSeconds)) throw new Error(`performance cut: the kept part ${s.fromSeconds}-${s.toSeconds} s is empty`);
    const last = merged.at(-1);
    if (last && s.fromSeconds < last.toSeconds) throw new Error(`performance cut: the kept part from ${s.fromSeconds} s starts before the one before it ends (${last.toSeconds} s)`);
    if (last && s.fromSeconds === last.toSeconds) merged[merged.length - 1] = { fromSeconds: last.fromSeconds, toSeconds: s.toSeconds };
    else merged.push({ fromSeconds: s.fromSeconds, toSeconds: s.toSeconds });
  }
  return { spans: merged, seconds: merged.reduce((sum, s) => sum + s.toSeconds - s.fromSeconds, 0) };
}

/**
 * The performance's cut from the song's sections (songTiming(song).sections): the first section when it is not a
 * pre-chorus or chorus (the intro), then from the pre-chorus right before the first chorus (else the first chorus) to
 * the end of the first chorus. A song starting with its pre-chorus or chorus is not cut. Throws for a song without a
 * chorus.
 */
export function performanceCut(sections: readonly TimedSection[]): PerformanceCut {
  const c = sections.findIndex((s) => isChorusSection(s.name));
  if (c < 0) throw new Error(`performance cut: the song has no chorus (its sections: ${sections.map((s) => s.name).join(', ')}), which the performance ends with`);
  const first = sections[0]!;
  const chorus = sections[c]!;
  const from = c > 0 && isPreChorusSection(sections[c - 1]!.name) ? sections[c - 1]! : chorus;
  if (c === 0 || isPreChorusSection(first.name) || from === first || from.startSeconds <= first.endSeconds) {
    return cutOf([{ fromSeconds: first.startSeconds, toSeconds: chorus.endSeconds }]);
  }
  return cutOf([
    { fromSeconds: first.startSeconds, toSeconds: first.endSeconds },
    { fromSeconds: from.startSeconds, toSeconds: chorus.endSeconds },
  ]);
}

/** Where in the performance song time `t` is heard, or null when it was cut away (or comes after the performance). The
 *  end of a kept part belongs to it. */
export function toPerformance(cut: PerformanceCut, t: number): number | null {
  let offset = 0;
  for (const s of cut.spans) {
    if (t >= s.fromSeconds && t <= s.toSeconds) return offset + t - s.fromSeconds;
    offset += s.toSeconds - s.fromSeconds;
  }
  return null;
}

/** The song time heard at performance time `p`: past the performance's end the song plays on from its last kept part
 *  (the fade). */
export function toSong(cut: PerformanceCut, p: number): number {
  if (p < 0) throw new Error(`performance cut: no song time for the performance time ${p} s, before its start`);
  let offset = 0;
  for (const s of cut.spans) {
    const len = s.toSeconds - s.fromSeconds;
    if (p < offset + len) return s.fromSeconds + p - offset;
    offset += len;
  }
  return cut.spans.at(-1)!.toSeconds + p - offset;
}

const round = (s: number) => Math.round(s * 1000) / 1000;

/** The parts of song-time spans that the performance keeps, each in performance time with what it carries. */
function keptParts<T extends { startSeconds: number; endSeconds: number }>(cut: PerformanceCut, items: readonly T[]): T[] {
  const out: T[] = [];
  let offset = 0;
  for (const s of cut.spans) {
    for (const it of items) {
      const a = Math.max(it.startSeconds, s.fromSeconds);
      const b = Math.min(it.endSeconds, s.toSeconds);
      if (b > a) out.push({ ...it, startSeconds: round(offset + a - s.fromSeconds), endSeconds: round(offset + b - s.fromSeconds) });
    }
    offset += s.toSeconds - s.fromSeconds;
  }
  return out;
}

/** The song's sections as the performance plays them (performance time): the kept parts of each, the cut ones gone. */
export function cutSections<T extends TimedSection>(cut: PerformanceCut, sections: readonly T[]): T[] {
  return keptParts(cut, sections);
}

/** The rap parts the performance keeps (performance time), each with its lines; the parts cut away are dropped. */
export function cutRap<T extends { startSeconds: number; endSeconds: number }>(cut: PerformanceCut, parts: readonly T[]): T[] {
  return keptParts(cut, parts);
}

/** The lyric lines the performance sings (performance time): a line starting in a kept part is kept, ending at most
 *  where its part does, its word starts with it; the lines starting in a cut part, or after the performance, are
 *  dropped. */
export function cutLyrics<T extends { text: string; startSeconds: number; endSeconds: number; words: number[] }>(cut: PerformanceCut, lines: readonly T[]): T[] {
  const out: T[] = [];
  let offset = 0;
  for (const s of cut.spans) {
    for (const l of lines) {
      if (l.startSeconds < s.fromSeconds || l.startSeconds >= s.toSeconds) continue;
      const end = Math.min(l.endSeconds, s.toSeconds);
      const words = l.words.map((w) => {
        if (w < l.startSeconds || w >= end) throw new Error(`performance cut: a word of the line "${l.text}" starts at ${w} s, outside the line's kept part (${l.startSeconds}-${end} s)`);
        return round(offset + w - s.fromSeconds);
      });
      out.push({ ...l, startSeconds: round(offset + l.startSeconds - s.fromSeconds), endSeconds: round(offset + end - s.fromSeconds), words });
    }
    offset += s.toSeconds - s.fromSeconds;
  }
  return out;
}

/** Levels measured in song time (bins of binSeconds from the song's start) as the performance hears them, for
 *  `seconds` of performance (the fade past its end included). Throws when the song's levels end too soon. */
export function cutLevels(cut: PerformanceCut, songLevels: readonly number[], binSeconds: number, seconds: number): number[] {
  const bins = Math.ceil(seconds / binSeconds);
  return Array.from({ length: bins }, (_, i) => {
    const at = Math.round(toSong(cut, i * binSeconds) / binSeconds);
    if (at >= songLevels.length) throw new Error(`performance cut: the song's levels end at ${(songLevels.length * binSeconds).toFixed(2)} s, but the performance hears the song at ${(at * binSeconds).toFixed(2)} s`);
    return songLevels[at]!;
  });
}

/** The crossfade at each join of the cut audio (equal power), centred on the join. */
export const JOIN_CROSSFADE_SECONDS = 0.03;

/**
 * Writes the performance's audio (48 kHz stereo WAV): the song's kept parts end to end, each join an equal-power
 * crossfade of JOIN_CROSSFADE_SECONDS centred on it (the joins fall on section starts, on bar lines, so the beat stays
 * in step), then `tailSeconds` more of the song after the last kept part (the fade plays over it). The file is
 * cut.seconds + tailSeconds long.
 */
export function cutSongAudio(args: { ffmpegBin: string; songPath: string; songSeconds: number; cut: PerformanceCut; tailSeconds: number; outPath: string }): void {
  const { cut } = args;
  const half = JOIN_CROSSFADE_SECONDS / 2;
  const lastEnd = cut.spans.at(-1)!.toSeconds;
  if (lastEnd + args.tailSeconds > args.songSeconds) {
    throw new Error(`casting: the song's first chorus ends at ${lastEnd.toFixed(1)} s (plus a ${args.tailSeconds} s fade), but its export is only ${args.songSeconds.toFixed(1)} s long`);
  }
  const n = cut.spans.length;
  const parts = cut.spans.map((s, i) => ({ from: i === 0 ? s.fromSeconds : s.fromSeconds - half, to: i === n - 1 ? s.toSeconds + args.tailSeconds : s.toSeconds + half }));
  if (parts[0]!.from < 0) throw new Error('performance cut: a kept part starts before the song');
  const stereo = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  const graph: string[] = [n === 1 ? `[0:a]${stereo}[s0]` : `[0:a]${stereo},asplit=${n}${parts.map((_, i) => `[s${i}]`).join('')}`];
  parts.forEach((p, i) => graph.push(`[s${i}]atrim=start=${p.from.toFixed(6)}:end=${p.to.toFixed(6)},asetpts=PTS-STARTPTS[p${i}]`));
  let last = 'p0';
  for (let i = 1; i < n; i++) {
    graph.push(`[${last}][p${i}]acrossfade=d=${JOIN_CROSSFADE_SECONDS}:c1=qsin:c2=qsin[x${i}]`);
    last = `x${i}`;
  }
  try {
    execFileSync(args.ffmpegBin, ['-loglevel', 'error', '-y', '-i', args.songPath, '-filter_complex', graph.join(';'), '-map', `[${last}]`, '-ar', '48000', '-c:a', 'pcm_s16le', args.outPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const e = err as { stderr?: Buffer; message: string };
    throw new Error(`casting: cutting the song for the performance failed: ${e.stderr?.toString().trim().split('\n').slice(-3).join(' ') || e.message}`);
  }
}
