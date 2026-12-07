// The hands playing the part in the learn view (owner 2026-11-29: "draw a piano and a human hand with fingers playing
// the melody"): where the keys sit (metres, real keyboard sizes), where the right hand is at each moment and which
// fingers press how far. The hand sits so that, on average, each finger of the notes playing is over its key; it
// glides to the next notes' position in the `moveBeats` before they start (all at once after a rest). Pure: the
// three.js scene (pianoHandScene.ts) draws it. The piano school's parts are for two hands taking turns around middle C
// (each note says which hand plays it); every other part is the right hand's alone.

import { keysOf } from './keyboard';

/** A white key's width (an octave of seven is 16.5 cm). */
export const WHITE_W = 0.0235;

export type Hand = 'right' | 'left';

export interface FingeredNote {
  readonly pitch: number;
  readonly start: number;
  readonly length: number;
  /** 1 (thumb) to 5; notes without one are not played by the hand. */
  readonly finger?: number;
  /** The hand that plays it; a note without one is the right hand's (every part outside the piano school). */
  readonly hand?: Hand;
}

/** The notes one hand plays (a note without a hand is the right hand's). */
export function notesOfHand(notes: readonly FingeredNote[], hand: Hand): FingeredNote[] {
  return notes.filter((n) => (n.hand === 'left' ? 'left' : 'right') === hand);
}

/** When each hand plays, worked out once per part (pianoHandScene.ts asks it every frame): the onsets in order, each
 *  with the hand that strikes there, and per hand its onsets and the stretches where it sounds. */
export interface HandTimeline {
  /** One per distinct onset, in order; when both hands strike together, the right hand's (the tie-break). */
  readonly onsets: readonly { readonly start: number; readonly hand: Hand }[];
  readonly hands: Readonly<Record<Hand, { readonly onsets: readonly number[]; readonly spans: readonly { readonly start: number; readonly end: number }[] }>>;
}

export function handTimeline(notes: readonly FingeredNote[]): HandTimeline {
  const fingered = notes.filter((n) => n.finger !== undefined);
  if (fingered.length === 0) throw new Error('handTimeline: no fingered notes');
  const byStart = new Map<number, Hand>();
  for (const n of fingered) {
    const hand = n.hand === 'left' ? 'left' : 'right';
    // Both hands striking at once: the right hand has the keys (a deliberate rule, not the notes' order).
    if (byStart.get(n.start) !== 'right') byStart.set(n.start, hand);
  }
  const onsets = [...byStart].map(([start, hand]) => ({ start, hand })).sort((x, y) => x.start - y.start);
  const per = (hand: Hand) => {
    const own = fingered.filter((n) => (n.hand === 'left' ? 'left' : 'right') === hand).sort((x, y) => x.start - y.start);
    const spans: { start: number; end: number }[] = [];
    for (const n of own) {
      const last = spans[spans.length - 1];
      if (last && n.start <= last.end) last.end = Math.max(last.end, n.start + n.length);
      else spans.push({ start: n.start, end: n.start + n.length });
    }
    return { onsets: [...new Set(own.map((n) => n.start))], spans };
  };
  return { onsets, hands: { right: per('right'), left: per('left') } };
}

/** The index of the last item whose start is at or before `t` (-1 when none). */
function lastAtOrBefore(items: readonly { readonly start: number }[] | readonly number[], t: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const it = items[mid]!;
    if ((typeof it === 'number' ? it : it.start) <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The hand that has the keys at `beat`: the one that struck last, taken over `lookBeats` before the other hand's next
 *  note; before any note, the hand that starts; both striking together, the right hand. */
export function leadHandAt(t: HandTimeline, beat: number, lookBeats: number): Hand {
  const i = lastAtOrBefore(t.onsets, beat + lookBeats);
  return t.onsets[Math.max(0, i)]!.hand;
}

/** Whether `hand` is busy at `beat`: one of its notes sounds, or its next one starts within `lookBeats`. */
function busy(t: HandTimeline, hand: Hand, beat: number, lookBeats: number): boolean {
  const h = t.hands[hand];
  const s = h.spans[lastAtOrBefore(h.spans, beat)];
  if (s && beat < s.end) return true;
  const next = h.onsets[lastAtOrBefore(h.onsets, beat) + 1];
  return next !== undefined && next <= beat + lookBeats;
}

/** The hand that makes room at `beat` (around middle C both thumbs want the same key; pianoHandScene.ts moves it
 *  outward and lifts it), or none. Only a truly idle hand does: one with no note sounding and none about to start
 *  within `lookBeats`. While one hand is busy the other (if idle) gives way; while both are busy neither moves (two
 *  hands together near C may then touch); while both are idle the hand without the keys (leadHandAt) gives way. */
export function restingHandAt(t: HandTimeline, beat: number, lookBeats: number): Hand | undefined {
  const r = busy(t, 'right', beat, lookBeats);
  const l = busy(t, 'left', beat, lookBeats);
  if (r && l) return undefined;
  if (r) return 'left';
  if (l) return 'right';
  return leadHandAt(t, beat, lookBeats) === 'right' ? 'left' : 'right';
}

/** Where a fingertip rests sideways from the hand's origin, per finger (metres along the keyboard). */
export type TipOffsets = Readonly<Record<number, number>>;

/** A key's centre along the keyboard (metres from the lowest white key's left edge) and whether it is black. */
export function keyCenter(midi: number, range: { low: number; high: number }): { x: number; black: boolean } {
  if (midi < range.low || midi > range.high) throw new Error(`keyCenter: ${midi} is outside the keyboard (${range.low}-${range.high})`);
  const k = keysOf(range).find((x) => x.midi === midi)!;
  return { x: (k.black ? k.x + 0.3 : k.x + 0.5) * WHITE_W, black: k.black };
}

interface Group {
  readonly start: number;
  readonly x: number;
}

/** The notes the hand plays, grouped by start, each with the hand position that fits them. */
function groups(notes: readonly FingeredNote[], range: { low: number; high: number }, tips: TipOffsets): Group[] {
  const byStart = new Map<number, FingeredNote[]>();
  for (const n of notes) {
    if (n.finger === undefined) continue;
    const k = Math.round(n.start * 1000);
    byStart.set(k, [...(byStart.get(k) ?? []), n]);
  }
  return [...byStart.values()]
    .map((g) => ({ start: g[0]!.start, x: g.reduce((s, n) => s + keyCenter(n.pitch, range).x - tips[n.finger!]!, 0) / g.length }))
    .sort((a, b) => a.start - b.start);
}

const ease = (u: number) => u * u * (3 - 2 * u);

/** The hand's position along the keyboard at `beat`. */
export function handXAt(notes: readonly FingeredNote[], beat: number, range: { low: number; high: number }, tips: TipOffsets, moveBeats: number): number {
  const gs = groups(notes, range, tips);
  if (gs.length === 0) throw new Error('handXAt: no fingered notes');
  let i = gs.findIndex((g) => g.start > beat);
  if (i === -1) return gs[gs.length - 1]!.x;
  if (i === 0) return gs[0]!.x;
  const from = gs[i - 1]!;
  const to = gs[i]!;
  const move = Math.min(moveBeats, (to.start - from.start) / 2);
  const u = (beat - (to.start - move)) / move;
  return u <= 0 ? from.x : from.x + (to.x - from.x) * ease(Math.min(1, u));
}

/** The fingers pressing at `beat`: how far (0..1, rising over `attackBeats`) and on which key. A note played again
 *  right after lets go `releaseBeats` before its end, so the repeat is a new press. Empty when stopped. */
export function pressAt(notes: readonly FingeredNote[], beat: number | undefined, releaseBeats: number, attackBeats: number): Map<number, { amount: number; pitch: number }> {
  const out = new Map<number, { amount: number; pitch: number }>();
  if (beat === undefined) return out;
  for (const n of notes) {
    if (n.finger === undefined) continue;
    const end = n.start + n.length;
    const repeated = notes.some((m) => m !== n && m.pitch === n.pitch && m.start >= end - 1e-6 && m.start < end + releaseBeats);
    const off = repeated ? end - Math.min(releaseBeats, n.length / 2) : end;
    if (beat < n.start || beat >= off) continue;
    const amount = Math.min(1, (beat - n.start) / attackBeats);
    const had = out.get(n.finger);
    if (!had || amount > had.amount) out.set(n.finger, { amount, pitch: n.pitch });
  }
  return out;
}

/** Half the depth that must stay in view (m): the keys (15 cm) and the hands in front of them, with a margin. */
export const DEPTH_HALF = 0.17;

/** How far the camera stands back to see the whole keyboard across the box and the keys with the hands top to bottom:
 *  in a wide, short box (full screen) the width alone would make the hands grow out of it (owner 2026-12-07). */
export function cameraDistance({ whiteKeys, aspect, fovDeg }: { whiteKeys: number; aspect: number; fovDeg: number }): number {
  const width = Math.max(1, whiteKeys) * WHITE_W;
  const vHalf = Math.tan((fovDeg * Math.PI) / 360);
  const hHalf = vHalf * aspect;
  // The keyboard plus a little room at either end (owner 2026-12-07: the keys and hands should fill the space).
  const byWidth = ((width + 0.12) * 0.55) / hHalf;
  const byDepth = DEPTH_HALF / vHalf;
  return Math.max(byWidth, byDepth);
}

/** How deep the white keys are (m), from their front edge (z = 0) back. */
export const KEY_DEPTH = 0.15;

/** Where along the keys (z) the camera aims: the back of the keys just under the top of the view, so a tall box has
 *  the keys at its top and the hands below them, not empty room above the keys (owner 2026-12-07). */
export function cameraAimZ(distance: number, fovDeg: number): number {
  return -KEY_DEPTH - 0.015 + distance * Math.tan((fovDeg * Math.PI) / 360);
}
