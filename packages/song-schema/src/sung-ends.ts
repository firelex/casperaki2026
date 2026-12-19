// Where SoulX-Singer really stops singing each note of a section. The written note ends are not where the voice stops:
// the vocals service sings every phrase's last note up to a beat longer, into the rest after it, and the notes inside
// a word on up to the next one. The effects must be timed against what is sung, so this mirrors the rule of
// apps/models/services/vocals/pipeline/soulx.py exactly (phrase_groups, _sung_until and phrases(): its constants
// LINE_BARS, SPLIT_REST_BEATS, CODA_BEATS and BREATH_BEATS are copied below; change both together).
//
// Pure. Beats are counted from the section start. A block is LINE_BARS bars of the song's metre (time-signature.ts).

import { beatsPerBar, type TimeSignature } from './time-signature.js';

/** soulx.py LINE_BARS: a phrase per this many bars of lyric line. */
export const LINE_BARS = 4;
/** soulx.py SPLIT_REST_BEATS: a rest of this many beats or more inside a lyric line starts a new phrase. */
export const SPLIT_REST_BEATS = 1;
/** soulx.py CODA_BEATS: a phrase's last note is sung up to this many beats longer, into the rest after it... */
export const CODA_BEATS = 1;
/** ...keeping soulx.py BREATH_BEATS before the next phrase (or the next section's first sung note). */
export const BREATH_BEATS = 0.5;

/** soulx.py PICKUP_*: a pickup into the next LINE_BARS block (owner 2026-12-13: "I'd" before "Bring my teddy" was
 *  sung as a line of its own) is sung with the line it leads into, as the lyric lines take it (lyric-lines.ts): the
 *  notes starting in the block's last PICKUP_BEATS, each at most PICKUP_NOTE long and running into the next note with
 *  less than PICKUP_GAP of rest, when the next block's first note starts within PICKUP_LEAD of the block line. */
export const PICKUP_BEATS = 2;
export const PICKUP_NOTE = 1;
export const PICKUP_GAP = 0.5;
export const PICKUP_LEAD = 1;

const EPS = 1e-9;

/**
 * The notes (each a start and an end in beats, sorted by start) as the phrases SoulX sings, as index groups: a phrase per
 * LINE_BARS-bar block, a pickup into the next block going with it (PICKUP_*; never the whole of its block), split again
 * at a rest of SPLIT_REST_BEATS or more. soulx.py _timing_groups, the one rule of the sung lines (sungLines) and the
 * sung ends; the table test/fixtures/sung-lines.json pins both.
 */
export function timingGroups(notes: readonly { readonly start: number; readonly end: number }[], ts: TimeSignature): number[][] {
  const per = beatsPerBar(ts);
  const span = LINE_BARS * per;
  // A pickup before the section (a negative start) is in the first block.
  const blockOf = notes.map((n) => Math.max(0, Math.floor(Math.floor(n.start / per + EPS) / LINE_BARS)));
  for (let i = notes.length - 2; i >= 0; i--) {
    const next = notes[i + 1]!;
    if (blockOf[i + 1]! <= blockOf[i]! || next.start - blockOf[i + 1]! * span > PICKUP_LEAD + EPS) continue;
    const blockEnd = (blockOf[i]! + 1) * span;
    let first = i + 1;
    for (let k = i; k >= 0 && blockOf[k] === blockOf[i] && notes[k]!.start >= blockEnd - PICKUP_BEATS - EPS; k--) {
      const after = notes[k + 1]!;
      if (notes[k]!.end - notes[k]!.start > PICKUP_NOTE + EPS || after.start - notes[k]!.end >= PICKUP_GAP - EPS) break;
      first = k;
    }
    if (first > i || first === 0 || blockOf[first - 1] !== blockOf[i]) continue;
    for (let k = first; k <= i; k++) blockOf[k] = blockOf[i + 1]!;
  }
  const groups: number[][] = [];
  notes.forEach((n, i) => {
    const prev = notes[i - 1];
    if (prev === undefined || blockOf[i] !== blockOf[i - 1] || n.start - Math.min(prev.end, n.start) >= SPLIT_REST_BEATS) groups.push([]);
    groups.at(-1)!.push(i);
  });
  return groups;
}

/** A note as the sung end needs it: written start and length (beats from the section start) and its syllable ("Wal-"
 *  goes on into the next note, "-" holds the syllable before it). */
export type WrittenNote = { readonly start: number; readonly duration: number; readonly word?: string };

/** soulx.py _sung_until: where a section's last phrase may be sung until; its coda runs on past the section end,
 *  keeping BREATH_BEATS before the next section's first sung note `restAfter` beats after the section end (null:
 *  nothing is sung after). */
function sungUntil(writtenEnd: number, sectionBeats: number, restAfter: number | null): number {
  const end = Math.min(writtenEnd, sectionBeats);
  const next = sectionBeats + (restAfter !== null ? restAfter : CODA_BEATS + BREATH_BEATS);
  return end + Math.max(0, Math.min(CODA_BEATS, next - BREATH_BEATS - end));
}

/**
 * The beat where SoulX stops singing each of a section's notes (same order as `notes`, which must be sorted by start).
 * As soulx.py sings them: the notes split into phrases (a phrase per LINE_BARS-bar lyric line, split again at a rest
 * of SPLIT_REST_BEATS or more); inside a word a note is sung up to the next one; a phrase's last note runs up to
 * CODA_BEATS into the rest after it, keeping BREATH_BEATS before the next phrase; the section's last phrase runs on
 * past the section end the same way (`restAfter`: beats from the section end to the next sung note of the song, null
 * when none follows); every note stops at the next note or phrase. A last word ending in "s" sings its "s" as a note of
 * its own inside that same end, so the end found here is where the voice stops either way.
 */
export function sungEnds(notes: readonly WrittenNote[], sectionBeats: number, restAfter: number | null, ts: TimeSignature): number[] {
  if (!(sectionBeats > 0)) throw new Error(`sungEnds: the section length must be positive, got ${sectionBeats} beats`);
  if (restAfter !== null && !(restAfter >= 0)) throw new Error(`sungEnds: the rest after the section must be 0 beats or more, got ${restAfter}`);
  notes.forEach((n, i) => {
    if (i > 0 && n.start < notes[i - 1]!.start) throw new Error(`sungEnds: the notes must be sorted by start (beat ${n.start} after beat ${notes[i - 1]!.start})`);
  });
  if (notes.length === 0) return [];
  const ns = notes.map((n) => ({ start: n.start, end: n.start + n.duration, word: n.word ?? '' }));
  // phrase_groups (it measures the rest from the written end)
  const groups = timingGroups(ns, ts).map((g) => g.map((i) => ns[i]!));
  // inside a word, a note is sung up to the next one
  for (const g of groups) {
    for (let k = 0; k + 1 < g.length; k++) {
      const a = g[k]!;
      const b = g[k + 1]!;
      if (a.word.endsWith('-') || b.word === '-') a.end = Math.max(a.end, b.start);
    }
  }
  // the coda of each phrase's last note
  let limit = sectionBeats;
  groups.forEach((g, gi) => {
    const last = g.at(-1)!;
    const next = groups[gi + 1];
    if (next !== undefined) {
      const room = next[0]!.start - last.end - BREATH_BEATS;
      if (room > 0) last.end += Math.min(CODA_BEATS, room);
    } else {
      last.end = sungUntil(last.end, sectionBeats, restAfter);
      limit = Math.max(limit, last.end);
    }
  });
  // every note stops at the next note of its phrase, the next phrase, and the limit
  const out: number[] = [];
  groups.forEach((g, gi) => {
    const nextGroup = groups[gi + 1]?.[0]?.start ?? Number.POSITIVE_INFINITY;
    g.forEach((x, k) => {
      const nxt = g[k + 1]?.start ?? Number.POSITIVE_INFINITY;
      out.push(Math.min(x.end, nxt, limit, nextGroup));
    });
  });
  return out;
}
