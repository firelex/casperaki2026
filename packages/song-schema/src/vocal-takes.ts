import { createHash } from 'node:crypto';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { vocalTakeCanonical } from './vocal-take-input.js';
import { lineCanonical, sectionCanonicalForLines, staleLinesWith } from './line-takes.js';
import type { SungNote } from './sung-lines.js';
import { isOldStutter, vocalFxTakeOf } from './vocal-fx.js';
import { fixedMoment, linesOf, momentsOnWords, TAKE_DELAY_MS } from './vocal-fx-moments.js';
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
 *  fresh, and (a take with lines) its first note (fxFirstNoteStart) lies in no out-of-date line (a current stale line, or
 *  a recorded line that no longer matches). */
export function isVocalFxPlaying(song: Song, fx: AIArtifact): boolean {
  if (fx.muted === true) return false;
  if (fx.vocalFx === undefined) throw new Error(`isVocalFxPlaying: artifact "${fx.id}" has no vocalFx`);
  if (isOldStutter(fx.vocalFx)) return false;
  const take = vocalFxTakeOf(song, fx);
  if (take === undefined || take.muted === true) return false;
  if (!isTakeFresh(song, take)) return false;
  if (take.lines === undefined) return true;
  const at = fxFirstNoteStart(song, fx);
  const { stale, fresh } = staleLines(song, take);
  const freshIdx = new Set(fresh.map((l) => l.index));
  const holds = (l: { startBeat: number; endBeat: number }) => at >= l.startBeat - EPS && at < l.endBeat - EPS;
  return !stale.some(holds) && !take.lines.some((l) => !freshIdx.has(l.index) && holds(l));
}

const EPS = 1e-6;

/** The start (beats from the section start, as sung) of an effect's first note, the brain's rule for the line an effect
 *  is on (apps/brain/src/vocalFx/vocalFxTask.ts effectsAfterResing): the moment its words name among the section's sung
 *  lines (fixedMoment), or, when its words are sung there no more, the first sung note inside its patch. */
function fxFirstNoteStart(song: Song, fx: AIArtifact): number {
  const at = fx.attachedTo;
  const v = fx.vocalFx!;
  if (at.scope !== 'segment') throw new Error(`isVocalFxPlaying: artifact "${fx.id}" is not attached to a segment`);
  const lines = linesOf(song).filter((l) => l.segment === at.segment);
  if (momentsOnWords(at.segment, v.effect, v.words, lines, '').length > 0) {
    const m = fixedMoment({ id: fx.id, segment: at.segment, ...v }, lines, song.bpm);
    return lines.find((l) => l.index === m.line)!.notes[m.firstNote]!.start;
  }
  const toBeat = (sec: number) => ((sec - TAKE_DELAY_MS / 1000) * song.bpm) / 60;
  const from = toBeat(v.startSec);
  const to = toBeat(v.endSec);
  const first = lines.flatMap((l) => l.notes).sort((a, b) => a.start - b.start).find((n) => n.start >= from - EPS && n.start < to - EPS);
  if (first === undefined) {
    throw new Error(`isVocalFxPlaying: the ${v.effect} "${fx.id}" in ${at.segment} names words ("${v.words}") no longer sung there and has no sung note inside its patch (${v.startSec}-${v.endSec} s)`);
  }
  return first.start;
}

