// The brass writer's view of the singer (docs/superpowers/specs/2026-12-09-brass-writer-design.md): its breaths, and
// where each falls in the section's 4-bar phrases. Owner 2026-12-09: "Think of it as bar 4 and bar 8 – those could
// have a slide or a longer stab. And in the rest (say 2 and 6) it's shorter."

import { parseBarBeat } from '@casperaki/music-theory';
import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema';

import type { VocalBar } from '../../vocals/types.js';
import { sungSpans } from '../brass-answers.js';

export const PHRASE_BARS = 4;
/** The shortest breath the brass answers, and the least room an answer needs (beats). */
const MIN_GAP = 1;
const MIN_ROOM = 0.5;
const EPS = 1e-9;

export type PhrasePlace = 'end' | 'middle';

export interface Breath {
  /** Beats from the section's start: the first whole beat after the line ends. */
  readonly at: number;
  /** Beats from `at` to the next line (or the section's end). */
  readonly room: number;
  /** Beats from the line's end to the next line (or the section's end). */
  readonly gap: number;
  readonly place: PhrasePlace;
  /** Beats from the section's start where the line ends (a long figure may come in here, on the half beat). */
  readonly lineEnd: number;
  /** The 4-bar phrase the breath is in (0 = the section's first). */
  readonly phrase: number;
  /** Among its phrase's middle breaths, which one this is (0 = the first); 0 for a phrase-end breath. */
  readonly order: number;
  /** Among its 8-bar period's middle breaths, which one this is (0 = the first); 0 for a phrase-end breath. */
  readonly periodOrder: number;
  /** Beats from the section's start where the line's last note starts (a held note: lineEnd - lastNoteStart). */
  readonly lastNoteStart: number;
  /** Where the line's notes start, in order (beats from the section's start): a double or triple echoes their rhythm. */
  readonly lineOnsets: readonly number[];
  /** The line's notes, in order (beats from the section's start). */
  readonly lineNotes: readonly LineNote[];
}

export interface LineNote {
  readonly at: number;
  readonly duration: number;
}

/** Bars in a period: two 4-bar phrases, the span the answers' shape and rhythms repeat over. */
export const PERIOD_BARS = 8;

/** A bar's place in its phrase: the last bar of each 4 bars, and a section's last bar, end a phrase. */
export function phrasePlace(bar: number, bars: number): PhrasePlace {
  return (bar + 1) % PHRASE_BARS === 0 || bar === bars - 1 ? 'end' : 'middle';
}

/** The lead's notes (one per onset: the longest event there), in beats from the section's start. */
function notesOf(lead: readonly VocalBar[], ts: TimeSignature): LineNote[] {
  const perBar = beatsPerBar(ts);
  return lead.flatMap((bar, b) =>
    Object.entries(bar.notes)
      .filter(([, evs]) => (evs ?? []).length > 0)
      .map(([key, evs]) => ({ at: b * perBar + parseBarBeat(key), duration: Math.max(...(evs ?? []).map((e) => e.duration ?? 0)) })),
  );
}

/** The lead's breaths of a beat or more in a section `bars` bars of the metre `ts` long. A breath in the last beat of
 *  the bar before a phrase-end bar, with room up to that bar's beat 2, is that phrase end's breath. */
export function breaths(lead: readonly VocalBar[], bars: number, ts: TimeSignature): Breath[] {
  const perBar = beatsPerBar(ts);
  const spans = sungSpans(lead, ts);
  const notes = notesOf(lead, ts);
  const starts = notes.map((n) => n.at);
  const end = bars * perBar;
  const out: Breath[] = [];
  // a line runs from the previous breath (a gap of a beat or more) to this one, short gaps inside it included
  let lineStart = spans[0]?.[0] ?? 0;
  spans.forEach(([, lineEnd], i) => {
    const next = Math.min(spans[i + 1]?.[0] ?? end, end);
    const gap = next - lineEnd;
    if (gap < MIN_GAP - EPS) return;
    const thisLine = lineStart;
    lineStart = next;
    const at = Math.ceil(lineEnd - EPS);
    const room = next - at;
    if (room < MIN_ROOM - EPS) return;
    const bar = Math.floor(at / perBar);
    const nextBarStart = (bar + 1) * perBar;
    const leadsIntoEnd = bar + 1 < bars && phrasePlace(bar + 1, bars) === 'end' && at >= nextBarStart - 1 - EPS && next >= nextBarStart + 1 - EPS;
    const place = leadsIntoEnd ? 'end' : phrasePlace(bar, bars);
    const phrase = Math.floor(bar / PHRASE_BARS);
    const period = Math.floor(bar / PERIOD_BARS);
    const middles = (same: (b: Breath) => boolean) => (place === 'middle' ? out.filter((b) => same(b) && b.place === 'middle').length : 0);
    const order = middles((b) => b.phrase === phrase);
    const periodOrder = middles((b) => Math.floor(b.phrase / 2) === period);
    const lastNoteStart = Math.max(...starts.filter((s) => s < lineEnd - EPS));
    const lineOnsets = [...new Set(starts.filter((s) => s >= thisLine - EPS && s < lineEnd - EPS))].sort((x, y) => x - y);
    const lineNotes = notes.filter((n) => n.at >= thisLine - EPS && n.at < lineEnd - EPS).sort((x, y) => x.at - y.at);
    out.push({ at, room, gap, place, lineEnd, phrase, order, periodOrder, lastNoteStart, lineOnsets, lineNotes });
  });
  return out;
}
