// Bright Pop's instrument picker (owner 2026-12-02: "look at the brightPop genre ... review the instrument picker and
// pattern generator as we did for EDM and make sure they make sense, are flexible and complete and the instruments
// talk to each other ... bright pop will be wider/more generic"; docs/73-bright-pop.md).
//
// The legacy Bright Pop rules rolled a roster (one branch three lead synths and no piano), played the whole roster in
// every chorus and a random handful elsewhere: choruses of three leads over a pad, two keyboards or two pads at once.
// These rules give each part a role:
//   - drums and bass; a pad; one or two harmony instruments (a guitar, a piano: never two of a kind); a pluck as a
//     rhythm part; a lead for the hook; strings now and then.
//   - The verse is lean (drums, bass, one harmony instrument, sometimes the pluck or the pad); the pre-chorus lifts (the
//     pad, the second harmony instrument); the chorus is the fullest (the hook lead, the strings), never more than five
//     melodic parts; the bridge strips back; intro, break and outro are light. The last chorus gets one more part.
//   - Every track of the song plays somewhere.
// One draw per section type, so repeated sections play the same parts (the last chorus aside).

import type { Rng } from '@casperaki/music-theory';

import type { SegmentActivity } from './types.js';
import { segmentType } from '../arrangement-polish/segment-type.js';

export interface PopLanes {
  /** The drums, bass and pad: every genre's but the children's, whose rosters go without a pad (no synths), and in
   *  wind-down songs sometimes without a bass. */
  readonly drums?: string;
  readonly bass?: string;
  readonly pad?: string;
  /** The harmony instruments, one or two: a guitar and/or a piano. */
  readonly harmony: readonly string[];
  readonly pluck?: string;
  readonly lead?: string;
  readonly strings?: string;
  /** A brass section (Organic Vibes' roster only): a chorus colour, like the strings. */
  readonly brass?: string;
  /** An orchestral track (harp, solo woodwinds, fiddle: the children's genre only): a colour part answering the sung
   *  lines in the verse and chorus, now and then in the intro, bridge and outro. */
  readonly orchestral?: string;
  /** The guitar, when the pad plays wherever it does (a recipe's padUnderGuitar). */
  readonly padUnder?: string;
  /** Breaks keep a low end (a recipe's fullBreaks): the pad and the bass, sometimes a harmony instrument. */
  readonly fullBreaks?: boolean;
  /** The verse plays both harmony instruments (the children's quiet kinds: the moving keys and a finger-picked guitar
   *  together, owner 2026-12-20), not only the first. */
  readonly verseHarmonies?: boolean;
}

/** The chorus carries at most this many melodic parts (everything but drums, bass and voice). */
const MAX_MELODIC = 5;
const chance = (rng: Rng, p: number) => rng.next() < p;

function partsFor(rng: Rng, type: string, l: PopLanes): string[] {
  const parts = new Set<string>();
  const add = (...lanes: (string | undefined)[]) => lanes.forEach((x) => x && parts.add(x));
  const first = l.harmony[0]!;
  const second = l.harmony[1];
  const oneHarmony = () => rng.pick(l.harmony);
  switch (type) {
    case 'intro':
      add(oneHarmony());
      if (chance(rng, 0.3)) add(l.pluck);
      if (chance(rng, 0.4)) add(l.drums);
      // (drawn only when the song has an orchestral track, so the other genres' draws are unchanged)
      if (l.orchestral && chance(rng, 0.5)) add(l.orchestral);
      break;
    case 'verse':
      add(l.drums, l.bass, first);
      // (no draw, so a song without the mark draws as before)
      if (l.verseHarmonies) add(second);
      if (chance(rng, 0.35)) add(l.pluck);
      if (chance(rng, 0.3)) add(l.pad);
      add(l.orchestral);
      break;
    case 'preChorus':
      add(l.drums, l.bass, l.pad, first);
      if (second && chance(rng, 0.5)) add(second);
      else if (chance(rng, 0.4)) add(l.pluck);
      break;
    case 'chorus':
      add(l.drums, l.bass, l.pad, first, second, l.pluck);
      if (chance(rng, 0.75)) add(l.lead);
      if (chance(rng, 0.6)) add(l.strings);
      // (drawn only when the song has brass, so Bright Pop's draws are unchanged)
      if (l.brass && chance(rng, 0.6)) add(l.brass);
      add(l.orchestral);
      break;
    case 'bridge':
      add(l.bass, l.pad, oneHarmony());
      if (chance(rng, 0.5)) add(l.drums);
      if (chance(rng, 0.3)) add(l.lead);
      if (l.orchestral && chance(rng, 0.5)) add(l.orchestral);
      break;
    case 'break':
      if (l.fullBreaks) {
        // (owner 2026-12-02, a Bright Pop break of the pad alone under its risers: "a thin base sound")
        add(l.pad, l.bass);
        if (chance(rng, 0.5)) add(oneHarmony());
      } else {
        // (a song without a pad, the children's, takes a harmony instrument)
        add(l.pad && chance(rng, 0.5) ? l.pad : oneHarmony());
      }
      break;
    case 'outro':
      add(oneHarmony(), l.pad);
      if (chance(rng, 0.5)) {
        add(l.drums);
        if (chance(rng, 0.6)) add(l.bass);
      }
      if (l.orchestral && chance(rng, 0.5)) add(l.orchestral);
      break;
    default:
      throw new Error(`pop parts: no rule for the section type "${type}"`);
  }
  return capMelodic([...parts], l);
}

/** At most MAX_MELODIC melodic parts: the brass goes first, then the strings, then the pluck. */
function capMelodic(parts: string[], l: PopLanes): string[] {
  const melodic = () => parts.filter((p) => p !== l.drums && p !== l.bass).length;
  for (const drop of [l.brass, l.strings, l.pluck]) if (melodic() > MAX_MELODIC && drop) parts = parts.filter((p) => p !== drop);
  return parts;
}

/** The last chorus gets one part the other choruses lack (the lead, the strings, the second harmony instrument). */
function biggerLastChorus(rng: Rng, active: readonly string[], l: PopLanes): string[] {
  const has = new Set(active);
  const options = [l.lead, l.strings, ...l.harmony, l.brass, l.orchestral].filter((x): x is string => !!x && !has.has(x));
  if (options.length === 0) return [...active];
  return capMelodic([...active, rng.pick(options)], l);
}

/** Every track plays somewhere: an unused part joins the choruses (where it fits under the cap), else the bridge. */
function everyTrackPlays(planned: SegmentActivity[], l: PopLanes): SegmentActivity[] {
  let out = planned;
  const all = [l.pad, ...l.harmony, l.pluck, l.lead, l.strings, l.brass, l.orchestral].filter((x): x is string => !!x);
  for (const lane of all) {
    if (out.some((s) => s.activeLanes.includes(lane))) continue;
    for (const type of ['chorus', 'bridge', 'preChorus', 'verse']) {
      const next = out.map((s) => (segmentType(s.segmentName) === type ? { ...s, activeLanes: [...s.activeLanes, lane] } : s));
      if (next.some((s) => segmentType(s.segmentName) === type)) {
        out = next;
        break;
      }
    }
  }
  return out;
}

/** Every section's parts under the pop rules. */
export function popParts(rng: Rng, segments: readonly SegmentActivity[], lanes: PopLanes): SegmentActivity[] {
  if (lanes.harmony.length === 0) throw new Error('pop parts: the song has no harmony instrument (guitar or piano)');
  const byType = new Map<string, string[]>();
  for (const type of new Set(segments.map((s) => segmentType(s.segmentName)))) byType.set(type, partsFor(rng.fork(type), type, lanes));
  // The chorus is bigger than the verse: the verse gives up its extra parts (the pluck, then the pad) until it is.
  const chorus = byType.get('chorus');
  let verse = byType.get('verse');
  if (verse && chorus) {
    for (const extra of [lanes.pluck, lanes.pad]) {
      if (extra && verse.length >= chorus.length) verse = verse.filter((p) => p !== extra);
    }
    // A song with an orchestral track (the children's) keeps its answers in the verse: the chorus grows instead, with
    // the strings or the second harmony instrument.
    if (lanes.orchestral) {
      const more = [lanes.strings, ...lanes.harmony].filter((x): x is string => !!x && !chorus.includes(x));
      while (verse.length >= chorus.length && more.length > 0) chorus.push(more.shift()!);
    }
    if (verse.length >= chorus.length) throw new Error(`pop parts: the chorus (${chorus.join(', ')}) is not bigger than the verse (${verse.join(', ')})`);
    byType.set('verse', verse);
  }
  const lastChorus = segments.map((s) => segmentType(s.segmentName)).lastIndexOf('chorus');
  const choruses = segments.filter((s) => segmentType(s.segmentName) === 'chorus').length;
  const planned = segments.map((seg, i) => {
    const type = segmentType(seg.segmentName);
    const parts = byType.get(type)!;
    const active = i === lastChorus && choruses > 1 ? biggerLastChorus(rng.fork('lastChorus'), parts, lanes) : parts;
    return { ...seg, activeLanes: [...active], loopActive: false };
  });
  const out = everyTrackPlays(planned, lanes);
  // A finger-picked guitar alone sounds thin: the pad joins it wherever it plays (no draw, so nothing else moves).
  const under = lanes.padUnder;
  if (!under) return out;
  const pad = lanes.pad;
  if (!pad) throw new Error('pop parts: the pad plays under the guitar, but the song has no pad');
  return out.map((s) => (s.activeLanes.includes(under) && !s.activeLanes.includes(pad) ? { ...s, activeLanes: [...s.activeLanes, pad] } : s));
}
