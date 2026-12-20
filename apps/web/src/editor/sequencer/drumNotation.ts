// Learn for drums (owner 2026-11-29: "a similar 3D visualization and score for drums"): the bar the preview loops as
// drum-kit notation (a percussion staff: kick in the bottom space, snare in the third, toms between, hi-hat, ride and
// crash on top with x noteheads) and the sticking over it (R and L for the hands; the kick is the foot).

import { drumStepsPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { tempoField } from './notation';

const STEPS_PER_BEAT_32 = 8;

export type DrumPiece = 'crash' | 'ride' | 'hat' | 'tom1' | 'tom2' | 'snare' | 'tom3' | 'kick' | 'perc';
/** Cymbals keep time with the right hand. */
const CYMBALS: ReadonlySet<DrumPiece> = new Set(['crash', 'ride', 'hat']);

export interface DrumPartInfo {
  readonly piece: DrumPiece;
  /** Its place on the staff (ABC pitch) and whether it has an x notehead. */
  readonly abc: string;
  readonly x: boolean;
  /** A mark over it (open hi-hat). */
  readonly mark?: string;
}

/** The engine's drum notes (sequencerModel DRUM_KIT) on the kit staff. */
const PARTS: ReadonlyMap<number, DrumPartInfo> = new Map([
  [49, { piece: 'crash', abc: 'a', x: true }],
  [57, { piece: 'crash', abc: 'a', x: true }],
  [51, { piece: 'ride', abc: 'f', x: true }],
  [46, { piece: 'hat', abc: 'g', x: true, mark: 'o' }],
  [42, { piece: 'hat', abc: 'g', x: true }],
  [44, { piece: 'hat', abc: 'g', x: true }],
  [50, { piece: 'tom1', abc: 'e', x: false }],
  [47, { piece: 'tom2', abc: 'd', x: false }],
  [43, { piece: 'tom3', abc: 'A', x: false }],
  [38, { piece: 'snare', abc: 'c', x: false }],
  [40, { piece: 'snare', abc: 'c', x: false }],
  [39, { piece: 'snare', abc: 'c', x: true }],
  [31, { piece: 'snare', abc: 'c', x: true }],
  [70, { piece: 'perc', abc: 'B', x: true }],
  [36, { piece: 'kick', abc: 'F', x: false }],
  [35, { piece: 'kick', abc: 'F', x: false }],
]);
/** Top of the staff first (a chord's notes, and who takes the right hand). */
const ORDER: readonly DrumPiece[] = ['crash', 'ride', 'hat', 'tom1', 'tom2', 'perc', 'snare', 'tom3', 'kick'];

/** Whether a drum note has a place on the kit. */
export function isKitDrum(pitch: number): boolean {
  return PARTS.has(pitch);
}

export function drumPart(pitch: number): DrumPartInfo {
  const p = PARTS.get(pitch);
  if (!p) throw new Error(`drumPart: no kit part for drum note ${pitch}`);
  return p;
}

export interface DrumHit {
  readonly pitch: number;
  /** Beats from the bar's start. */
  readonly start: number;
}

/** The bar as hits (pitch -> 32nd steps, as the drum editor keeps it), in time order, top of the staff first. */
export function drumHitsOfBar(pattern: ReadonlyMap<number, ReadonlySet<number>>): DrumHit[] {
  const hits: DrumHit[] = [];
  for (const [pitch, steps] of pattern) for (const s of steps) hits.push({ pitch, start: s / STEPS_PER_BEAT_32 });
  const rank = (h: DrumHit) => ORDER.indexOf(drumPart(h.pitch).piece);
  return hits.sort((a, b) => a.start - b.start || rank(a) - rank(b) || b.pitch - a.pitch);
}

export type Sticking = 'R' | 'L' | 'F' | undefined;

/** Who plays each hit: the kick the foot; a cymbal the right hand (with a drum at the same time on the left); a drum
 *  alone the left hand while cymbals keep time in the bar, else (a fill) the hands alternating in time order, starting
 *  with the right. Two hands at most at a time (a third hand hit gets none). */
export function stickDrums(hits: readonly DrumHit[]): Sticking[] {
  const out: Sticking[] = hits.map(() => undefined);
  const keepsTime = hits.some((h) => CYMBALS.has(drumPart(h.pitch).piece));
  const onsets = new Map<number, number[]>();
  hits.forEach((h, i) => {
    if (drumPart(h.pitch).piece === 'kick') return void (out[i] = 'F');
    const k = Math.round(h.start * 1000);
    onsets.set(k, [...(onsets.get(k) ?? []), i]);
  });
  let alternate = 0;
  for (const idx of [...onsets.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)) {
    const sorted = [...idx].sort((a, b) => ORDER.indexOf(drumPart(hits[a]!.pitch).piece) - ORDER.indexOf(drumPart(hits[b]!.pitch).piece));
    if (sorted.length >= 2) {
      out[sorted[0]!] = 'R';
      out[sorted[1]!] = 'L';
      continue;
    }
    const i = sorted[0]!;
    const piece = drumPart(hits[i]!.pitch).piece;
    if (CYMBALS.has(piece) || piece === 'perc') out[i] = 'R';
    else if (keepsTime) out[i] = 'L';
    else out[i] = alternate++ % 2 === 0 ? 'R' : 'L';
  }
  return out;
}

/** One bar of kit notation in the song's metre, in ABC (32nds), the sticking over each hit. */
export function drumsToAbc(hits: readonly DrumHit[], sticking: readonly Sticking[], o: { bpm: number; timeSignature: TimeSignature }): string {
  const bar = drumStepsPerBar(o.timeSignature, 'legacy');
  const groups = new Map<number, number[]>();
  hits.forEach((h, i) => {
    const s = Math.round(h.start * STEPS_PER_BEAT_32);
    if (s < 0 || s >= bar) throw new Error(`drumsToAbc: a hit at beat ${h.start} lies outside the bar`);
    groups.set(s, [...(groups.get(s) ?? []), i]);
  });
  const starts = [...groups.keys()].sort((a, b) => a - b);
  const out: string[] = [];
  let pos = 0;
  starts.forEach((s, gi) => {
    if (s > pos) out.push(`z${s - pos}`);
    const len = (starts[gi + 1] ?? bar) - s;
    const idx = groups.get(s)!;
    const marks = idx.flatMap((i) => (sticking[i] === 'R' || sticking[i] === 'L' ? [sticking[i]!] : [])).sort((a, b) => (a === 'R' ? -1 : b === 'R' ? 1 : 0));
    const extra = idx.flatMap((i) => (drumPart(hits[i]!.pitch).mark ? [drumPart(hits[i]!.pitch).mark!] : []));
    const notes = [...new Map(idx.map((i) => [drumPart(hits[i]!.pitch).abc, drumPart(hits[i]!.pitch)])).values()].map((p) => `${p.x ? '!style=x!' : ''}${p.abc}`);
    const ann = [...marks, ...extra].map((m) => `"^${m}"`).join('');
    out.push(`${ann}${notes.length > 1 ? `[${notes.join('')}]` : notes[0]}${len}`);
    pos = s + len;
  });
  if (pos < bar) out.push(`z${bar - pos}`);
  return ['X:1', `M:${o.timeSignature}`, 'L:1/32', tempoField(o.timeSignature, o.bpm), 'K:C clef=perc', `${out.join(' ')} |]`].join('\n');
}
