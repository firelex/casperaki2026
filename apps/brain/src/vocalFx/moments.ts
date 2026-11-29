// Add vocal FX: choosing the moments on the sung lead melody (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §4).
// Pure: the moments the melody itself suggests, and the choice of at most 10 moments with the best 6 ticked, plus
// their copies into the other sections of the same type (owner 2026-11-29). The sung lines and the check of a moment
// against the melody are in @casperaki/song-schema/vocal-fx-moments (the web app's Add vocal effect menu uses them
// too), re-exported here.

import { segmentType, type VocalFxRejection } from '@casperaki/arrangement';
import type { VocalFxEffect } from '@casperaki/song-schema';
import {
  clashWith,
  echoWordsThatFit,
  fitsMelody,
  gapAfter,
  lineWords,
  MAX_ECHO_WORDS,
  momentWords,
  sameTypeMatches,
  sameTypeSections,
  sungLength,
  tapeStopWordFits,
  THROW_GAP_BEATS,
  type Candidate,
  type FixedMoment,
  type Line,
  type Word,
} from '@casperaki/song-schema/vocal-fx-moments';
import type { Song } from '@casperaki/song-schema';

export * from '@casperaki/song-schema/vocal-fx-moments';

const EPS = 1e-6;

/** At most this many suggestions of one effect, and this many of them ticked (variety: owner 2026-11-29). */
export const MAX_PER_EFFECT = 3;
export const MAX_ON_PER_EFFECT = 2;

/** Ranking weights of the melody moments (builder's call, to be tuned by ear). A chorus's first word gets a reverse
 *  swell or a lead-in stutter, the two taking turns over the choruses; either outranks a line end's effect. */
export const ENTRY_STRENGTH = 2.5;
export const ENTRY_SECOND_STRENGTH = 2.25;
/** A lead-in stutter on another section's first word. */
const SECTION_STUTTER_STRENGTH = 1.25;
/** A line end's effect. On a line end where an echo fits, the echo has the turn (the owner asked for echoes,
 *  coordinator's ruling 2026-11-29). Elsewhere a delay throw, a reverb throw and a tape stop take turns over the line
 *  ends with a gap (LINE_END_EFFECTS, in song order). The one whose turn it is ranks by the gap, the others
 *  LINE_END_OTHER lower. */
export const LINE_END_EFFECTS: readonly VocalFxEffect[] = ['delayThrow', 'reverbThrow', 'tapeStop'];
const LINE_END_OTHER = 0.25;
const throwStrength = (gapBeats: number) => Math.min(gapBeats, 4) / 2;

export const MAX_SUGGESTIONS = 10;
export const MAX_ON = 6;

/** The moments the melody suggests (spec §4 and the add-on's "Who suggests what"; no hard tune or word stutter since
 *  owner 2026-11-29, RETIRED_EFFECTS): line ends before a gap (a delay throw, an echo of as many words as fit, a reverb throw, a tape stop, taking
 *  turns); a chorus's first word after another section (a reverse swell or a lead-in stutter, taking turns over the
 *  choruses), another section's first word (lead-in stutter).
 *  Not checked here against what the service needs, except to choose among a line's words: chooseMoments runs
 *  fitsMelody on every candidate. */
export function melodyCandidates(song: Song, lines: readonly Line[]): Candidate[] {
  const out: Candidate[] = [];
  const add = (line: Line, w: Word, effect: VocalFxEffect, strength: number, reason: string, extra: Partial<Candidate> = {}) =>
    out.push({ segment: line.segment, line: line.index, firstNote: w.firstNote, lastNote: w.lastNote, effect, reason, source: 'melody', strength, ...extra });
  const order = song.songStructure.map((s) => s.name);
  let lineEnds = 0;
  let choruses = 0;
  for (const line of lines) {
    const words = lineWords(line);
    const lastWord = words.at(-1)!;
    const after = gapAfter(line, lines, line.notes.length - 1);
    if (after >= THROW_GAP_BEATS - EPS) {
      const probe: Candidate = { segment: line.segment, line: line.index, firstNote: lastWord.firstNote, lastNote: lastWord.lastNote, effect: 'echo', reason: '', source: 'melody', strength: 0, echoWords: MAX_ECHO_WORDS };
      const fit = echoWordsThatFit(probe, lines, song.bpm);
      let turn: VocalFxEffect = 'echo';
      if (fit === 0) {
        turn = LINE_END_EFFECTS[lineEnds % LINE_END_EFFECTS.length]!;
        lineEnds++;
      }
      const strength = (e: VocalFxEffect) => throwStrength(after) - (e === turn ? 0 : LINE_END_OTHER);
      const space = `The line ends with ${after} beats of space after it.`;
      add(line, lastWord, 'delayThrow', strength('delayThrow'), space);
      if (fit > 0) add(line, lastWord, 'echo', strength('echo'), `${space} An echo answers its last ${fit === 1 ? 'word' : `${fit} words`}.`, { echoWords: MAX_ECHO_WORDS });
      add(line, lastWord, 'reverbThrow', strength('reverbThrow'), space);
      if (tapeStopWordFits(sungLength(line, lastWord), song.bpm)) add(line, lastWord, 'tapeStop', strength('tapeStop'), space);
    }

    const sectionIndex = order.indexOf(line.segment);
    const chorus = segmentType(line.segment) === 'chorus';
    if (line.index === 0 && chorus && sectionIndex > 0) {
      const swellFirst = choruses % 2 === 0;
      choruses++;
      add(line, words[0]!, 'reverseSwell', swellFirst ? ENTRY_STRENGTH : ENTRY_SECOND_STRENGTH, 'The first word of a chorus.');
      add(line, words[0]!, 'stutter', swellFirst ? ENTRY_SECOND_STRENGTH : ENTRY_STRENGTH, 'The first word of a chorus.');
    } else if (line.index === 0) {
      add(line, words[0]!, 'stutter', SECTION_STUTTER_STRENGTH, 'The first word of a section.');
    }
  }
  return out;
}

/** An entry effect: a reverse swell or a lead-in stutter into a chorus's first word. It ranks in a tier of its own,
 *  ahead of every other moment, so a line end of the section before yields to it (review ruling 2026-11-29). */
export const isEntry = (c: Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'effect'>): boolean =>
  (c.effect === 'reverseSwell' || c.effect === 'stutter') && c.line === 0 && c.firstNote === 0 && segmentType(c.segment) === 'chorus';

/** Entry effects first (isEntry: the model's, then the melody's by strength), then lyric cues (in the model's order),
 *  then melody moments by strength; within each tier, spread across the sections (round robin, sections in order of
 *  their best moment). */
function rank(cands: readonly Candidate[]): Candidate[] {
  const spread = (tier: Candidate[]) => {
    const queues = new Map<string, Candidate[]>();
    for (const c of tier) (queues.get(c.segment) ?? queues.set(c.segment, []).get(c.segment)!).push(c);
    const out: Candidate[] = [];
    for (let round = 0; out.length < tier.length; round++) for (const q of queues.values()) if (q[round]) out.push(q[round]!);
    return out;
  };
  const entries = [...cands.filter((c) => isEntry(c) && c.source === 'lyrics'), ...cands.filter((c) => isEntry(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength)];
  const lyrics = cands.filter((c) => !isEntry(c) && c.source === 'lyrics');
  const melody = cands.filter((c) => !isEntry(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength);
  return [...spread(entries), ...spread(lyrics), ...spread(melody)];
}

/** Why a candidate is dropped when the person rejected the same effect on the same words in that section. */
export const REJECTED_BEFORE = 'you rejected this before';

/**
 * The moments to suggest: every candidate checked against the melody (fitsMelody) and against the effects the person
 * rejected (`rejected`: the same section, effect and words, an echo's words being the most of them that fit), then
 * taken in rank order (entry effects, lyric cues, then strength, spread across sections) after the moments kept from
 * an earlier run (`fixed`: already chosen and ticked, not checked again), dropping one on a line that already has an
 * effect, one past MAX_PER_EFFECT of its effect, one that overlaps another (replace effects of a section also keep
 * MIN_REPLACE_GAP_SEC apart), and all after the 10th, the kept ones counting in every rule. The first 6 are ticked
 * (`on`, tickMoments, the kept ones first). `chosen` holds the new moments in song order, each with its `rank` (0
 * first, after the kept ones) and its line's `position` (tickMoments); `kept` names the kept ones with their positions;
 * `dropped` names why each was left out.
 */
export function chooseMoments(
  cands: readonly Candidate[],
  lines: readonly Line[],
  bpm: number,
  opts: { readonly fixed?: readonly FixedMoment[]; readonly rejected?: readonly VocalFxRejection[] } = {},
): {
  chosen: (Candidate & { on: boolean; rank: number; position: number })[];
  dropped: { c: Candidate; why: string }[];
  kept: { id: string; effect: VocalFxEffect; position: number }[];
} {
  if (!(bpm > 0)) throw new Error(`chooseMoments: the tempo must be positive, got ${bpm}`);
  const fixed = opts.fixed ?? [];
  const rejected = opts.rejected ?? [];
  const dropped: { c: Candidate; why: string }[] = [];
  const fitting: Candidate[] = [];
  for (const c of cands) {
    const why = fitsMelody(c, lines, bpm);
    if (why !== null) {
      dropped.push({ c, why });
      continue;
    }
    // an echo copies the most of its words that fit (its echoWords is the most it may copy)
    const fitted = c.effect === 'echo' ? { ...c, echoWords: echoWordsThatFit(c, lines, bpm) } : c;
    const words = momentWords(fitted, lines);
    if (rejected.some((r) => r.segment === c.segment && r.effect === c.effect && r.words === words)) dropped.push({ c: fitted, why: REJECTED_BEFORE });
    else fitting.push(fitted);
  }
  const isFixed = new Set<Candidate>(fixed);
  const kept: Candidate[] = [...fixed];
  for (const c of rank(fitting)) {
    if (kept.length >= MAX_SUGGESTIONS) {
      dropped.push({ c, why: `at most ${MAX_SUGGESTIONS} effects are suggested per song` });
      continue;
    }
    const same = kept.find((k) => k.segment === c.segment && k.line === c.line);
    if (same) {
      dropped.push({ c, why: isFixed.has(same) ? 'an effect you kept is on this line' : 'another effect on this line ranks higher' });
      continue;
    }
    if (kept.filter((k) => k.effect === c.effect).length >= MAX_PER_EFFECT) {
      dropped.push({ c, why: `at most ${MAX_PER_EFFECT} ${c.effect} effects are suggested per song` });
      continue;
    }
    // in song time, across section boundaries; replace pairs split the same take only within a section
    const clash = clashWith(c, kept, lines, bpm);
    if (clash) {
      // a line end that clashes with an entry effect yields to it; the line's other effects are still tried (they come
      // later in the rank order)
      const which = isFixed.has(clash) ? ', which you kept' : isEntry(clash) ? ', which leads into the chorus' : '';
      dropped.push({ c, why: `too close to the ${clash.effect} on "${momentWords(clash, lines)}"${which}` });
      continue;
    }
    kept.push(c);
  }
  const position = (c: Candidate) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
  const on = tickMoments(kept, position, new Set(fixed));
  const chosen = kept
    .map((c, rank) => ({ c, rank }))
    .filter(({ c }) => !isFixed.has(c))
    .map(({ c, rank }) => ({ ...c, on: on.has(c), rank, position: position(c) }))
    .sort((a, b) => a.position - b.position || a.firstNote - b.firstNote);
  return { chosen, dropped, kept: fixed.map((f) => ({ id: f.id, effect: f.effect, position: position(f) })) };
}

/**
 * The moments ticked by default: `already` (ticked before), then the others in rank order (`ranked`, best first) up to
 * MAX_ON, skipping one whose line is next to a ticked one's and one whose effect already has MAX_ON_PER_EFFECT ticked.
 * `positionOf` is a moment's line's index among the song's sung lines in song order, so a section's last line and the
 * next section's first line are next to each other too.
 */
export function tickMoments<T extends { readonly effect: VocalFxEffect }>(ranked: readonly T[], positionOf: (m: T) => number, already: ReadonlySet<T> = new Set()): Set<T> {
  const on = new Set<T>(already);
  for (const m of ranked) {
    if (on.size >= MAX_ON) break;
    if (on.has(m)) continue;
    const at = positionOf(m);
    if (!(at >= 0)) throw new Error(`tickMoments: a moment has no line position (${at})`);
    if ([...on].some((t) => Math.abs(positionOf(t) - at) === 1)) continue;
    if ([...on].filter((t) => t.effect === m.effect).length >= MAX_ON_PER_EFFECT) continue;
    on.add(m);
  }
  return on;
}

/** Why an echo of exactly its `echoWords` words does not fit the gap after its line, or null (a copy or a placed echo
 *  keeps the words it was asked for: fewer would be other words). */
function exactEchoRefusal(c: Candidate, lines: readonly Line[], bpm: number): string | null {
  if (c.effect !== 'echo') return null;
  const want = c.echoWords!;
  const fit = echoWordsThatFit(c, lines, bpm);
  return fit >= want ? null : `only ${fit} of the echo's ${want} words fit the gap after the line`;
}

/** Why a moment is refused by the overlap and spacing rules against `others`, or null. */
function clashRefusal(c: Candidate, others: readonly Candidate[], lines: readonly Line[], bpm: number, kept: ReadonlySet<Candidate>): string | null {
  const clash = clashWith(c, others, lines, bpm);
  if (clash === undefined) return null;
  return `too close to the ${clash.effect} on "${momentWords(clash, lines)}"${kept.has(clash) ? ', which is already in the song' : ''}`;
}

/** A chosen moment's copy into another section of its type (copyMoments): `copyOf` is the chosen moment's index. */
export type MomentCopy = Candidate & { on: boolean; rank: number; position: number; copyOf: number };

/**
 * The copies of the chosen moments into the other sections of the same section type (owner 2026-11-29: a suggested
 * effect is copied over, for separate approval): for each chosen moment, the same effect on the same words in every
 * other such section (sameTypeMatches, the rule of "Approve in every Chorus" too), where it fits the melody, an echo
 * keeps all its words, the person did not reject it there, and it overlaps nothing chosen, kept or copied before
 * (clashWith). A copy is ticked when its original is; it counts in no cap (the 10 suggestions, the 6 ticked, the 3
 * and 2 per effect, one per line). `lines` are the lines the run may use (its sections' takes play): a section with
 * none gets no copy. `skipped` names each copy left out and why.
 */
export function copyMoments(
  song: Pick<Song, 'songStructure'>,
  lines: readonly Line[],
  bpm: number,
  chosen: readonly (Candidate & { on: boolean; rank: number; position: number })[],
  opts: { readonly fixed?: readonly FixedMoment[]; readonly rejected?: readonly VocalFxRejection[] } = {},
): { copies: MomentCopy[]; skipped: { c: Candidate; segment: string; why: string }[] } {
  const fixed = opts.fixed ?? [];
  const rejected = opts.rejected ?? [];
  const isKept = new Set<Candidate>(fixed);
  const copies: MomentCopy[] = [];
  const skipped: { c: Candidate; segment: string; why: string }[] = [];
  const position = (c: Candidate) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
  chosen.forEach((origin, i) => {
    // a section whose type cannot be told ("Hook" with no stored type) has no sections of its type to copy into
    if (sameTypeSections(song, origin.segment) === undefined) return;
    const matches = sameTypeMatches(song, lines, origin, []);
    for (const m of matches) {
      const skip = (why: string) => skipped.push({ c: origin, segment: m.segment, why });
      if (!lines.some((l) => l.segment === m.segment)) {
        skip('nothing is sung there on a playing lead take');
        continue;
      }
      if ('why' in m) {
        skip(m.why);
        continue;
      }
      const c = m.candidate;
      const why = fitsMelody(c, lines, bpm) ?? exactEchoRefusal(c, lines, bpm);
      if (why !== null) {
        skip(why);
        continue;
      }
      const words = momentWords(c, lines);
      if (rejected.some((r) => r.segment === c.segment && r.effect === c.effect && r.words === words)) {
        skip(REJECTED_BEFORE);
        continue;
      }
      const clash = clashRefusal(c, [...fixed, ...chosen, ...copies], lines, bpm, isKept);
      if (clash !== null) {
        skip(clash);
        continue;
      }
      copies.push({ ...c, source: origin.source, on: origin.on, rank: origin.rank, position: position(c), copyOf: i });
    }
  });
  return { copies, skipped };
}

/**
 * The moments a person placed (the piano roll's Add vocal effect, Approve in every Chorus, an older effect approved and
 * rendered again): no caps apply (the person chose them), but each must fit the melody (fitsMelody; an echo keeps
 * exactly its words) and overlap nothing already in the song (`existing`: every vocal-fx artifact whose take plays,
 * any state) nor a placed one accepted before it (clashWith). `lines` are the lines of the sections whose lead take
 * plays: a moment elsewhere is refused. Each refused one comes with why.
 */
export function checkPlaced<T extends Candidate>(placed: readonly T[], lines: readonly Line[], bpm: number, existing: readonly FixedMoment[]): { accepted: T[]; refused: { c: T; why: string }[] } {
  if (!(bpm > 0)) throw new Error(`checkPlaced: the tempo must be positive, got ${bpm}`);
  const accepted: T[] = [];
  const refused: { c: T; why: string }[] = [];
  const isKept = new Set<Candidate>(existing);
  for (const c of placed) {
    if (!lines.some((l) => l.segment === c.segment)) {
      refused.push({ c, why: 'its lead take does not play (sing the section, or unmute its take)' });
      continue;
    }
    const why = fitsMelody(c, lines, bpm) ?? exactEchoRefusal(c, lines, bpm) ?? clashRefusal(c, [...existing, ...accepted], lines, bpm, isKept);
    if (why !== null) refused.push({ c, why });
    else accepted.push(c);
  }
  return { accepted, refused };
}
