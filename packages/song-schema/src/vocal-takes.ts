import { createHash } from 'node:crypto';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { vocalTakeCanonical } from './vocal-take-input.js';
import { isTakeFreshWith, lineCanonical, sectionCanonicalForLines, staleLinesWith, partStatesWith, withLinePartsWith } from './line-takes.js';
import type { SungNote } from './sung-lines.js';
import { isOldStutter, vocalFxTakeOf, type VocalFxEffect } from './vocal-fx.js';
import { ONSET_LEAD_SEC, ONSET_SLACK_SEC, STUTTER_GAP_BEATS, SWELL_BEATS, TAKE_DELAY_MS } from './vocal-fx-moments.js';
import type { TakeLine } from './line-takes.js';

export { SUNG_TAKE_KINDS } from './vocal-take-input.js';

// What a sung take was sung over: tempo, the section's bars with chords, and
// the track's lane in that section. A change to any of these makes the take stale.
export function vocalTakeFingerprint(song: Song, segment: string, track: string): string {
  return createHash('sha256').update(vocalTakeCanonical(song, segment, track), 'utf8').digest('hex');
}

export function isTakeFresh(song: Song, artifact: AIArtifact): boolean {
  return isTakeFreshWith(song, artifact, sha256);
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** A take with lines: its section fingerprint (conditioning.hashes[0]), the one isTakeFresh compares. */
export function sectionFingerprintForLines(song: Song, segment: string, track: string): string {
  return sha256(sectionCanonicalForLines(song, segment, track));
}

/** A recorded line's fingerprint (TakeLine.fingerprint), the one staleLines compares: its sung notes (lineCanonical;
 *  what it was fitted against is TakeLine.fitTo). */
export function lineFingerprint(notes: readonly SungNote[]): string {
  return sha256(lineCanonical(notes));
}

/** The lines of a take with recorded lines that are out of date, and the recorded lines still matching. */
export function staleLines(song: Song, take: AIArtifact) {
  return staleLinesWith(song, take, sha256);
}

/** The parts of a take's current lines and the recordings they can be kept from (partStatesWith). */
export function partStates(song: Song, take: AIArtifact) {
  return partStatesWith(song, take, sha256);
}

/** The song with parts given to the matching recorded lines of its sung takes that have none (withLinePartsWith). */
export function withLineParts(song: Song): Song {
  return withLinePartsWith(song, sha256);
}

/** The rest the singer takes before a line's first note (vocals service pipeline/soulx.py LEAD_REST_SEC): a line's
 *  recording starts this long before its first note. */
export const LEAD_REST_SEC = 0.25;

/**
 * Where a take with recorded lines is silent because lines are out of date (docs/superpowers/specs/2026-12-11-line-takes-design.md,
 * Playback): seconds from the section start, sorted, not overlapping; `endSec` Infinity runs to the take's end. Between
 * two fresh lines (or the section start, or the take end) holding any out-of-date line (a current stale line, or a
 * recorded line that no longer matches), the take is silent from the first such line's first note minus LEAD_REST_SEC,
 * but never before the previous fresh line's room ends (its fitTo, so it plays to its end), to the next fresh line's
 * recording's start: its first note minus LEAD_REST_SEC, or the end of the line recorded before it when that is later
 * (capped at its first note), as the singer placed it.
 * Empty when no line is out of date. Only for a take with lines that is otherwise fresh (isTakeFresh).
 */
export function staleLineSilences(song: Song, take: AIArtifact): { startSec: number; endSec: number }[] {
  if (take.lines === undefined) throw new Error(`staleLineSilences: artifact "${take.id}" has no recorded lines`);
  if (!isTakeFresh(song, take)) throw new Error(`staleLineSilences: artifact "${take.id}" is out of date as a whole: it plays nothing`);
  const { stale, fresh } = staleLines(song, take);
  const freshIdx = new Set(fresh.map((l) => l.index));
  const same = (a: { startBeat: number; endBeat: number }, b: { startBeat: number; endBeat: number }) => Math.abs(a.startBeat - b.startBeat) < 1e-6 && Math.abs(a.endBeat - b.endBeat) < 1e-6;
  // What keeps playing: the fresh lines, and the parts of out-of-date lines still as recorded (partStates; owner
  // 2026-12-13: an edit to one lyric line of a sung line leaves the other playing). A kept part plays as recorded, to
  // the room it was sung with.
  const keptParts = stale.length === 0 ? [] : partStates(song, take).flatMap((p) => {
    if (p.from === undefined || freshIdx.has(p.from.index)) return [];
    const q = p.from.parts?.find((x) => same(x, p));
    if (q === undefined) throw new Error(`staleLineSilences: artifact "${take.id}" keeps the part at beat ${p.startBeat} from line ${p.from.index}, which has no such part`);
    return [{ index: p.from.index, startBeat: q.startBeat, endBeat: q.endBeat, fitTo: q.fitTo }];
  });
  const kept = [...fresh.map((l) => ({ index: l.index, startBeat: l.startBeat, endBeat: l.endBeat, fitTo: l.fitTo })), ...keptParts].sort((a, b) => a.startBeat - b.startBeat);
  // Where the out-of-date singing starts: each stale line's parts not kept, and each recorded line no longer matching
  // (its parts not kept, when it has parts).
  const notKept = (r: { startBeat: number; endBeat: number }) => !keptParts.some((k) => same(k, r));
  const starts = [
    ...stale.flatMap((l) => {
      const inLine = keptParts.filter((k) => k.startBeat >= l.startBeat - 1e-6 && k.endBeat <= l.endBeat + 1e-6);
      if (inLine.length === 0) return [l.startBeat];
      return partStates(song, take).filter((p) => p.from === undefined && p.startBeat >= l.startBeat - 1e-6 && p.endBeat <= l.endBeat + 1e-6).map((p) => p.startBeat);
    }),
    ...take.lines.filter((l) => !freshIdx.has(l.index)).flatMap((l) => (l.parts === undefined ? [l.startBeat] : l.parts.filter(notKept).map((q) => q.startBeat))),
  ];
  if (starts.length === 0) return [];
  const beat = 60 / song.bpm;
  for (const s of starts) {
    const inside = kept.find((f) => s >= f.startBeat && s < f.endBeat);
    if (inside !== undefined) throw new Error(`staleLineSilences: artifact "${take.id}" has an out-of-date line starting at beat ${s}, inside fresh line ${inside.index}`);
  }
  const out: { startSec: number; endSec: number }[] = [];
  for (let k = 0; k <= kept.length; k++) {
    const prev = kept[k - 1];
    const next = kept[k];
    const inGap = starts.filter((s) => (prev === undefined || s >= prev.endBeat) && (next === undefined || s < next.startBeat));
    if (inGap.length === 0) continue;
    let startSec = Math.max(0, Math.min(...inGap) * beat - LEAD_REST_SEC);
    if (prev !== undefined) {
      if (prev.fitTo === null) {
        throw new Error(`staleLineSilences: artifact "${take.id}" line ${prev.index} was sung with nothing after it, yet out-of-date lines follow it`);
      }
      startSec = Math.max(startSec, prev.fitTo * beat);
    }
    let endSec = Infinity;
    if (next !== undefined) {
      // The next line's recording starts LEAD_REST_SEC before its first note, or where the line recorded before it ends
      // when that is closer (vocals service pipeline/soulx.py: lead = min(LEAD_REST_SEC, first - prev_end)).
      // (a kept part: where the part recorded before it in its line ends)
      const units = take.lines.flatMap((l) => l.parts ?? [l]);
      const before = units.filter((l) => l.startBeat < next.startBeat - 1e-6).reduce<{ startBeat: number; endBeat: number } | undefined>((a, l) => (a === undefined || l.startBeat > a.startBeat ? l : a), undefined);
      endSec = Math.min(next.startBeat * beat, Math.max(next.startBeat * beat - LEAD_REST_SEC, before === undefined ? -Infinity : before.endBeat * beat));
      if (endSec <= startSec) {
        throw new Error(`staleLineSilences: artifact "${take.id}" has an out-of-date line that starts no earlier than fresh line ${next.index}`);
      }
    }
    out.push({ startSec, endSec });
  }
  return out;
}

/** Whether a vocal-fx patch plays: ticked on, not an old stutter (isOldStutter), and its take is there, unmuted and
 *  fresh, and (a take with lines) the recorded line it was placed on (fxLineOf) still matches the song. */
export function isVocalFxPlaying(song: Song, fx: AIArtifact): boolean {
  if (fx.muted === true) return false;
  if (fx.vocalFx === undefined) throw new Error(`isVocalFxPlaying: artifact "${fx.id}" has no vocalFx`);
  if (isOldStutter(fx.vocalFx)) return false;
  const take = vocalFxTakeOf(song, fx);
  if (take === undefined || take.muted === true) return false;
  if (!isTakeFresh(song, take)) return false;
  if (take.lines === undefined) return true;
  const line = fxLineOf(take.lines, fx, song.bpm);
  return staleLines(song, take).fresh.some((l) => l.index === line.index);
}

/** How far before its first note an effect's patch starts, in beats: a lead-in stutter STUTTER_GAP_BEATS, a reverse
 *  swell SWELL_BEATS (vocal-fx-moments fixedMoment's anchors); an echo starts at its line's sung end, after it. */
const LEAD_IN_BEATS: Partial<Record<VocalFxEffect, number>> = { stutter: STUTTER_GAP_BEATS, reverseSwell: SWELL_BEATS };

/**
 * The recorded line of a take an effect was placed on, from the effect's own patch (not from what the section was sung
 * as, which a word edit drops): its patch start back in score time at the onset (vocal-fx-moments fixedMoment), moved
 * on to its first note for a lead-in, is in the line that starts last at or before it (within the onset slack). An
 * echo, which starts at its line's sung end, is on the line before it the same way. Throws when the patch lies before
 * every recorded line.
 */
function fxLineOf(lines: readonly TakeLine[], fx: AIArtifact, bpm: number): TakeLine {
  const v = fx.vocalFx!;
  const beatsOf = (sec: number) => (sec * bpm) / 60;
  const point = beatsOf(v.startSec - TAKE_DELAY_MS / 1000 + ONSET_LEAD_SEC) + (LEAD_IN_BEATS[v.effect] ?? 0);
  const reach = v.effect === 'echo' ? 0 : beatsOf(ONSET_SLACK_SEC);
  const line = lines.filter((l) => l.startBeat <= point + reach).reduce<TakeLine | undefined>((a, l) => (a === undefined || l.startBeat > a.startBeat ? l : a), undefined);
  if (line === undefined) {
    throw new Error(`isVocalFxPlaying: the ${v.effect} "${fx.id}" starts at ${v.startSec} s, before every recorded line of its take`);
  }
  return line;
}
