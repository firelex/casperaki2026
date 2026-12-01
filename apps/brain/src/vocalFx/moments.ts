// Add vocal FX: choosing the moments on the sung lead melody (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §4).
// Pure: the moments the melody itself suggests, and the choice of at most 10 moments with the best 6 ticked, plus
// their copies into the other sections of the same type (owner 2026-11-29). Each chosen moment is a position with up to
// MAX_GROUP alternative effects on the same words (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md), of which
// the top-ranked one plays and the person may pick another. The sung lines and the check of a moment
// against the melody are in @casperaki/song-schema/vocal-fx-moments (the web app's Add vocal effect menu uses them
// too), re-exported here.

import { rejectionMatches, segmentType, type VocalFxRejection } from '@casperaki/arrangement';
import type { VocalFxEffect } from '@casperaki/song-schema';
import {
  beatRepeatWords,
  clashRefusal,
  clashWith,
  exactEchoRefusal,
  echoWordsThatFit,
  fitsMelody,
  gapAfter,
  lineWords,
  MAX_ECHO_WORDS,
  MIN_PITCH_CHANGES,
  momentWords,
  pitchChanges,
  sameLine,
  sameTypeMatches,
  sameTypeSections,
  sectionTypeOfSegment,
  sungLength,
  tapeStopWordFits,
  THROW_GAP_BEATS,
  RAP_EFFECTS,
  RAP_THROW_GAP_BEATS,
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
/** At most this many dropouts in a song (rap FX plan, Task R4: the one well-placed moment), suggested, kept, as an
 *  alternative or copied. */
export const MAX_DROPOUTS = 1;
/** Why a dropout past MAX_DROPOUTS is left out. */
export const ONE_DROPOUT = `at most ${MAX_DROPOUTS} dropout per song`;

/** Ranking weights of the melody moments (builder's call, to be tuned by ear). A chorus's first word gets a reverse
 *  swell or a lead-in stutter, the two taking turns over the choruses; either outranks a line end's effect. */
export const ENTRY_STRENGTH = 2.5;
export const ENTRY_SECOND_STRENGTH = 2.25;
/** A lead-in stutter on another section's first word. */
const SECTION_STUTTER_STRENGTH = 1.25;
/** A ping-pong stutter (Task P) is offered wherever a lead-in stutter is, ranked just this much below it. */
export const PING_PONG_BELOW = 0.01;
/** A line end's effect. On a line end where an echo fits, the echo has the turn (the owner asked for echoes,
 *  coordinator's ruling 2026-11-29). Elsewhere a delay throw, a reverb throw and a tape stop take turns over the line
 *  ends with a gap (LINE_END_EFFECTS, in song order). The one whose turn it is ranks by the gap, the others
 *  LINE_END_OTHER lower. */
export const LINE_END_EFFECTS: readonly VocalFxEffect[] = ['delayThrow', 'reverbThrow', 'tapeStop'];
const LINE_END_OTHER = 0.25;
const throwStrength = (gapBeats: number) => Math.min(gapBeats, 4) / 2;
/** Hard tune ranks by the line's pitch changes (each one a jump the listener hears). */
const tuneStrength = (changes: number) => changes / 2;

export const MAX_SUGGESTIONS = 10;
export const MAX_ON = 6;

/** At most this many effects are offered at one position: the top-ranked one and its alternatives (alternatives plan). */
export const MAX_GROUP = 3;
/** The effects a line end offers, in this order after its top-ranked one (alternatives plan, "Line-end group"). */
export const LINE_END_GROUP: readonly VocalFxEffect[] = ['delayThrow', 'syllableDelay', 'echo', 'reverbThrow', 'tapeStop'];
/** The effects an entry word offers (a line's first word, after a free beat), in this order after its top-ranked one:
 *  the ping-pong stutter (Task P) last, so it groups with the reverse swell and the lead-in stutter. */
export const ENTRY_GROUP: readonly VocalFxEffect[] = ['reverseSwell', 'stutter', 'pingPongStutter'];
/** The rap's own effects at a rap line's end (Task R3), first among its alternatives: the low double (on a section's
 *  last line), then the rhyme stack, then the line-end group's throws when those fit. A beat repeat, at the line end of
 *  a verse's last rap line (spotOf), comes after them. */
export const RAP_LINE_END_GROUP: readonly VocalFxEffect[] = ['lowDouble', 'rhymeStack'];
/** The order of a position's alternatives after its top-ranked effect: the reverb bloom (on title words, it is never
 *  cut by the line-end effects, fix round 1), then the rap's line-end effects, the line-end group, the beat repeat,
 *  then the entry group; any other effect after those, in rank order. */
const ALTERNATIVE_ORDER: readonly VocalFxEffect[] = ['reverbBloom', ...RAP_LINE_END_GROUP, ...LINE_END_GROUP, 'beatRepeat', ...ENTRY_GROUP];
/** A reverb bloom on the song's title words (builder's call, to be tuned by ear): above every line end's effect (at
 *  most 2), below the chorus entry effects. */
export const TITLE_STRENGTH = 2.1;
/** The rap's own effects (rap FX plan, Task R3; builder's call, to be tuned by ear). A rhyme stack on every rap line's
 *  last word: RHYME_STACK_STRENGTH on a couplet's second line (an odd line index: the rhyme lands there),
 *  RHYME_STACK_FIRST_LINE_STRENGTH on its first; both above a rap throw with under a beat of gap (at most 0.5), below a
 *  line end with real space. A low double on the last word of a section's last rap line, just above the rhyme stack
 *  there. A beat repeat over the last half bar of a verse's rap before a chorus or a pre-chorus, above both (the roll into
 *  it). */
export const RHYME_STACK_STRENGTH = 1.0;
export const RHYME_STACK_FIRST_LINE_STRENGTH = 0.6;
export const LOW_DOUBLE_STRENGTH = 1.1;
export const BEAT_REPEAT_STRENGTH = 1.5;
/** A dropout (Task R4) under the last word before a chorus: the well-placed moment. It ranks in a tier of its own,
 *  after the chorus entry effects and the language model's cues, before every other melody moment (rank), at a
 *  position of its own beside the word's vocal effects (spotOf); this strength orders the song's dropouts. Builder's
 *  call, to be tuned by ear. */
export const DROPOUT_STRENGTH = 2.2;
/** Why a dropout is suggested (its row's reason). */
export const DROPOUT_REASON = 'The last word before the chorus: the band drops out under it, so the chorus hits harder.';

/** A word as compared with the title: lower case, letters and digits only (punctuation ignored). */
const titleWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The title's words (titleWord), in order. Errors name a title with none. */
function titleWords(title: string): string[] {
  const words = title.split(/\s+/u).map(titleWord).filter((w) => w !== '');
  if (words.length === 0) throw new Error(`Add vocal FX: the song's title "${title}" has no words to find in the lyrics`);
  return words;
}

/** The moments the melody suggests (spec §4 and the add-on's "Who suggests what"; no word stutter since owner
 *  2026-11-29, RETIRED_EFFECTS): lines whose pitch changes at least MIN_PITCH_CHANGES times (hard tune, ranked by the
 *  changes; back since its WORLD rebuild); line ends before a gap (a delay throw, an echo of as many words as fit, a reverb throw, a tape stop, taking
 *  turns); a chorus's first word after another section (a reverse swell or a lead-in stutter, taking turns over the
 *  choruses), another section's first word (lead-in stutter); a ping-pong stutter wherever a lead-in stutter is, just
 *  below it (Task P); a syllable delay at a line end whose last word has two
 *  notes or more, and a reverb bloom on the song's `title` words (alternatives plan).
 *  Not checked here against what the service needs, except to choose among a line's words: chooseMoments runs
 *  fitsMelody on every candidate. */
export function melodyCandidates(song: Song, lines: readonly Line[], title: string): Candidate[] {
  const out: Candidate[] = [];
  const named = titleWords(title);
  // a rap line (rap FX plan, Task R2) is offered only the effects that need no pitch and no syllable notes
  const add = (line: Line, w: Word, effect: VocalFxEffect, strength: number, reason: string, extra: Partial<Candidate> = {}) => {
    if (line.rap !== undefined && !RAP_EFFECTS.includes(effect)) return;
    out.push({ segment: line.segment, line: line.index, firstNote: w.firstNote, lastNote: w.lastNote, effect, reason, source: 'melody', strength, ...extra, ...(line.rap !== undefined ? { rap: true as const } : {}) });
  };
  const order = song.songStructure.map((s) => s.name);
  // the turns of the line-end effects, the lead's and the rap's apart (a rap line end never moves the lead's turn)
  const turns = { lead: 0, rap: 0 };
  const nextTurn = (line: Line): VocalFxEffect => {
    const track = line.rap !== undefined ? 'rap' : 'lead';
    return LINE_END_EFFECTS[turns[track]++ % LINE_END_EFFECTS.length]!;
  };
  let choruses = 0;
  for (const line of lines) {
    const words = lineWords(line);
    const lastWord = words.at(-1)!;
    // a rapped word has no pitch: no hard tune
    const changes = line.rap !== undefined ? 0 : pitchChanges(line, 0, line.notes.length - 1);
    if (changes >= MIN_PITCH_CHANGES) add(line, { text: line.text, firstNote: 0, lastNote: line.notes.length - 1 }, 'hardTune', tuneStrength(changes), `The melody changes note ${changes} times in this line.`);
    const after = gapAfter(line, lines, line.notes.length - 1);
    // a rap line end with at least RAP_THROW_GAP_BEATS of gap but less than a beat takes only the delay and reverb
    // throws (coordinator's ruling: their tails ring on under the next rap line); the other line-end effects need a beat
    const rapThrowsOnly = line.rap !== undefined && after >= RAP_THROW_GAP_BEATS - EPS && after < THROW_GAP_BEATS - EPS;
    if (rapThrowsOnly) {
      const space = `The rap line ends with ${after} beats of space after it; the throw rings on under the next line.`;
      const turn = nextTurn(line);
      for (const e of ['delayThrow', 'reverbThrow'] as const) add(line, lastWord, e, throwStrength(after) - (e === turn ? 0 : LINE_END_OTHER), space);
    }
    if (after >= THROW_GAP_BEATS - EPS) {
      const probe: Candidate = { segment: line.segment, line: line.index, firstNote: lastWord.firstNote, lastNote: lastWord.lastNote, effect: 'echo', reason: '', source: 'melody', strength: 0, echoWords: MAX_ECHO_WORDS, ...(line.rap !== undefined ? { rap: true as const } : {}) };
      const fit = echoWordsThatFit(probe, lines, song.bpm);
      let turn: VocalFxEffect = 'echo';
      if (fit === 0) turn = nextTurn(line);
      const strength = (e: VocalFxEffect) => throwStrength(after) - (e === turn ? 0 : LINE_END_OTHER);
      const space = `The line ends with ${after} beats of space after it.`;
      add(line, lastWord, 'delayThrow', strength('delayThrow'), space);
      // the delay throw's echoes on the last word's last note alone, where the word has more than one (alternatives plan)
      if (lastWord.lastNote > lastWord.firstNote) add(line, { ...lastWord, firstNote: lastWord.lastNote }, 'syllableDelay', strength('syllableDelay'), `${space} Only the end of its last word echoes.`);
      if (fit > 0) add(line, lastWord, 'echo', strength('echo'), `${space} An echo answers its last ${fit === 1 ? 'word' : `${fit} words`}.`, { echoWords: MAX_ECHO_WORDS });
      add(line, lastWord, 'reverbThrow', strength('reverbThrow'), space);
      if (tapeStopWordFits(sungLength(line, lastWord), song.bpm)) add(line, lastWord, 'tapeStop', strength('tapeStop'), space);
    }

    // the title's words sung in this line (case and punctuation ignored, whole words; a title split over two lines is
    // not found)
    const texts = words.map((w) => titleWord(w.text));
    for (let i = 0; i + named.length <= words.length; i++) {
      if (named.every((t, k) => texts[i + k] === t)) add(line, { text: '', firstNote: words[i]!.firstNote, lastNote: words[i + named.length - 1]!.lastNote }, 'reverbBloom', TITLE_STRENGTH, 'These words are the song\'s title.');
    }

    // the rap's own effects (Task R3): a rhyme stack on every rap line's last word (the lines are rhyming couplets),
    // stronger on a couplet's second line; on a section's last rap line a low double, and a beat repeat over its last
    // half bar when the section is a verse followed by a chorus or a pre-chorus
    if (line.rap !== undefined) {
      add(line, lastWord, 'rhymeStack', line.index % 2 === 1 ? RHYME_STACK_STRENGTH : RHYME_STACK_FIRST_LINE_STRENGTH, line.index % 2 === 1 ? 'The rhyme that closes a couplet.' : 'The rhyme at the end of a rap line.');
      const lastRapLine = !lines.some((l) => l.rap !== undefined && l.segment === line.segment && l.index > line.index);
      if (lastRapLine) {
        add(line, lastWord, 'lowDouble', LOW_DOUBLE_STRENGTH, 'The last word of the rap in this section.');
        const roll = beatRepeatWords(line.segment, true, lines);
        // a verse's rap into a pre-chorus or a chorus (rulings round; the lines tell, as the rule of taste does)
        if (line.rap.rollsIntoChorus && roll !== undefined && roll.line === line.index) {
          add(line, { text: '', firstNote: roll.firstNote, lastNote: roll.lastNote }, 'beatRepeat', BEAT_REPEAT_STRENGTH, 'The rap rolls into the next part.');
        }
      }
    }

    const sectionIndex = order.indexOf(line.segment);
    const chorus = segmentType(line.segment) === 'chorus';
    if (line.index === 0 && chorus && sectionIndex > 0) {
      const swellFirst = choruses % 2 === 0;
      choruses++;
      add(line, words[0]!, 'reverseSwell', swellFirst ? ENTRY_STRENGTH : ENTRY_SECOND_STRENGTH, 'The first word of a chorus.');
      const stutter = swellFirst ? ENTRY_SECOND_STRENGTH : ENTRY_STRENGTH;
      add(line, words[0]!, 'stutter', stutter, 'The first word of a chorus.');
      add(line, words[0]!, 'pingPongStutter', stutter - PING_PONG_BELOW, 'The first word of a chorus.');
    } else if (line.index === 0) {
      add(line, words[0]!, 'stutter', SECTION_STUTTER_STRENGTH, 'The first word of a section.');
      add(line, words[0]!, 'pingPongStutter', SECTION_STUTTER_STRENGTH - PING_PONG_BELOW, 'The first word of a section.');
    }
  }
  // a dropout (Task R4) under the last word before each chorus: of the section's lines (sung and rapped), the one whose
  // last word the voice stops latest; whether it ends half a beat before the chorus is its rule (fitsMelody)
  for (const [i, section] of song.songStructure.entries()) {
    const next = song.songStructure[i + 1];
    if (next === undefined || sectionTypeOfSegment(song, next.name) !== 'chorus') continue;
    const here = lines.filter((l) => l.segment === section.name);
    if (here.length === 0) continue;
    const endOf = (l: Line) => l.sungEnds[l.notes.length - 1]!;
    const last = here.reduce((m, l) => (endOf(l) > endOf(m) + EPS || (Math.abs(endOf(l) - endOf(m)) <= EPS && l.notes.at(-1)!.start > m.notes.at(-1)!.start) ? l : m));
    add(last, lineWords(last).at(-1)!, 'dropout', DROPOUT_STRENGTH, DROPOUT_REASON);
  }
  return out;
}

/** An entry effect: a reverse swell, a lead-in or a ping-pong stutter into a chorus's first word. It ranks in a tier of its own,
 *  ahead of every other moment, so a line end of the section before yields to it (review ruling 2026-11-29). */
export const isEntry = (c: Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'effect'>): boolean =>
  (c.effect === 'reverseSwell' || c.effect === 'stutter' || c.effect === 'pingPongStutter') && c.line === 0 && c.firstNote === 0 && segmentType(c.segment) === 'chorus';

/** Entry effects first (isEntry: the model's, then the melody's by strength), then lyric cues (in the model's order:
 *  a dropout the model names among them), then the melody's dropouts (Task R4: the well-placed moment, by strength),
 *  then the other melody moments by strength; within each tier, spread across the sections (round robin, sections in
 *  order of their best moment). */
function rank(cands: readonly Candidate[]): Candidate[] {
  const spread = (tier: Candidate[]) => {
    const queues = new Map<string, Candidate[]>();
    for (const c of tier) (queues.get(c.segment) ?? queues.set(c.segment, []).get(c.segment)!).push(c);
    const out: Candidate[] = [];
    for (let round = 0; out.length < tier.length; round++) for (const q of queues.values()) if (q[round]) out.push(q[round]!);
    return out;
  };
  const entries = [...cands.filter((c) => isEntry(c) && c.source === 'lyrics'), ...cands.filter((c) => isEntry(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength)];
  const dropout = (c: Candidate) => c.effect === 'dropout';
  const lyrics = cands.filter((c) => !isEntry(c) && c.source === 'lyrics');
  const dropouts = cands.filter((c) => !isEntry(c) && dropout(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength);
  const melody = cands.filter((c) => !isEntry(c) && !dropout(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength);
  return [...spread(entries), ...spread(lyrics), ...spread(dropouts), ...spread(melody)];
}

/** Why a candidate is dropped when the person rejected the same effect on the same words in that section. */
export const REJECTED_BEFORE = 'you rejected this before';

/** Where a candidate's position is: its section, line and the notes of its words (a syllable delay's whole word; a
 *  reverb bloom whose words end on the line's last word, and a beat repeat, are at the line end, as the line-end
 *  effects are: fix round 1, Task R3).
 *  Two candidates with the same spot are alternatives at one position. */
function spotOf(c: Candidate, lines: readonly Line[]): string {
  // a dropout is on the band, not the voice: a position of its own, never an alternative of the word's vocal effects
  if (c.effect === 'dropout') return JSON.stringify([c.segment, c.rap === true, c.line, c.firstNote, c.lastNote, 'band']);
  let first = c.firstNote;
  const line = lines.find((l) => sameLine(l, c));
  if (!line) throw new Error(`Add vocal FX: a moment names ${c.segment} ${c.rap ? 'rap ' : ''}line ${c.line}, which is not a line of the song`);
  const wordOf = (note: number) => {
    const w = lineWords(line).find((x) => x.firstNote <= note && note <= x.lastNote);
    if (!w) throw new Error(`Add vocal FX: note ${note} of ${c.segment} line ${c.line} belongs to no word`);
    return w;
  };
  // a beat repeat (Task R3) runs to its line's end: it is at the line end, with the rap's line-end effects
  let last = c.lastNote;
  // a beat repeat rolls the line's end into the next part, whichever words it names (fix round 1): it is at the line
  // end
  if (c.effect === 'beatRepeat') last = line.notes.length - 1;
  if (c.effect === 'syllableDelay' || c.effect === 'beatRepeat' || (c.effect === 'reverbBloom' && c.lastNote === line.notes.length - 1)) first = wordOf(last).firstNote;
  return JSON.stringify([c.segment, c.rap === true, c.line, first, last]);
}

/** A chosen position: its top-ranked moment (ticked or not), its `rank` and line `position`, and its `alternatives`
 *  (other effects on the same words, in ALTERNATIVE_ORDER, never ticked). */
export type ChosenMoment = Candidate & { on: boolean; rank: number; position: number; alternatives: Candidate[] };

/**
 * The moments to suggest: every candidate checked against the melody (fitsMelody) and against the effects the person
 * rejected (`rejected`: the same section, effect and words, an echo's words being the most of them that fit), then
 * taken in rank order (entry effects, lyric cues, then strength, spread across sections) after the moments kept from
 * an earlier run (`fixed`: already chosen and ticked, not checked again), dropping one on a line that already has an
 * effect, one past MAX_PER_EFFECT of its effect, one that overlaps another (replace effects of a section also keep
 * MIN_REPLACE_GAP_SEC apart), and all after the 10th, the kept ones counting in every rule. Each one taken fixes a
 * position; the other candidates on the same words (spotOf) are its alternatives, up to MAX_GROUP effects there in
 * all, each effect once, in ALTERNATIVE_ORDER, leaving out one that overlaps an effect of another position (any of
 * its alternatives, or a kept one). The caps count positions, and MAX_PER_EFFECT the top-ranked effects only. The
 * first 6 positions are ticked (`on`, tickMoments, the kept ones first): their top-ranked effect plays. `chosen` holds
 * the new positions in song order, each with its `rank` (0 first, after the kept ones), its line's `position`
 * (tickMoments) and its alternatives; `kept` names the kept ones with their positions; `dropped` names why each
 * candidate was left out.
 */
export function chooseMoments(
  cands: readonly Candidate[],
  lines: readonly Line[],
  bpm: number,
  opts: { readonly fixed?: readonly FixedMoment[]; readonly rejected?: readonly VocalFxRejection[] } = {},
): {
  chosen: ChosenMoment[];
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
    if (rejected.some((r) => rejectionMatches(r, { segment: c.segment, effect: c.effect, words, rap: c.rap === true }))) dropped.push({ c: fitted, why: REJECTED_BEFORE });
    else fitting.push(fitted);
  }
  const ranked = rank(fitting);
  /** Why each ranked candidate is left out (an alternative taken later is taken off). */
  const left = new Map<Candidate, string>();
  const isFixed = new Set<Candidate>(fixed);
  const tooClose = (clash: Candidate) => {
    const which = isFixed.has(clash) ? ', which you kept' : isEntry(clash) ? ', which leads into the chorus' : '';
    return `too close to the ${clash.effect} on "${momentWords(clash, lines)}"${which}`;
  };
  const kept: Candidate[] = [...fixed];
  // the positions: their top-ranked moments
  for (const c of ranked) {
    if (kept.length >= MAX_SUGGESTIONS) {
      left.set(c, `at most ${MAX_SUGGESTIONS} effects are suggested per song`);
      continue;
    }
    // one effect per line on the voice; a dropout (on the band) is beside them, not one of them
    const same = kept.find((k) => k.segment === c.segment && k.line === c.line && (k.rap === true) === (c.rap === true) && (k.effect === 'dropout') === (c.effect === 'dropout'));
    if (same) {
      left.set(c, isFixed.has(same) ? 'an effect you kept is on this line' : 'another effect on this line ranks higher');
      continue;
    }
    if (c.effect === 'dropout' && kept.filter((k) => k.effect === 'dropout').length >= MAX_DROPOUTS) {
      left.set(c, ONE_DROPOUT);
      continue;
    }
    if (kept.filter((k) => k.effect === c.effect).length >= MAX_PER_EFFECT) {
      left.set(c, `at most ${MAX_PER_EFFECT} ${c.effect} effects are suggested per song`);
      continue;
    }
    // in song time, across section boundaries; replace pairs split the same take only within a section
    const clash = clashWith(c, kept, lines, bpm);
    if (clash) {
      // a line end that clashes with an entry effect yields to it; the line's other effects are still tried (they come
      // later in the rank order)
      left.set(c, tooClose(clash));
      continue;
    }
    kept.push(c);
  }
  // the alternatives of each new position, the best positions first
  const tops = kept.filter((c) => !isFixed.has(c));
  const groups = new Map<Candidate, Candidate[]>(tops.map((t) => [t, [t]]));
  const order = (c: Candidate) => {
    const i = ALTERNATIVE_ORDER.indexOf(c.effect);
    return i < 0 ? ALTERNATIVE_ORDER.length : i;
  };
  for (const top of tops) {
    const group = groups.get(top)!;
    const spot = spotOf(top, lines);
    const pool = ranked.filter((c) => !groups.has(c) && spotOf(c, lines) === spot).sort((a, b) => order(a) - order(b));
    for (const c of pool) {
      // the same effect at the place again (a lyric cue and the melody both asking for it): it is there already, so
      // it is not named as left out
      if (group.some((m) => m.effect === c.effect)) {
        left.delete(c);
        continue;
      }
      if (group.length >= MAX_GROUP) {
        left.set(c, `at most ${MAX_GROUP} effects are offered at one place`);
        continue;
      }
      // one dropout in the song, whichever position it is offered at
      if (c.effect === 'dropout' && [...fixed, ...[...groups.values()].flat()].filter((m) => m.effect === 'dropout').length >= MAX_DROPOUTS) {
        left.set(c, ONE_DROPOUT);
        continue;
      }
      // any member of another position may be the one that plays: no alternative may overlap any of them
      const others = [...fixed, ...[...groups.values()].filter((g) => g !== group).flat()];
      const clash = clashWith(c, others, lines, bpm);
      if (clash) {
        left.set(c, tooClose(clash));
        continue;
      }
      group.push(c);
      left.delete(c);
    }
  }
  for (const c of ranked) {
    const why = left.get(c);
    if (why !== undefined) dropped.push({ c, why });
  }
  const position = (c: Candidate) => lines.findIndex((l) => sameLine(l, c));
  const on = tickMoments(kept, position, new Set(fixed));
  const chosen = kept
    .map((c, rank) => ({ c, rank }))
    .filter(({ c }) => !isFixed.has(c))
    .map(({ c, rank }) => ({ ...c, on: on.has(c), rank, position: position(c), alternatives: groups.get(c)!.slice(1) }))
    .sort((a, b) => a.position - b.position || a.firstNote - b.firstNote);
  return { chosen, dropped, kept: fixed.map((f) => ({ id: f.id, effect: f.effect, position: position(f) })) };
}

/**
 * The moments ticked by default: `already` (ticked before), then the others in rank order (`ranked`, best first) up to
 * MAX_ON, skipping one whose line is next to a ticked one's (a dropout, on the band, is exempt both ways) and one whose
 * effect already has MAX_ON_PER_EFFECT ticked.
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
    // a dropout is on the band, not the voice: it sits next to a ticked vocal effect (the chorus entry after it, above
    // all), not counting in this rule either way
    const band = (x: T) => x.effect === 'dropout';
    if (!band(m) && [...on].some((t) => !band(t) && Math.abs(positionOf(t) - at) === 1)) continue;
    if ([...on].filter((t) => t.effect === m.effect).length >= MAX_ON_PER_EFFECT) continue;
    on.add(m);
  }
  return on;
}

/** A chosen position's copy into another section of its type (copyMoments): the first of its effects that fits there
 *  (ticked when its original is) with the others that fit as its alternatives; `copyOf` is the chosen position's
 *  index. */
export type MomentCopy = Candidate & { on: boolean; rank: number; position: number; copyOf: number; alternatives: Candidate[] };

/**
 * The copies of the chosen positions into the other sections of the same section type (owner 2026-11-29: a suggested
 * effect is copied over, for separate approval; the alternatives plan: the whole group): for each chosen position,
 * each of its effects (the top-ranked one, then its alternatives) on the same words in every other such section
 * (sameTypeMatches, the rule of "Approve in every Chorus" too), where it fits the melody, an echo keeps all its words,
 * the person did not reject it there, and it overlaps nothing chosen (any alternative), kept or copied before
 * (clashWith; the effects of the same copy are alternatives, so never in each other's way). The effects of a position
 * that fit in a section are one copy there: the first leads (ticked when its original is), the others are its
 * alternatives. A copy counts in no cap (the 10 suggestions, the 6 ticked, the 3 and 2 per effect, one per line).
 * `lines` are the lines the run may use (its sections' takes play): a section with none gets no copy. `skipped` names
 * each effect left out of a copy and why.
 */
export function copyMoments(
  song: Pick<Song, 'songStructure'>,
  lines: readonly Line[],
  bpm: number,
  chosen: readonly ChosenMoment[],
  opts: { readonly fixed?: readonly FixedMoment[]; readonly rejected?: readonly VocalFxRejection[] } = {},
): { copies: MomentCopy[]; skipped: { c: Candidate; segment: string; why: string }[] } {
  const fixed = opts.fixed ?? [];
  const rejected = opts.rejected ?? [];
  const isKept = new Set<Candidate>(fixed);
  const copies: MomentCopy[] = [];
  const skipped: { c: Candidate; segment: string; why: string }[] = [];
  const position = (c: Candidate) => lines.findIndex((l) => sameLine(l, c));
  const chosenAll: Candidate[] = chosen.flatMap((c) => [c, ...c.alternatives]);
  const copiedAll = (): Candidate[] => copies.flatMap((c) => [c, ...c.alternatives]);
  chosen.forEach((origin, i) => {
    // a section whose type cannot be told ("Hook" with no stored type) has no sections of its type to copy into
    const sections = sameTypeSections(song, origin.segment);
    if (sections === undefined) return;
    const here = new Map<string, Candidate[]>(sections.map((s) => [s, []]));
    for (const member of [origin, ...origin.alternatives]) {
      for (const m of sameTypeMatches(song, lines, member, [])) {
        const skip = (why: string) => skipped.push({ c: member, segment: m.segment, why });
        if (!lines.some((l) => l.segment === m.segment && (l.rap !== undefined) === (member.rap === true))) {
          skip(member.rap ? 'nothing is rapped there on a playing rap take with its words lined up' : 'nothing is sung there on a playing lead take');
          continue;
        }
        if ('why' in m) {
          skip(m.why);
          continue;
        }
        const c = m.candidate;
        // the song's one dropout is the chosen one: never copied
        if (c.effect === 'dropout') {
          skip(ONE_DROPOUT);
          continue;
        }
        const why = fitsMelody(c, lines, bpm) ?? exactEchoRefusal(c, lines, bpm);
        if (why !== null) {
          skip(why);
          continue;
        }
        const words = momentWords(c, lines);
        if (rejected.some((r) => rejectionMatches(r, { segment: c.segment, effect: c.effect, words, rap: c.rap === true }))) {
          skip(REJECTED_BEFORE);
          continue;
        }
        const pendingElsewhere = [...here].filter(([s]) => s !== m.segment).flatMap(([, g]) => g);
        const clash = clashRefusal(c, [...fixed, ...chosenAll, ...copiedAll(), ...pendingElsewhere], lines, bpm, isKept);
        if (clash !== null) {
          skip(clash);
          continue;
        }
        here.get(m.segment)!.push({ ...c, source: origin.source });
      }
    }
    for (const [, group] of here) {
      const [lead, ...alternatives] = group;
      if (lead === undefined) continue;
      copies.push({ ...lead, on: origin.on, rank: origin.rank, position: position(lead), copyOf: i, alternatives });
    }
  });
  return { copies, skipped };
}
