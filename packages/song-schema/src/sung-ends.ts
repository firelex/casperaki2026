// Where SoulX-Singer really stops singing each note of a section. The written note ends are not where the voice stops:
// the vocals service sings every phrase's last note up to a beat longer, into the rest after it, and the notes inside
// a word on up to the next one. The effects must be timed against what is sung, so this mirrors the rule of
// apps/models/services/vocals/pipeline/soulx.py exactly (phrase_groups, _sung_until and phrases(): its constants
// LINE_BARS, SPLIT_REST_BEATS, CODA_BEATS and BREATH_BEATS are copied below; change both together).
//
// Pure. Beats are counted from the section start.

/** soulx.py LINE_BARS: a phrase per this many bars of lyric line. */
export const LINE_BARS = 4;
/** soulx.py SPLIT_REST_BEATS: a rest of this many beats or more inside a lyric line starts a new phrase. */
export const SPLIT_REST_BEATS = 1;
/** soulx.py CODA_BEATS: a phrase's last note is sung up to this many beats longer, into the rest after it... */
export const CODA_BEATS = 1;
/** ...keeping soulx.py BREATH_BEATS before the next phrase (or the next section's first sung note). */
export const BREATH_BEATS = 0.5;

const BEATS_PER_BAR = 4;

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
export function sungEnds(notes: readonly WrittenNote[], sectionBeats: number, restAfter: number | null): number[] {
  if (!(sectionBeats > 0)) throw new Error(`sungEnds: the section length must be positive, got ${sectionBeats} beats`);
  if (restAfter !== null && !(restAfter >= 0)) throw new Error(`sungEnds: the rest after the section must be 0 beats or more, got ${restAfter}`);
  notes.forEach((n, i) => {
    if (i > 0 && n.start < notes[i - 1]!.start) throw new Error(`sungEnds: the notes must be sorted by start (beat ${n.start} after beat ${notes[i - 1]!.start})`);
  });
  if (notes.length === 0) return [];
  const ns = notes.map((n) => ({ start: n.start, end: n.start + n.duration, word: n.word ?? '' }));
  const lineOf = (start: number) => Math.floor(Math.floor(start / BEATS_PER_BAR) / LINE_BARS);
  // phrase_groups (it measures the rest from the written end)
  const groups: (typeof ns)[] = [];
  ns.forEach((x, i) => {
    const prev = ns[i - 1];
    if (prev === undefined || lineOf(x.start) !== lineOf(prev.start) || x.start - Math.min(prev.end, x.start) >= SPLIT_REST_BEATS) groups.push([]);
    groups.at(-1)!.push(x);
  });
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
