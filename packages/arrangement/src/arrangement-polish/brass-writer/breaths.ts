// The brass writer's view of the singer (docs/superpowers/specs/2026-12-09-brass-writer-design.md): its breaths, and
// where each falls in the section's 4-bar phrases. Owner 2026-12-09: "Think of it as bar 4 and bar 8 – those could
// have a slide or a longer stab. And in the rest (say 2 and 6) it's shorter."

import type { VocalBar } from '../../vocals/types.js';
import { sungSpans } from '../brass-answers.js';

export const BEATS_PER_BAR = 4;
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
}

/** A bar's place in its phrase: the last bar of each 4 bars, and a section's last bar, end a phrase. */
export function phrasePlace(bar: number, bars: number): PhrasePlace {
  return (bar + 1) % PHRASE_BARS === 0 || bar === bars - 1 ? 'end' : 'middle';
}

/** The lead's breaths of a beat or more in a section `bars` bars long. A breath in the last beat of the bar before a
 *  phrase-end bar, with room up to that bar's beat 2, is that phrase end's breath. */
export function breaths(lead: readonly VocalBar[], bars: number): Breath[] {
  const spans = sungSpans(lead);
  const end = bars * BEATS_PER_BAR;
  const out: Breath[] = [];
  spans.forEach(([, lineEnd], i) => {
    const next = Math.min(spans[i + 1]?.[0] ?? end, end);
    const gap = next - lineEnd;
    if (gap < MIN_GAP - EPS) return;
    const at = Math.ceil(lineEnd - EPS);
    const room = next - at;
    if (room < MIN_ROOM - EPS) return;
    const bar = Math.floor(at / BEATS_PER_BAR);
    const nextBarStart = (bar + 1) * BEATS_PER_BAR;
    const leadsIntoEnd = bar + 1 < bars && phrasePlace(bar + 1, bars) === 'end' && at >= nextBarStart - 1 - EPS && next >= nextBarStart + 1 - EPS;
    const place = leadsIntoEnd ? 'end' : phrasePlace(bar, bars);
    const phrase = Math.floor(bar / PHRASE_BARS);
    const order = place === 'middle' ? out.filter((b) => b.phrase === phrase && b.place === 'middle').length : 0;
    out.push({ at, room, gap, place, lineEnd, phrase, order });
  });
  return out;
}
