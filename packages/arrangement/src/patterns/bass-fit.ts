// A bass that fits the drums (EDM, owner 2026-12-02: "make sure that the chosen drum and bass pattern work with each
// other"; docs/71-edm-club.md). The bass of a recipe's listed section types is drawn from one pool, the genre's library
// lines and the recipe's club lines, keeping only the lines that sit with the section's kick:
//   - over a four-on-the-floor kick the bass leaves the kicks alone (its notes off the beat; the bar's downbeat may
//     land with the kick), as a club bass ducks under the kick;
//   - over a broken kick (garage, half time) the bass either locks to the kick (a note on nearly every kick, nearly
//     every note on one) or stays clear of it.
// A section without drums takes only the recipe's lines (held notes under EDM's sung chorus).

import type { Rng, ScaleMode } from '@casperaki/music-theory';
import type { ClubBassLine } from '@casperaki/song-schema';

import { authoredBassStylesFor, BASS_BEATS_PER_LEGACY_BAR, chordRelativeSelection, type BassHit } from './bass-bank.js';
import { select808BassPattern, selectCenteredBankPattern, selectEdmSimpleBassPattern, type RealBassSelection } from './bass-generators.js';
import type { FamilyPattern } from './types.js';

const KICK_MIDI: ReadonlySet<number> = new Set([35, 36]);
/** Lines are compared over two bars. */
const CYCLE_BEATS = 8;
/** At most this share of a line's notes may land on a kick (not counting the bar's downbeat). */
const MAX_CLASH_SHARE = 0.15;
/** A locked line: a note on at least this share of the kicks, and at least this share of its notes on a kick. */
const LOCK_KICK_SHARE = 0.8;
const LOCK_NOTE_SHARE = 0.7;
/** The club lines sit around C2 (G1 to F#2), as the 808 line does. */
const CLUB_ROOT_OCTAVE = 2;

const round = (b: number) => Math.round(b * 8) / 8;

/** The kicks of the first two bars, in beats (0 to 8). */
export function kickBeats(drums: FamilyPattern): number[] {
  const out = new Set<number>();
  drums.bars.slice(0, 2).forEach((bar, b) => {
    for (const [key, events] of Object.entries(bar.notes)) {
      if ((events ?? []).some((e) => e.type === 'note' && typeof e.note === 'number' && KICK_MIDI.has(e.note))) out.add(round(b * 4 + Number.parseFloat(key)));
    }
  });
  return [...out].sort((a, b) => a - b);
}

/** Where a bass line's notes start, in beats over two bars. */
export function bassOnsets(sel: RealBassSelection): number[] {
  const starts =
    sel.mode === 'chordRelative'
      ? sel.pattern.filter(([pos]) => pos >= 0).map(([pos]) => pos)
      : sel.events.map((e) => e.bar * BASS_BEATS_PER_LEGACY_BAR + e.beat);
  const cycle = sel.patternBars * BASS_BEATS_PER_LEGACY_BAR;
  const out = new Set<number>();
  for (const s of starts) for (let o = 0; o < CYCLE_BEATS; o += cycle) if (s + o < CYCLE_BEATS) out.add(round(s + o));
  return [...out].sort((a, b) => a - b);
}

/** Whether a bass line sits with these kicks (see the file header). */
export function fitsKick(onsets: readonly number[], kicks: readonly number[]): boolean {
  if (onsets.length === 0) return false;
  const kickSet = new Set(kicks);
  const clashes = onsets.filter((o) => o % BASS_BEATS_PER_LEGACY_BAR !== 0 && kickSet.has(o)).length;
  const clear = clashes <= MAX_CLASH_SHARE * onsets.length;
  const fourOnTheFloor = Array.from({ length: CYCLE_BEATS }, (_, b) => b).every((b) => kickSet.has(b));
  if (fourOnTheFloor) return clear;
  const onsetSet = new Set(onsets);
  const locked =
    kicks.length > 0 &&
    kicks.filter((k) => onsetSet.has(k)).length >= LOCK_KICK_SHARE * kicks.length &&
    onsets.filter((o) => kickSet.has(o)).length >= LOCK_NOTE_SHARE * onsets.length;
  return clear || locked;
}

function clubPattern(hits: readonly BassHit[], name: string): RealBassSelection {
  return { mode: 'chordRelative', styleName: `club-${name}`, patternIndex: -1, pattern: Object.freeze(hits.map((h) => Object.freeze([...h]) as BassHit)), patternBars: 2, rootMidiOctave: CLUB_ROOT_OCTAVE };
}

const beats = Array.from({ length: CYCLE_BEATS }, (_, b) => b);

/** A club line over two bars. 'kickLocked' and 'gaps' are written from the drums. */
export function clubBassLine(line: ClubBassLine, drums: FamilyPattern | undefined): RealBassSelection {
  switch (line) {
    case 'offbeat':
      return clubPattern(beats.map((b) => [b + 0.5, 0.45, 0]), line);
    case 'rolling':
      return clubPattern(beats.flatMap((b) => [[b + 0.25, 0.22, 0], [b + 0.5, 0.22, 0], [b + 0.75, 0.22, 0]] as BassHit[]), line);
    case 'octaves':
      return clubPattern(beats.map((b) => [b + 0.5, 0.45, b % 2 === 1 ? 12 : 0]), line);
    case 'held':
      return clubPattern([[0, 4, 0], [4, 4, 0]], line);
    case 'kickLocked': {
      if (!drums) throw new Error('clubBassLine: a kick-locked bass needs drums');
      return { ...select808BassPattern(drums), styleName: 'club-kickLocked' };
    }
    case 'gaps': {
      if (!drums) throw new Error('clubBassLine: a bass in the kick gaps needs drums');
      const kicks = new Set(kickBeats(drums));
      const free = beats.flatMap((b) => [b, b + 0.5]).filter((p) => !kicks.has(p) && !kicks.has(p + 0.25) && !kicks.has(p - 0.25));
      if (free.length === 0) throw new Error('clubBassLine: the kick leaves no gap for the bass');
      return clubPattern(free.map((p) => [p, 0.4, 0]), line);
    }
  }
}

/** The genre's library bass lines (one drawn from each of its styles) and the recipe's club lines for this section
 *  type, kept when they sit with the drums; one drawn. Throws when none fits. */
export function selectFittingBass(
  rng: Rng,
  genre: string,
  scale: ScaleMode,
  clubLines: readonly ClubBassLine[],
  drums: FamilyPattern | undefined,
): RealBassSelection {
  const club = clubLines.map((line) => clubBassLine(line, drums));
  if (!drums) {
    if (club.length === 0) throw new Error('selectFittingBass: a section without drums needs the recipe\'s own bass lines');
    return rng.fork('club').pick(club);
  }
  const library: RealBassSelection[] = [];
  if (genre === 'edm') {
    library.push(selectEdmSimpleBassPattern(rng.fork('edmSimple')), selectCenteredBankPattern(rng.fork('edmComplex'), 'edmComplex', scale));
  }
  for (const style of authoredBassStylesFor(genre)) library.push({ mode: 'chordRelative', ...chordRelativeSelection(rng.fork(style.styleName), style.styleName, style.patterns) });
  const kicks = kickBeats(drums);
  const fitting = [...library, ...club].filter((sel) => fitsKick(bassOnsets(sel), kicks));
  if (fitting.length === 0) throw new Error(`selectFittingBass: no ${genre} bass line fits the kick at ${kicks.join(', ')}`);
  return rng.fork('pick').pick(fitting);
}
