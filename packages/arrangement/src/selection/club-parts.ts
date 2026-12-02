// EDM's instrument picker (owner 2026-12-02: "the goal is to make sure every song sounds good so the instrument picker
// (which instruments, which combinations, which get doubled) and making the patterns work with each other is key";
// "look at the rules that are there. They're a starting point but you should come up with your own"; docs/71).
//
// The legacy EDM rules rolled a roster (piano, leads, pop strings), played every rostered part in the chorus and a
// random handful elsewhere. These rules give each part a role instead, so the parts fit together:
//   - drums and bass; one sustained chord part (the pad, or the keys); one rhythm part (the pluck, or the keys when
//     there is no pluck: club-lines.ts gives it the stabs); the lead only in the drop (and sometimes the build).
//   - Never the pad and the keys holding chords together under a pluck (three chord parts muddy the mids): the keys
//     join the pad only as the rhythm part, when the pluck is out.
//   - Energy climbs through the song: the intro and break are chords alone, the verse adds drums, bass and one or two
//     parts, the build the pad, the sung chorus drops the drums for the voice, the drop has the most, the last drop
//     one more than the others.
// One draw per section type, so repeated sections play the same parts (the last drop aside).

import type { Rng } from '@casperaki/music-theory';

import type { SegmentActivity } from './types.js';
import { segmentType } from '../arrangement-polish/segment-type.js';

export interface ClubLanes {
  readonly drums: string;
  readonly bass: string;
  readonly pad: string;
  readonly pluck: string;
  readonly lead: string;
  /** The keys, when the song has them. */
  readonly keys?: string;
  /** A second lead, when the song has one: it layers the first in the drop. */
  readonly lead2?: string;
}

const chance = (rng: Rng, p: number) => rng.next() < p;

/** One section type's parts. `dj`: the extended club mix's DJ intro and outro (drums and bass to mix in and out of). */
function partsFor(rng: Rng, type: string, l: ClubLanes, dj: boolean): string[] {
  const parts = new Set<string>();
  const add = (...lanes: (string | undefined)[]) => lanes.forEach((x) => x && parts.add(x));
  // The chord part for sections built on chords alone: the pad, or the keys when the song has them (half the songs).
  const chords = () => (l.keys && chance(rng, 0.5) ? l.keys : l.pad);
  if (dj && (type === 'intro' || type === 'outro')) {
    // Casperaki Dance – Extended (docs/72): the beat and the bass, now and then the pluck, no chords; a DJ mixes here.
    add(l.drums, l.bass);
    if (chance(rng, 0.3)) add(l.pluck);
    return [...parts];
  }
  switch (type) {
    case 'intro': {
      add(chords());
      if (chance(rng, 0.4)) add(l.pluck);
      // A DJ intro now and then: the beat under the chords, no bass yet.
      if (chance(rng, 0.25)) add(l.drums);
      break;
    }
    case 'verse': {
      add(l.drums, l.bass);
      // The rhythm part: mostly the pluck, else the keys.
      const rhythm = l.keys && chance(rng, 0.3) ? l.keys : l.pluck;
      add(rhythm);
      // A pad underneath in some songs (never with the keys and the pluck together: the keys are the rhythm here).
      if (chance(rng, 0.4)) add(l.pad);
      break;
    }
    case 'preChorus': {
      add(l.drums, l.bass, l.pad);
      add(l.keys && chance(rng, 0.3) ? l.keys : l.pluck);
      if (chance(rng, 0.25)) add(l.lead);
      break;
    }
    case 'chorus': {
      // The sung chorus: chords and the voice, no drums.
      const c = chords();
      add(c);
      if (chance(rng, 0.75)) add(l.bass);
      if (chance(rng, 0.3)) add(l.pluck);
      // The keys as a rhythm part over the pad, when the pluck is out.
      else if (l.keys && c === l.pad && chance(rng, 0.3)) add(l.keys);
      break;
    }
    case 'bridge': {
      // The drop.
      add(l.drums, l.bass, l.lead);
      const pluck = chance(rng, 0.8);
      if (pluck) add(l.pluck);
      const pad = chance(rng, 0.5);
      if (pad) add(l.pad);
      if (l.keys && !(pluck && pad) && chance(rng, 0.4)) add(l.keys);
      if (l.lead2 && chance(rng, 0.6)) add(l.lead2);
      break;
    }
    case 'break': {
      add(chords());
      if (chance(rng, 0.4)) add(l.pluck);
      break;
    }
    case 'outro': {
      add(chords());
      if (chance(rng, 0.5)) {
        add(l.drums);
        if (chance(rng, 0.5)) add(l.bass);
      }
      if (chance(rng, 0.3)) add(l.pluck);
      break;
    }
    default:
      throw new Error(`club parts: no rule for the section type "${type}"`);
  }
  return [...parts];
}

/** The last drop gets one part the other drops lack (the pad, the second lead, or the keys where they fit). */
function biggerLastDrop(rng: Rng, active: readonly string[], l: ClubLanes): string[] {
  const has = new Set(active);
  // Never the pad, the keys and the pluck all at once (three chord parts muddy the mids).
  const muddy = (lane: string) => [l.pad, l.keys, l.pluck].filter((x) => x && (x === lane || has.has(x))).length === 3;
  const options = [l.pad, l.lead2, l.pluck, l.keys].filter((x): x is string => !!x && !has.has(x) && !muddy(x));
  return options.length === 0 ? [...active] : [...active, rng.pick(options)];
}

/** Every track plays somewhere: an unused second lead layers the last drop; an unused pluck takes the drops' rhythm
 *  part; unused keys take the chords of the intro, break and outro from the pad (a track nobody hears is a track the
 *  song should not have). */
function everyTrackPlays(planned: SegmentActivity[], l: ClubLanes): SegmentActivity[] {
  const used = () => new Set(planned.flatMap((s) => s.activeLanes));
  let out = planned;
  if (l.lead2 && !used().has(l.lead2)) {
    const last = out.map((s) => segmentType(s.segmentName)).lastIndexOf('bridge');
    if (last < 0) throw new Error('club parts: the song has no drop for its second lead');
    out = out.map((s, i) => (i === last ? { ...s, activeLanes: [...s.activeLanes, l.lead2!] } : s));
  }
  if (!used().has(l.pluck)) {
    // The pluck takes the rhythm part of the drops (the keys leave a drop that has the pad: three chord parts muddy it).
    out = out.map((s) =>
      segmentType(s.segmentName) === 'bridge'
        ? { ...s, activeLanes: [...s.activeLanes.filter((x) => !(x === l.keys && s.activeLanes.includes(l.pad))), l.pluck] }
        : s,
    );
  }
  if (l.keys && !used().has(l.keys)) {
    const swap = (s: SegmentActivity) =>
      /^(intro|break|outro)$/.test(segmentType(s.segmentName)) && s.activeLanes.includes(l.pad)
        ? { ...s, activeLanes: s.activeLanes.map((x) => (x === l.pad ? l.keys! : x)) }
        : s;
    out = out.map(swap);
    if (!new Set(out.flatMap((s) => s.activeLanes)).has(l.keys)) {
      // No chord section had the pad: the keys join the verse as its rhythm part when the pluck is out, else the drop.
      const target = out.findIndex((s) => segmentType(s.segmentName) === 'verse' && !s.activeLanes.includes(l.pluck));
      const at = target >= 0 ? segmentType(out[target]!.segmentName) : 'bridge';
      out = out.map((s) => (segmentType(s.segmentName) === at && !(s.activeLanes.includes(l.pad) && s.activeLanes.includes(l.pluck)) ? { ...s, activeLanes: [...s.activeLanes, l.keys!] } : s));
    }
  }
  return out;
}

/** Every section's parts under the club rules. */
export function clubParts(rng: Rng, segments: readonly SegmentActivity[], lanes: ClubLanes, dj = false): SegmentActivity[] {
  return everyTrackPlays(planParts(rng, segments, lanes, dj), lanes);
}

function planParts(rng: Rng, segments: readonly SegmentActivity[], lanes: ClubLanes, dj: boolean): SegmentActivity[] {
  const byType = new Map<string, string[]>();
  const lastDrop = segments.map((s) => segmentType(s.segmentName)).lastIndexOf('bridge');
  const drops = segments.filter((s) => segmentType(s.segmentName) === 'bridge').length;
  return segments.map((seg, i) => {
    const type = segmentType(seg.segmentName);
    let parts = byType.get(type);
    if (!parts) {
      parts = partsFor(rng.fork(type), type, lanes, dj);
      byType.set(type, parts);
    }
    const active = i === lastDrop && drops > 1 ? biggerLastDrop(rng.fork('lastDrop'), parts, lanes) : parts;
    return { ...seg, activeLanes: [...active], loopActive: false };
  });
}
