// Guitar and keys follow the sung melody (owner 2026-12-05, "Live Check Tonight": "the vocal line carried a particular
// rhythm, which was very good, and the rest of the song worked against it", "Chop sounds instead of cut off strums
// would be much better, and warping the rhythm to support the rhythmic flow of the melody would be awesome", "use the
// base pattern for a given segment type and then adjust it slightly for each segment").
//
// Each section keeps its part's pattern and adjusts it, bar by bar, to the lead vocal sung over it:
//   - the vocal's accents are its notes of an eighth or longer; a part's hit a sixteenth away from one (in the same half
//     bar, so it keeps its chord) moves onto it and still ends where it ended;
//   - on a vocal accent the guitar strums with the vocal, in the pattern's own kind (a short strum stays short), and a
//     strum a sixteenth from one moves onto it;
//   - a beat where the vocal has two or more onsets is busy: there the guitar chops instead of strumming (but on an
//     accent) and the keys leave their hit out, the hit before holding through (the bar's downbeat always stays);
//   - a beat where nothing is sung is the vocal's rest: there a guitar chop becomes a short strum again;
//   - a long strum stays long on the bar's downbeats (beats 1 and 3) and the vocal's accents, a short strum elsewhere
//     (owner: "the guitar also sounds fuller, almost continuous now");
//   - a slide (fx5) leads into a new chord at the end of a 4-bar phrase.
// Guitar: a strum shorter than an eighth is a chop (fx1-fx4 of the virtual guitarist: muted strokes; owner: "fx 1 to
// 4 are chops, 5 is a slide, 6 to 8 are the sound when you hit the body of the guitar"); the noises the pattern layers
// on its strums go, and a knock on the body (fx6-fx8) marks the first bar of every four.
// Strings follow it as the keys do (owner 2026-12-07: "brass and strings should be included in the instruments where
// we adjust the pattern after the melody is written"). Brass answers the vocal (owner 2026-12-08: "brass can play small
// hits while the melody plays"): while the vocal sings it keeps at most two short hits a bar, on the vocal's accents
// or the downbeat; in the vocal's rests only its own hits there, as short accents (owner 2026-12-08, on reflection:
// "I don't like the echo bit of the brass ... it should also be accents based on the original pattern, not a whole
// phrase"). Schlager songs with the brassAnswers mark (fresh ones since 2026-12-09) use brass-answers.ts instead: the
// brass is silent while the vocal sings and answers in its breaths.
// Only songs that carry the mark (FOLLOW_MELODY_PARAM, every fresh song). A track the user gave another sound or a new
// pattern follows too: the generator still writes it (owner 2026-12-07, "If I could be boss": its strings and brass
// had new sounds and patterns and were to follow the melody).

import { BRASS_WRITER_PARAM, brassWriterOn } from './brass-writer/index.js';
import { formatBarBeat, parseBarBeat, type Rng } from '@casperaki/music-theory';

import type { GeneratorContext } from '../context.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import type { SelectionResult } from '../selection/types.js';
import { baseGenre, beatsPerBar, beatStrength, type Song, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import { isPlayfulNote } from '../patterns/synths.js';
import { chorusStringAccentsOn } from '../selection/index.js';
import { segmentType } from './segment-type.js';
import { brassAnswerBars, brassAnswersOn } from './brass-answers.js';
import type { VocalBar, VocalResult } from '../vocals/types.js';

/** Songs that carry this mark have guitar and keys follow the melody; songs made before it regenerate as they were. */
export const FOLLOW_MELODY_PARAM = 'followMelody';
export const CHOPS: readonly string[] = ['fx1', 'fx2', 'fx3', 'fx4'];
export const KNOCKS: readonly string[] = ['fx6', 'fx7', 'fx8'];
/** The slide into a new chord (owner: "You could use the slide then selectively on chord changes"). */
export const SLIDE = 'fx5';
const PHRASE_BARS = 4;
const EIGHTH = 0.5;
const SIXTEENTH = 0.25;
const KNOCK_EVERY_BARS = 4;
const HELD = '-';

export interface VocalShape {
  /** The song's metre: the bar the shape describes is beatsPerBar of it long. */
  readonly timeSignature: TimeSignature;
  /** Onsets of notes an eighth or longer (beats in the bar), ascending. */
  readonly accents: readonly number[];
  /** Whole beats of the bar (from 0) with two or more vocal onsets. */
  readonly busy: ReadonlySet<number>;
  /** Whole beats of the bar (from 0) in which nothing is sung. */
  readonly rest: ReadonlySet<number>;
}

interface Sung { readonly start: number; readonly end: number; readonly onset: boolean; readonly duration: number }

/** The lead vocal's notes of bar `b` and the previous bar (whose notes may ring into it), in beats from bar b's start
 *  (bars of the metre `ts`). */
function sungAround(bars: readonly VocalBar[], b: number, ts: TimeSignature): Sung[] {
  const barBeats = beatsPerBar(ts);
  const out: Sung[] = [];
  for (const k of [b - 1, b]) {
    const bar = bars[k];
    if (!bar) continue;
    for (const [key, evs] of Object.entries(bar.notes)) {
      for (const e of evs ?? []) {
        const start = parseBarBeat(key) + (k - b) * barBeats;
        const duration = e.duration ?? 0;
        out.push({ start, end: start + duration, duration, onset: e.fullWord !== HELD });
      }
    }
  }
  return out;
}

/** The lead's shape in bar `b` of a section in the metre `ts`. */
export function vocalShape(bars: readonly VocalBar[], b: number, ts: TimeSignature): VocalShape {
  const barBeats = beatsPerBar(ts);
  const sung = sungAround(bars, b, ts);
  const here = sung.filter((n) => n.start >= 0 && n.start < barBeats);
  const accents = [...new Set(here.filter((n) => n.onset && n.duration >= EIGHTH).map((n) => n.start))].sort((x, y) => x - y);
  const busy = new Set<number>();
  const rest = new Set<number>();
  for (let beat = 0; beat < barBeats; beat++) {
    if (here.filter((n) => n.onset && n.start >= beat && n.start < beat + 1).length >= 2) busy.add(beat);
    if (!sung.some((n) => n.start < beat + 1 && n.end > beat)) rest.add(beat);
  }
  return { timeSignature: ts, accents, busy, rest };
}

interface Hit { at: number; events: Record<string, unknown>[] }

const hitsOf = (bar: BarPattern): Hit[] =>
  Object.entries(bar.notes)
    .map(([k, evs]) => ({ at: parseBarBeat(k), events: (evs ?? []).map((e) => ({ ...(e as Record<string, unknown>) })) }))
    .sort((x, y) => x.at - y.at);

const barOf = (hits: readonly Hit[]): BarPattern => {
  const notes: Record<string, unknown[]> = {};
  for (const h of hits) if (h.events.length) notes[formatBarBeat(h.at)] = [...(notes[formatBarBeat(h.at)] ?? []), ...h.events];
  return { notes } as BarPattern;
};

/** The vocal accent a hit at `at` moves onto: a sixteenth away at most, in the same half bar (two beats in four-four, a dotted
 *  quarter in six-eight, a beat and a half in three-four), not taken. */
function accentFor(at: number, shape: VocalShape, taken: ReadonlySet<number>): number | undefined {
  const half = beatsPerBar(shape.timeSignature) / 2;
  const near = shape.accents.filter((a) => a !== at && Math.abs(a - at) <= SIXTEENTH + 1e-9 && Math.floor(a / half) === Math.floor(at / half) && !taken.has(a));
  return near.sort((x, y) => Math.abs(x - at) - Math.abs(y - at))[0];
}

const isStrum = (e: Record<string, unknown>) => typeof e['event'] === 'string' && (e['event'] as string).startsWith('chord');
// Every guitar event names a chord (the schema asks for one; the engine plays a noise as it is, and a strum on the
// chord the song has at its beat): a chop or knock takes the chord of the strum it replaces or joins.
const chop = (rng: Rng, chord: unknown) => ({ type: 'virtualGuitarist', event: CHOPS[Math.floor(rng.next() * CHOPS.length)]!, chord });

/** A guitar bar following the lead's shape (its bar is beatsPerBar of the shape's metre long). */
export function followGuitarBar(bar: BarPattern, shape: VocalShape, rng: Rng, barIndex: number, slideIntoNext: boolean): BarPattern {
  const ts = shape.timeSignature;
  const barBeats = beatsPerBar(ts);
  // The strums only: the noises layered on them go.
  const strums = hitsOf(bar).flatMap((h) => h.events.filter(isStrum).map((e) => ({ at: h.at, e })));
  const taken = new Set(strums.map((s) => s.at));
  const out: Hit[] = [];
  for (const { at, e } of strums) {
    const duration = typeof e['duration'] === 'number' ? (e['duration'] as number) : EIGHTH;
    // A strum as the pattern wrote it, starting at `to` and ending where it ended (a sixteenth at least).
    const kept = (to: number) => ({ ...e, duration: Math.max(duration - (to - at), SIXTEENTH) });
    if (shape.accents.includes(at)) {
      // On a vocal accent the guitar strums with the vocal, in the pattern's own kind (owner: "not every strum needs
      // to be a full strum, you'd get more rhythm if used short strums and chops, too").
      out.push({ at, events: [kept(at)] });
      continue;
    }
    const to = accentFor(at, shape, taken);
    if (to !== undefined) {
      // A sixteenth from a vocal accent: onto it.
      taken.delete(at);
      taken.add(to);
      out.push({ at: to, events: [kept(to)] });
      continue;
    }
    const busy = at !== 0 && shape.busy.has(Math.floor(at));
    if (duration < EIGHTH || busy) {
      out.push({ at, events: [chop(rng, e['chord'])] });
      continue;
    }
    // A long strum rings until the next: it stays long on the bar's downbeats (beatStrength strong or medium: beats 1
    // and 3 in four-four), a short strum elsewhere (owner: "the guitar also sounds fuller, almost continuous now").
    const downbeat = beatStrength(ts, at) !== 'weak';
    out.push({ at, events: [downbeat ? e : { ...e, event: (e['event'] as string).replace('Long', 'Short'), duration: SIXTEENTH }] });
  }
  out.sort((x, y) => x.at - y.at);
  // The vocal's rests: the first chop in the beat is a short strum again.
  for (const beat of shape.rest) {
    const inBeat = out.filter((h) => h.at >= beat && h.at < beat + 1);
    if (inBeat.some((h) => isStrum(h.events[0]!))) continue;
    const first = inBeat[0];
    if (!first) continue;
    const next = out.find((h) => h.at > first.at);
    const like = strums.find((s) => s.e['chordPosition'] !== undefined)?.e;
    first.events = [{ type: 'virtualGuitarist', event: 'chordShortStrumDown', chord: first.events[0]!['chord'], duration: Math.min(SIXTEENTH, (next?.at ?? barBeats) - first.at), ...(like ? { chordPosition: like['chordPosition'] } : {}) }];
  }
  // A slide or knock joins a strum and takes its chord: a bar with no strum gets neither.
  if (slideIntoNext && strums.length > 0) {
    // On the last eighth before the new chord, joining whatever is played there.
    const slide = { type: 'virtualGuitarist', event: SLIDE, chord: strums[strums.length - 1]!.e['chord'] };
    const lastEighth = barBeats - EIGHTH;
    const last = out.find((h) => h.at === lastEighth);
    if (last) last.events.push(slide);
    else out.push({ at: lastEighth, events: [slide] });
  }
  if (barIndex % KNOCK_EVERY_BARS === 0 && strums.length > 0) {
    const knock = { type: 'virtualGuitarist', event: KNOCKS[Math.floor(rng.next() * KNOCKS.length)]!, chord: strums[0]!.e['chord'] };
    const down = out.find((h) => h.at === 0);
    if (down) down.events.push(knock);
    else out.unshift({ at: 0, events: [knock] });
  }
  return barOf(out);
}

/** Whether a bar of a part follows the melody: guitar, keys, strings and brass always; any other part (synths,
 *  plucked synths...) where the playful style wrote it (owner 2026-12-05: "everything that's written with playful gets
 *  adjusted, no matter the instrument"; a pattern such as plucked stabs keeps its rhythm). Drums and bass never. */
export function followsMelody(family: string, bar: BarPattern): boolean {
  if (family === 'guitar' || family === 'keys' || family === 'popStrings' || family === 'popBrass') return true;
  if (family === 'drums' || family === 'bass') return false;
  const evs = Object.values(bar.notes).flatMap((x) => x ?? []);
  return evs.length > 0 && evs.every(isPlayfulNote);
}

/** The selection family of a song's track, as followsMelody knows it (a track's instrumentGroup is its catalog family). */
const familyOfGroup = (group: string): string => (group.endsWith('Guitars') ? 'guitar' : group === 'basses' ? 'bass' : group.endsWith('Drums') ? 'drums' : group);

/**
 * Whether a track of `song` (as the generator writes it) follows the melody: it is re-made from its original pattern
 * whenever the melody changes (owner 2026-12-08: "We shouldn't incrementally adjust the pattern - always go back to the
 * original pattern and adjust when the melody/rhythm changes"). Only in songs that carry the mark.
 */
export function followsMelodyTrack(song: Song, track: string): boolean {
  const params = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  const def = song.instrumentDefinitions.find((d) => d.name === track);
  // The brass writer's brass is written from the melody, so it follows it in every song that has the writer's mark.
  if (params?.[BRASS_WRITER_PARAM] === true && def?.instrumentGroup === 'popBrass') return true;
  // A children's song's Orchestral track answers the singer (patterns/answering-lines.ts): written from the melody.
  if (def?.instrumentGroup === 'orchestral' && song.genre !== undefined && baseGenre(song.genre) === 'children') return true;
  if (params?.[FOLLOW_MELODY_PARAM] !== true) return false;
  // A track without a catalog family (an uploaded or recorded track) is not the generator's: it follows nothing.
  if (!def || def.instrumentGroup === undefined || def.instrumentGroup === 'Vocal') return false;
  const family = familyOfGroup(def.instrumentGroup);
  return Object.values(song.arrangement).some((a) => (a.overrides[track]?.bars ?? []).some((bar) => followsMelody(family, { notes: bar.notes ?? {} } as BarPattern)));
}

/** `keepHits`: no hit is left out where the voice is busy (the children's keys, every kind since 2026-12-20; owner 2026-12-19: "the notes
 *  in all the instruments are very long, so there's overall no movement in the accompaniment"); hits still move onto
 *  the vocal's accents. */
export function followKeysBar(bar: BarPattern, shape: VocalShape, keepHits = false): BarPattern {
  const hits = hitsOf(bar).filter((h) => h.events.length > 0);
  const taken = new Set(hits.map((h) => h.at));
  const kept: Hit[] = [];
  for (const h of hits) {
    if (!keepHits && h.at !== 0 && shape.busy.has(Math.floor(h.at))) {
      // Left out: the hit before holds through to where this one ended.
      const before = kept[kept.length - 1];
      const end = h.at + Math.max(...h.events.map((e) => (typeof e['duration'] === 'number' ? (e['duration'] as number) : 0)));
      if (before) before.events = before.events.map((e) => (typeof e['duration'] === 'number' ? { ...e, duration: Math.max(e['duration'] as number, end - before.at) } : e));
      taken.delete(h.at);
      continue;
    }
    const to = accentFor(h.at, shape, taken);
    if (to === undefined) {
      kept.push(h);
      continue;
    }
    taken.delete(h.at);
    taken.add(to);
    kept.push({ at: to, events: h.events.map((e) => (typeof e['duration'] === 'number' ? { ...e, duration: (e['duration'] as number) - (to - h.at) } : e)) });
  }
  // A hit moved earlier: the one before it stops where it now starts.
  kept.sort((x, y) => x.at - y.at);
  for (let i = 0; i + 1 < kept.length; i++) {
    const room = kept[i + 1]!.at - kept[i]!.at;
    kept[i]!.events = kept[i]!.events.map((e) => (typeof e['duration'] === 'number' && (e['duration'] as number) > room ? { ...e, duration: room } : e));
  }
  return barOf(kept);
}

const SMALL_HIT = EIGHTH;
const MAX_HITS_WHILE_SUNG = 2;

/** The vocal's rests in a bar: runs of beats in which nothing is sung, as [start, end) in beats. */
function restWindows(shape: VocalShape): [number, number][] {
  const out: [number, number][] = [];
  for (let beat = 0; beat < beatsPerBar(shape.timeSignature); beat++) {
    if (!shape.rest.has(beat)) continue;
    const last = out[out.length - 1];
    if (last && last[1] === beat) last[1] = beat + 1;
    else out.push([beat, beat + 1]);
  }
  return out;
}

const durationOf = (e: Record<string, unknown>) => (typeof e['duration'] === 'number' ? (e['duration'] as number) : 0);
const short = (events: readonly Record<string, unknown>[]) => events.map((e) => (typeof e['duration'] === 'number' ? { ...e, duration: Math.min(durationOf(e), SMALL_HIT) } : e));

export function followBrassBar(bar: BarPattern, shape: VocalShape): BarPattern {
  const hits = hitsOf(bar).filter((h) => h.events.length > 0);
  const windows = restWindows(shape);
  const inRest = (at: number) => windows.find(([a, z]) => at >= a && at < z);
  const out: Hit[] = [];
  // In the vocal's rests: accents, the pattern's own hits there made short, at most two a bar (owner 2026-12-08: "If
  // we allow brass in pauses, it should also be accents based on the original pattern, not a whole phrase").
  for (const h of hits.filter((x) => inRest(x.at)).slice(0, MAX_HITS_WHILE_SUNG)) out.push({ at: h.at, events: short(h.events) });
  // While the vocal sings: small hits only, on its accents (a sixteenth away moves onto one) or the downbeat.
  const taken = new Set<number>();
  let small = 0;
  for (const h of hits) {
    if (inRest(h.at) || small >= MAX_HITS_WHILE_SUNG) continue;
    const at = h.at === 0 || shape.accents.includes(h.at) ? h.at : accentFor(h.at, shape, taken);
    if (at === undefined || inRest(at) || taken.has(at)) continue;
    taken.add(at);
    small++;
    out.push({ at, events: short(h.events) });
  }
  out.sort((x, y) => x.at - y.at);
  // A hit stops where the next one starts.
  for (let i = 0; i + 1 < out.length; i++) {
    const room = out[i + 1]!.at - out[i]!.at;
    out[i]!.events = out[i]!.events.map((e) => (typeof e['duration'] === 'number' && (e['duration'] as number) > room ? { ...e, duration: room } : e));
  }
  return barOf(out);
}

/** The children's genre, every kind: its keys keep every hit under the voice (followKeysBar keepHits; owner 2026-12-20:
 *  "Just plain chords is probably never a great arrangement"). */
const CHILDREN = 'children';

/** Guitar, keys, strings, brass and playful-written parts of a song with the mark follow the lead vocal of each section. */
export function applyFollowMelody(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, patterns: PatternResult, vocals: VocalResult | undefined): PatternResult {
  if (ctx.params.params?.[FOLLOW_MELODY_PARAM] !== true || !vocals) return patterns;
  const lanes = selection.instruments.filter((i) => i.family !== 'drums' && i.family !== 'bass');
  if (lanes.length === 0) return patterns;
  const lead = new Map(vocals.segments.map((s) => [s.segmentName, s.bars]));
  const accents = chorusStringAccentsOn(ctx);
  return {
    segments: patterns.segments.map((seg) => {
      const sung = lead.get(seg.segmentName);
      if (!sung) return seg;
      const chords: readonly (readonly string[])[] = structure.find((x) => x.name === seg.segmentName)?.bars.map((b) => b.chords) ?? [];
      // A phrase's last bar whose last chord differs from the next bar's first: the guitar slides into it.
      const slideInto = (b: number) => (b + 1) % PHRASE_BARS === 0 && chords[b + 1] !== undefined && chords[b]?.[chords[b]!.length - 1] !== chords[b + 1]![0];
      const next = { ...seg.lanes };
      for (const { lane, family } of lanes) {
        const part = seg.lanes[lane];
        if (!part) continue;
        // A recipe's chorus string accents (string-accents.ts) play the owner's approved stab rhythm over the strings'
        // chords, written after this: those strings are left as they are.
        if (family === 'popStrings' && accents && segmentType(seg.segmentName) === 'chorus') continue;
        // Schlager brass with the mark answers the vocal (brass-answers.ts): where it plays comes from the whole
        // section's lead, not from each bar.
        // The brass writer writes its brass after this (brass-writer/), from the whole section's lead.
        if (family === 'popBrass' && brassWriterOn(ctx)) continue;
        if (family === 'popBrass' && brassAnswersOn(ctx)) {
          next[lane] = { ...part, bars: brassAnswerBars(part.bars, sung, chords, ctx.timeSignature) };
          continue;
        }
        const rng = ctx.rng.fork(`arrangement-polish/follow-melody/${seg.segmentName}/${lane}`);
        next[lane] = {
          bars: part.bars.map((bar, b) => {
            const shape = vocalShape(sung, b, ctx.timeSignature);
            if (!followsMelody(family, bar)) return bar;
            if (family === 'popBrass') return followBrassBar(bar, shape);
            if (family !== 'guitar') return followKeysBar(bar, shape, family === 'keys' && ctx.params.genre === CHILDREN);
            // A guitar lane plays strum patterns (virtual guitarist) or notes; only strums are followed here.
            const strums = Object.values(bar.notes).some((evs) => (evs ?? []).some((e) => e.type === 'virtualGuitarist'));
            return strums ? followGuitarBar(bar, shape, rng, b, slideInto(b)) : bar;
          }),
        };
      }
      return { ...seg, lanes: next };
    }),
  };
}
