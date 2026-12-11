import { createHash } from 'node:crypto';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { vocalTakeCanonical } from './vocal-take-input.js';
import { lineCanonical, sectionCanonicalForLines, staleLinesWith } from './line-takes.js';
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
  const at = artifact.attachedTo;
  if (at.scope !== 'segment' || at.instrument === undefined) {
    throw new Error(`isTakeFresh: artifact "${artifact.id}" is not attached to a segment and instrument`);
  }
  const stored = artifact.conditioning?.hashes?.[0];
  if (stored === undefined) {
    throw new Error(`isTakeFresh: artifact "${artifact.id}" has no conditioning.hashes[0] fingerprint`);
  }
  if (artifact.lines !== undefined) {
    // A section whose lead cannot be read as sung (a note without a word or its phonemes) is out of date as a whole:
    // its lines cannot be told apart until it has words again.
    return leadHasWords(song, at.segment, at.instrument) && stored === sectionFingerprintForLines(song, at.segment, at.instrument);
  }
  return stored === vocalTakeFingerprint(song, at.segment, at.instrument);
}

/** Whether every vocal note of the track's lane in the section has its word and phonemes (laneSungNotes reads it). */
function leadHasWords(song: Song, segment: string, track: string): boolean {
  const bars = (song.arrangement[segment]?.overrides?.[track]?.bars ?? []) as unknown as readonly { notes?: Record<string, readonly unknown[] | undefined> }[];
  return bars.every((bar) =>
    Object.values(bar.notes ?? {}).every((evs) =>
      (evs ?? []).every((e) => {
        const ev = e as { type?: string; fullWord?: string; vocaloidPhonemes?: readonly string[] };
        return ev.type !== 'vocalNote' || (Boolean(ev.fullWord) && ev.vocaloidPhonemes !== undefined && ev.vocaloidPhonemes.length > 0);
      }),
    ),
  );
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
  const starts = [...stale.map((l) => l.startBeat), ...take.lines.filter((l) => !freshIdx.has(l.index)).map((l) => l.startBeat)];
  if (starts.length === 0) return [];
  const beat = 60 / song.bpm;
  const kept = [...fresh].sort((a, b) => a.startBeat - b.startBeat);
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
      const before = take.lines.filter((l) => l.startBeat < next.startBeat).reduce<TakeLine | undefined>((a, l) => (a === undefined || l.startBeat > a.startBeat ? l : a), undefined);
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
