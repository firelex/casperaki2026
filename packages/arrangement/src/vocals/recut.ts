// The recut: a rhythm pattern bent to written lines (docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md,
// step 3). The pattern is laid over the section (tiled as melodies are tiled) and cut into lyric lines of the song's
// metre (lineBeats: two bars of common time or six-eight, four of three-four), one per written line. Each line gets, one note per syllable, the cheapest layout on an eighth grid that the
// lyric check accepts: every syllable on a note whose grade (stress.ts) takes it, no note longer than the syllable may
// be sung (syllable-length.ts), a note held for HOLD_BEATS or more only on a word's end, and the lines read back as
// the same lines (lyric-lines.ts moves short legato notes at a line's end into the next line as its pickup; the
// recut keeps a line's tail clear of that, and makes the pickups it wants exactly as that rule reads them).
//
// Cost (owner and Claude, 2026-11-27: keep what works, change what must change): a note kept as the pattern has it
// costs nothing, so the longest stretches that already fit survive; its length changed 1; its onset moved a sixteenth
// or an eighth 2 per sixteenth (3 when it moves from or onto a strong beat); a pattern note left out 3; a note added
// inside a pattern note (a split) 3, anywhere else 4. The search is exact over that grid (Dijkstra over layouts), so
// it always finds a layout when one exists, and in common time one always exists for a line of up to 11 syllables in
// its two bars (a six-eight line is 6 beats, a three-four line 12, so the number scales with the line's eighths): a
// recut that finds none is a bug and throws, naming the line.

import { z } from 'zod';

import { type Stress } from './stress.js';
import { bareLine } from './free-lyrics.js';
import { lyricLines } from './lyric-lines.js';
import { barAndBeat, beatsPerBar, beatStrength, FOUR_FOUR, heardStressIn, lineBeats, SMALL_WORDS, splitBeat, type TimeSignature } from '@casperaki/song-schema';
export { SMALL_WORDS };
import { lengthFits, syllableLength, type SyllableLength } from './syllable-length.js';
import { HOLD_BEATS, pronounceLine, wordsOf } from './written-lyrics.js';
import { PrecedentSchema, type Precedent } from './precedents.js';
import { wordBondCost, wordLinks, type WordLink } from './word-links.js';
import type { ProfileRecut } from './catchy/profile-rules.js';
import { termOn } from './catchy/rule-audit.js';

/** A rhythm recut to a section's words: its notes (beats from the section start), over `bars` bars, and the pattern
 *  it was cut from (as shaped), so new words for the section are cut from the same pattern. */
export const RecutSchema = z
  .object({
    pattern: z.string().min(1),
    source: PrecedentSchema,
    bars: z.number().int().positive(),
    // a section's pickup starts before it (SECTION_PICKUP_BEATS; a literal here, the constant is declared below)
    notes: z.array(z.object({ start: z.number().min(-2), duration: z.number().positive() }).strict()).min(1),
  })
  .strict();
export type RecutRhythm = z.infer<typeof RecutSchema>;

/** Grid steps per beat (sixteenths). */
const Q = 4;

/** The bars and lines a recut is laid on (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md): a line is
 *  lineBeats(ts) (two bars of common time, four of three-four, two of six-eight), a note heard by where it falls in its bar (song-schema
 *  heardStressIn), the strong beats those of the metre (beatStrength). Common time keeps every expression it had. */
interface RecutMetre {
  readonly ts: TimeSignature;
  readonly barBeats: number;
  readonly barSteps: number;
  readonly lineBars: number;
  readonly lineSteps: number;
  /** A step on a strong (or medium) beat: common time's beats 1 and 3. */
  readonly strongStep: (step: number) => boolean;
  /** A step in its bar (common time: `step % 16`, a pickup's staying negative). */
  readonly inBarStep: (step: number) => number;
  /** Lines between the vocal space's rests (restBeats): every 4 bars. */
  readonly restEvery: number;
}

function recutMetre(ts: TimeSignature): RecutMetre {
  const barBeats = beatsPerBar(ts);
  const barSteps = barBeats * Q;
  const lineBars = lineBeats(ts) / barBeats;
  const common = ts === FOUR_FOUR;
  return {
    ts,
    barBeats,
    barSteps,
    lineBars,
    lineSteps: lineBeats(ts) * Q,
    strongStep: common ? (step) => step % (2 * Q) === 0 : (step) => beatStrength(ts, splitBeat(ts, step / Q).beat) !== 'weak',
    inBarStep: common ? (step) => step % barSteps : (step) => Math.round(splitBeat(ts, step / Q).beat * Q),
    restEvery: Math.max(1, Math.round(4 / lineBars)),
  };
}
/** Pickups may start up to a beat before their line. */
const PICKUP_STEPS = Q;
/** lyric-lines.ts: a pickup note is at most a beat long, runs on into the next note with less than half a beat of
 *  rest, and its line's first note in its own bars starts within the first beat; a note at a line's end is taken
 *  into the next line on the same terms when it starts in the line's last 2 beats. */
const PICKUP_MAX = 1 * Q;
const LEGATO_GAP = 0.5 * Q;
const PICKUP_ZONE = 2 * Q;
/** The longest rest between two notes of a line the search tries. */
const MAX_REST = 4 * Q;
/** Notes start on an eighth and last whole eighths (owner, 2026-11-27: sixteenths sang too fast, and a quarter
 *  straight into a sixteenth jumped). */
const EIGHTH = 2;
const DURATIONS = [2, 4, 6, 8, 12, 16];
/** Songs with phrasing (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md): two unstressed
 *  syllables may share a beat as sixteenths, and a dotted eighth may carry any syllable, as the precedents sing (owner
 *  2026-12-05: "Let's try to relax the 16th notes rule but we may have to put it back": false puts it back for new
 *  songs). Each song records the value it was made with (params[SIXTEENTHS_PARAM]), so saved songs keep theirs. */
export const SIXTEENTHS_ALLOWED = true;
export const SIXTEENTHS_PARAM = 'sixteenths';
const SIXTEENTH = 1;
const DOTTED_EIGHTH = 3;

/** Songs with phrasing: which lines may run four or more eighths in a row, drawn at the precedents' share of such lines
 *  (owner 2026-12-05: "it often leads to just a series of eighth notes"); in the others each eighth after three in a row
 *  costs RUN_COST. A dotted eighth the rhythm did not have costs DOTTED_COST (sixteenths otherwise made them twice as
 *  common as the precedents sing them). */
export interface RecutPhrasing {
  /** By line (cycled): whether it may run eighths. */
  readonly runs: readonly boolean[];
  /** Whether sixteenths are allowed: the song's own record (SIXTEENTHS_PARAM). */
  readonly sixteenths: boolean;
  /** By line: the words (0-based) a sub-phrase ends after (sub-phrases.ts). A note held SUB_PHRASE_HOLD or more, or a
   *  rest of SUB_PHRASE_REST or more, falls only there, at a comma or dash, or at the line's end; a line without marks is
   *  one sub-phrase. */
  readonly subPhrases?: readonly (readonly number[])[];
  /** Room for heavy words (owner 2026-12-06: "danced etc. with the too short vowels"): roomForHeavyWords after the
   *  search (the song's ROOMY_WORDS_PARAM). */
  readonly roomyWords?: boolean;
  /** Pushes and stresses (owner 2026-12-11, If I was boss: "we don't want wrong stresses"): an off-beat note longer
   *  than the note before it is heard accented, so it never carries a weak syllable or a small word and it takes the
   *  accent of a stressed word straight before it; a weak syllable longer than its word's stressed one, and a small word
   *  held a beat on a stressed note, are as wrong as a stress on the wrong note; a line's last note is graded at the
   *  length it is sung on to; in a line sung to an earlier line's rhythm, stresses weigh as much as the rhythm does
   *  (the song's STRESS_PUSHES_PARAM). */
  readonly stressPushes?: boolean;
  /** A genre with a melody profile (catchy/profile-rules.ts): lines take the rhythm's pickups and want one
   *  where the bank sings one, a short vowel may last a beat, a stressed word's end may be held 1.5 beats inside a
   *  sub-phrase where drawn, and the bank's common bar rhythms are nearly free. */
  readonly schlager?: ProfileRecut;
  /** A real song's pickup kept (owner 2026-12-13, "Keep them"): the first line may start up to SECTION_PICKUP_BEATS
   *  before the section, on the rhythm's own pickup and on weak syllables only (the song's SECTION_PICKUPS_PARAM). */
  readonly sectionPickups?: boolean;
}
/** The song's mark for RecutPhrasing.sectionPickups (fresh songs from 2026-12-13). */
export const SECTION_PICKUPS_PARAM = 'sectionPickups';
/** How far before its section a line may start: two beats hold most of the real songs' pickups (and the search's
 *  states hold a note two beats before a line). */
export const SECTION_PICKUP_BEATS = 2;
/** The song's mark for RecutPhrasing.roomyWords. */
export const ROOMY_WORDS_PARAM = 'roomyWords';
/** The song's mark for RecutPhrasing.stressPushes (fresh songs from 2026-12-11; older songs keep their layout). */
export const STRESS_PUSHES_PARAM = 'stressPushes';
const HEAVY_MIN_MS = 300;
const SUB_PHRASE_HOLD = 1.5 * 4;
const SUB_PHRASE_REST = 0.5 * 4;
const RUN_COST = 4;
/** What a word pair set as the songs rarely set its kind costs, per unit of wordBondCost (phrasing): the rarest
 *  settings (an object pronoun on the bar after its verb held: 2 rarer, 1.3 past WORD_BOND_FREE) then cost about 7,
 *  as much as moving a note across a beat; a stress miss with stressPushes costs 12. */
const WORD_BOND = 5;
const DOTTED_COST = 2;
const RUN = 3;
const HOLD = HOLD_BEATS * Q;
/** Schlager feel: what a line drawn to want a pickup costs when its unstressed first syllable starts on or after the
 *  downbeat (an added pickup costs COST.add, so the search adds one where it can). */
const PICKUP_MISS = 8;
/** Schlager feel: how many times a change to the rhythm costs in a line sung to an earlier line's rhythm. With
 *  RecutPhrasing.stressPushes its stress misses cost as many times more, so stresses still win over the rhythm (owner
 *  2026-12-11, If I was boss: "For every hard day" sung to line 1's rhythm put "hard" on an off-beat eighth). */
const ECHO_STRICT = 3;
/** A melody profile: the hold a stressed word's end may have inside a sub-phrase. */
const SCHLAGER_MID_HOLD = 1.5 * Q;

const COST = { length: 1, movePerStep: 2, moveBeatPerStep: 3, drop: 3, split: 3, add: 4, heldSmallWord: 3, heldSmallWordLong: 9, shortLineEnd: 16 } as const;
/** What a rest between two words of a line costs: after a small word, which leads into the next ("the | candles"),
 *  shorter than a beat, and after a word whose end cannot be held (a short vowel, "pick", "up") where the line runs
 *  on: no comma or other mark after it (owner 2026-11-28, Pick Me Up: "a long pause after 'pick', it's mid-phrase and
 *  the word doesn't end on a long vowel"). */
const REST = { afterSmallWord: 12, short: 12, unheld: 12 } as const;
/** A note may move this far onto (or from) a pattern note and still count as that note moved. */
const MAX_MOVE = 2;

interface Syllable {
  readonly stress: Stress;
  /** Whether it is next to its word's stressed syllable ("light" in "flashlight"). */
  readonly byStress: boolean;
  /** A stressed syllable next to another of its word ("out-side", both stressed in the dictionary). */
  readonly twinStress: boolean;
  /** One of SMALL_WORDS. */
  readonly small: boolean;
  /** A one-syllable word the dictionary leaves either way: leans weak if small, strong if not. */
  readonly lean: '+' | '-' | undefined;
  readonly length: SyllableLength;
  /** It ends on its vowel, whatever comes before it ("the", "a", the "-ry" of "every"): what a sixteenth may carry
   *  (owner 2026-12-05: "only allowing vowels on sixteenth notes. That's how humans would write lyrics", "the note has
   *  to end on a vowel. It can start with a consonant"; SoulX dropped the "sing" of "crossing" on a sixteenth). */
  readonly light: boolean;
  readonly endsWord: boolean;
  /** The line marks a break after its word (a comma, a full stop, a dash …): a breath is welcome there. */
  readonly breakAfter: boolean;
  /** It ends a sub-phrase: breakAfter, or a sub-phrase mark after its word. */
  readonly phraseEnd: boolean;
  /** Stressed, with three or more consonants: its vowel needs room (RecutPhrasing.roomyWords). */
  readonly heavy: boolean;
  /** On a word's last syllable: how the next word of the line belongs with it (word-links.ts). */
  readonly linkAfter: WordLink | undefined;
}

interface Note {
  readonly s: number;
  readonly d: number;
}

/** The previous line's last note, as the next line's search needs it. */
interface Tail extends Note {
  readonly syllable: Syllable;
  /** Length of the note before it in its bar (steps), if any. */
  readonly pd: number | undefined;
}

/** Per word of the line (as wordsOf reads it), whether the line marks a break after it. */
function breaksAfterWords(text: string): boolean[] {
  const out: boolean[] = [];
  const parts = text.replace(/[‘’`]/gu, "'").split(/(\s+|[-–—/]+)/u);
  parts.forEach((part, i) => {
    if (!/[A-Za-z]/u.test(part)) return;
    out.push(/[,;:.!?)]["']?$/u.test(part) || /[–—]/u.test(parts[i + 1] ?? ''));
  });
  return out;
}

function syllablesOf(text: string, subPhraseEnds: readonly number[] = []): Syllable[] {
  const read = pronounceLine(text);
  const breaks = breaksAfterWords(text);
  if (breaks.length !== wordsOf(text).length) throw new Error(`recut: the line "${text}" splits into ${wordsOf(text).length} words but ${breaks.length} were marked`);
  const links = wordLinks(text, wordsOf(text));
  return wordsOf(text).flatMap((w, k) => {
    const p = read[k];
    if (!p) throw new Error(`recut: "${w}" is not in the pronunciation dictionary (line "${text}")`);
    return p.phones.map((phones, i) => {
      const endsWord = i === p.phones.length - 1;
      const byStress = p.rhythm[i - 1] === '+' || p.rhythm[i + 1] === '+';
      const twinStress = p.rhythm[i] === '+' && byStress;
      const small = p.phones.length === 1 && SMALL_WORDS.has(w.toLowerCase().replace(/[‘’`]/gu, "'"));
      // A one-syllable word leans: a small word to unstressed, any other to stressed; the second word of a compound
      // ("time" in "play time") neither way, as the secondary stress of a word ("bedtime").
      // An object pronoun after its verb ("it" in "run it") leans weak: it is said with its verb (word-links.ts).
      const lean = p.phones.length === 1 && p.rhythm[0] === '0' && !p.compoundTail ? (small || links[k - 1] === 'verbObject' ? '-' : '+') : undefined;
      const vowel = phones.findIndex((x) => /\d$/u.test(x));
      const light = vowel === phones.length - 1;
      const heavy = (p.rhythm[i] === '+' || lean === '+') && phones.length - 1 >= 3;
      return { stress: p.rhythm[i]!, byStress, twinStress, small, lean, length: syllableLength(phones, endsWord), light, endsWord, breakAfter: endsWord && breaks[k]!, phraseEnd: endsWord && (breaks[k]! || subPhraseEnds.includes(k)), heavy, linkAfter: endsWord ? links[k] : undefined };
    });
  });
}

/** The pattern's notes over the section, in grid steps: its own length tiled, cut at the section's end. */
function laidOut(m: RecutMetre, rhythm: Precedent, bars: number, pickups = false): Note[] {
  const from = rhythm.properties.start * m.barBeats;
  const length = (rhythm.properties.end - rhythm.properties.start) * m.barBeats;
  if (!(length > 0)) throw new Error(`recut: the rhythm "${rhythm.id}" has no length`);
  const all = Object.entries(rhythm.melody)
    .map(([k, v]) => ({ beat: Number.parseFloat(k) - from, duration: v[0]!.duration }))
    .sort((a, b) => a.beat - b.beat);
  const own = all.filter((n) => n.beat >= 0 && n.beat < length);
  const out: Note[] = [];
  // With pickups, the rhythm's own pickup (up to SECTION_PICKUP_BEATS before it), once, before its first bar.
  if (pickups) for (const n of all) if (n.beat < 0 && n.beat >= -SECTION_PICKUP_BEATS) out.push({ s: Math.round(n.beat * Q), d: Math.max(1, Math.min(Math.round(n.duration * Q), -Math.round(n.beat * Q))) });
  for (let at = 0; at < bars * m.barBeats; at += length) {
    for (const n of own) {
      const beat = at + n.beat;
      if (beat >= bars * m.barBeats) break;
      out.push({ s: Math.round(beat * Q), d: Math.max(1, Math.round(n.duration * Q)) });
    }
  }
  return out;
}

/** The length rule (syllable-length.ts). (A short vowel up to a beat for Schlager, 2026-12-08, moved nothing the audit
 *  could measure and was cut with the melody profile; `_profile` stays for the callers.) */
function fitsSung(kind: SyllableLength, steps: number, bpm: number, _profile: boolean): boolean {
  return lengthFits(kind, steps / Q, bpm);
}

const barOf = (m: RecutMetre, step: number) => Math.floor(step / m.barSteps);
const grade = (m: RecutMetre, n: Note, pd: number | undefined, nd: number | undefined): Stress =>
  heardStressIn(m.ts, m.inBarStep(n.s) / Q, n.d / Q, pd === undefined ? undefined : pd / Q, nd === undefined ? undefined : nd / Q);

/** The recut makes its own notes, so it asks for the stresses as they are heard (owner, 2026-11-27: "a" on an
 *  off-beat quarter and "flashlight" as flash-LIGHT both passed the old check, which lets a '0' note take anything):
 *  a stressed syllable on a note heard stressed, an unstressed one on a note heard unstressed (stress.ts
 *  heardStress), a syllable with a secondary stress not on a stressed note right next to its word's stressed
 *  syllable ("light" in "flashlight" would outweigh "flash"; "a" in "anymore" may take a beat); a one-syllable word
 *  marked '0' ("ghosts") takes any note. What is asked and not met costs more than any change to the rhythm, so the
 *  recut meets it wherever a layout can: on the eighth grid some lines have none ("DAN-ge-rous" ending a line puts
 *  "-rous" on a beat), and those take the layout that misses least. A syllable on a note heard the opposite way costs
 *  STRESS.opposite, on a note heard as either STRESS.either; a one-syllable word on a note against its lean, STRESS.lean. */
const STRESS = { opposite: 12, either: 6, lean: 6 } as const;
function stressCost(m: RecutMetre, n: Note, pd: number | undefined, nd: number | undefined, nextStart: number | undefined, y: Syllable, pushes = false): number {
  const g = grade(m, n, pd, nd);
  // A push straight after a note (the next one off the beat and longer) takes its accent: a stressed syllable or a
  // content word there is swallowed (owner 2026-12-11, If I was boss: "lock the MAIN door", "main" an eighth before
  // "door" pushed).
  const robbed = nextStart === n.s + n.d && nextStart % Q !== 0 && nd !== undefined && nd > n.d;
  if (pushes && robbed && (y.stress === '+' || y.lean === '+')) return STRESS.opposite;
  // Two stressed syllables side by side in a word cannot both be heard stressed on an eighth grid when the first
  // is short ("out-side"): either may take a note the ear hears as either.
  if (y.stress === '+') return g === '+' || (y.twinStress && g === '0') ? 0 : g === '-' ? STRESS.opposite : STRESS.either;
  // An off-beat note longer than the note before it is a push, heard accented: never a weak syllable's or a small word's
  // (owner 2026-12-11, If I was boss: "EMP-ty", "HEA-vy", "PU-shing" each sung with the weak half held after the beat).
  const pushed = n.s % Q !== 0 && pd !== undefined && n.d > pd;
  if (pushes && pushed && (y.stress === '-' || (y.stress === '0' && y.lean === '-'))) return STRESS.opposite;
  if (y.stress === '-') return g === '-' || weakBeat(m, n, pd, nextStart) ? 0 : g === '+' ? STRESS.opposite : STRESS.either;
  // A one-syllable word either way leans (owner, 2026-11-27: "YOU laughed", "I'M done"): a small word on a stressed
  // note, or a content word on an unstressed one, costs a little.
  // A small word held a beat or more on a stressed note ("I—— see my own face") is heard as the stress: as wrong as the
  // opposite (owner 2026-12-11: "we don't want wrong stresses").
  if (y.lean !== undefined && g !== '0' && g !== y.lean) return pushes && y.small && g === '+' && n.d >= Q ? STRESS.opposite : STRESS.lean;
  return y.byStress && g === '+' ? STRESS.either : 0;
}

/** An eighth on beat 2 or 4, no longer than the note before it and followed by a note on beat 1 or 3, is weak against
 *  both: "EV-e-ry TIME" on 1, &, 2, 3. On an eighth grid two unstressed syllables in a row, sung straight through, put
 *  one of them on a beat, and this is the beat they take, even where the old grade calls the note stressed (the old
 *  writer had sixteenths for "CIN-na-mon BOU-le-vard"; the eighth grid has only this). */
function weakBeat(m: RecutMetre, n: Note, pd: number | undefined, nextStart: number | undefined): boolean {
  if (m.ts === FOUR_FOUR) {
    const inBar = n.s % m.barSteps;
    return n.d === EIGHTH && (inBar === Q || inBar === 3 * Q) && (pd === undefined || n.d <= pd) && nextStart !== undefined && nextStart % (2 * Q) === 0;
  }
  // three-four and six-eight: an eighth on a weak place of the bar that falls on the eighth grid, before a strong one
  const inBar = m.inBarStep(n.s);
  return n.d === EIGHTH && inBar % EIGHTH === 0 && !m.strongStep(n.s) && (pd === undefined || n.d <= pd) && nextStart !== undefined && m.strongStep(nextStart);
}

/** Min-heap on cost, ties by insertion (deterministic). */
class Heap<T> {
  private readonly items: { cost: number; seq: number; value: T }[] = [];
  private seq = 0;
  get size(): number {
    return this.items.length;
  }
  push(cost: number, value: T): void {
    const a = this.items;
    a.push({ cost, seq: this.seq++, value });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(a[p]!, a[i]!)) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): { cost: number; value: T } {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l]!, a[m]!)) m = l;
        if (r < a.length && this.less(a[r]!, a[m]!)) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
  private less(a: { cost: number; seq: number }, b: { cost: number; seq: number }): boolean {
    return a.cost < b.cost || (a.cost === b.cost && a.seq < b.seq);
  }
}

interface State {
  /** Syllables placed. */
  readonly j: number;
  /** The last placed note (its grade waits for the next note). */
  readonly last: Note | undefined;
  /** Length of the note before `last` in its bar. */
  readonly pd: number | undefined;
  /** Index of the last pattern note matched (−1: none). */
  readonly k: number;
  /** The state it came from (the layout is read back through these). */
  readonly parent: State | undefined;
  /** Eighths in a row ending with `last`, up to RUN (phrasing). */
  readonly run: number;
  /** Cost so far (without the estimate). */
  readonly g: number;
}

const notesOf = (st: State): Note[] => {
  const out: Note[] = [];
  for (let x: State | undefined = st; x && x.last; x = x.parent) if (x.parent?.j !== x.j) out.push(x.last);
  return out.reverse();
};

/** The cheapest layout of one line (grid steps from the section start), given the previous line's last note. */
function recutLine(m: RecutMetre, source: readonly Note[], syl: readonly Syllable[], lineStart: number, prev: Tail | undefined, bpm: number, what: string, restSteps = 0, phrasing?: RecutPhrasing, line = 0, echoLine = false, sectionPickup = 0, noPickup = false): Note[] {
  const sixteenths = phrasing?.sixteenths === true;
  const runCostOf = phrasing && !phrasing.runs[line % phrasing.runs.length] ? RUN_COST : 0;
  // A line may leave its last steps empty (a recipe's vocal space, recutRhythm): it ends there.
  const lineEnd = lineStart + m.lineSteps - restSteps;
  // Longest first: on equal cost the longer note wins (an added note fills its time rather than clipping to a
  // sixteenth).
  const durs = [...new Set([...DURATIONS, ...(sixteenths ? [SIXTEENTH, DOTTED_EIGHTH] : []), ...source.map((n) => n.d).filter((d) => sixteenths || d % EIGHTH === 0)])].sort((a, b) => b - a);
  // A sixteenth carries only a light, unstressed syllable.
  const schlager = phrasing?.schlager;
  const fitsLength = (y: Syllable, d: number) => fitsSung(y.length, d, bpm, schlager !== undefined) && (d < HOLD || y.endsWord) && (d !== SIXTEENTH || (y.light && y.stress !== '+' && y.lean !== '+'));
  const wantsPickup = schlager !== undefined && schlager.pickups[line % schlager.pickups.length] === true;
  const midHold = schlager !== undefined && termOn('midHolds') && schlager.midHolds[line % schlager.midHolds.length] === true;
  // Schlager feel: a note of one of the bank's common bar rhythms (its place in the bar and its length).
  // Schlager feel: a line sung to an earlier line's rhythm keeps it more strictly (its changes cost ECHO_STRICT times).
  const strict = schlager !== undefined && echoLine && termOn('echoStrict') ? ECHO_STRICT : 1;
  const pushes = phrasing?.stressPushes === true;
  // How much a stress miss weighs: as much as a change to the rhythm, with stressPushes.
  const sw = pushes ? strict : 1;
  const heldSmallWord = pushes ? 2 * COST.heldSmallWord : COST.heldSmallWord;
  const cell = (s: number, d: number) => schlager !== undefined && termOn('songCells') && schlager.cellNotes.has(`${m.inBarStep(s)}:${d}`);
  // The cost of placing a note: matched to a pattern note after k (moved, re-lengthened, the ones between dropped)
  // or added.
  const newDotted = (d: number) => (phrasing && d === DOTTED_EIGHTH ? DOTTED_COST : 0);
  const placements = (s: number, d: number, k: number): { cost: number; k: number }[] => {
    const out: { cost: number; k: number }[] = [];
    for (let x = k + 1; x < source.length && source[x]!.s <= s + MAX_MOVE; x++) {
      const o = source[x]!;
      if (o.s < s - MAX_MOVE) continue;
      const steps = Math.abs(o.s - s);
      const move = steps * (m.strongStep(o.s) || m.strongStep(s) ? COST.moveBeatPerStep : COST.movePerStep);
      out.push({ cost: (s < lineStart ? 1 : strict) * ((x - k - 1) * COST.drop + move + (o.d === d || (strict === 1 && cell(s, d)) ? 0 : COST.length + newDotted(d))), k: x });
    }
    const inside = source.some((o) => o.s < s && s < o.s + o.d);
    out.push({ cost: (s < lineStart ? 1 : strict) * ((strict === 1 && cell(s, d) ? COST.length : inside ? COST.split : COST.add) + newDotted(d)), k });
    return out;
  };
  // The grade of a note reads the note before it only as an eighth, a sixteenth or anything else (stress.ts), so
  // layouts that differ only there are the same state.
  const pdClass = (pd: number | undefined) => (pd === 2 ? 1 : pd === 1 ? 2 : 0);
  const key = (st: State) => (((((st.j * 64 + (st.last ? st.last.s + 8 : 0)) * 64 + (st.last?.d ?? 0)) * 3 + pdClass(st.pd)) * 64 + st.k + 1) * (RUN + 1) + st.run);
  const heap = new Heap<State>();
  const done = new Set<number>();
  const best = new Map<number, number>();
  // A* estimate: the syllables and pattern notes still to place can pair up at no cost at best; the rest are
  // added or dropped (3 at least each). Never more than the true cost, so the first finished layout is the cheapest.
  const h = (j: number, k: number) => Math.abs(syl.length - j - (source.length - 1 - k)) * Math.min(COST.drop, COST.split);
  heap.push(h(0, -1), { j: 0, last: undefined, pd: undefined, k: -1, parent: undefined, g: 0, run: 0 });
  while (heap.size > 0) {
    const { value: st } = heap.pop();
    const cost = st.g;
    const id = key(st);
    if (done.has(id)) continue;
    done.add(id);
    if (st.j === syl.length) {
      // The line is laid; its last note's grade with nothing after it in the line.
      const last = st.last!;
      // A line of pickups only would be read as the end of the line before (lyric-lines.ts).
      if (last.s < lineStart) continue;
      // The tail stays out of the next line's pickup: long, early, or ending half a beat before the line's end. The
      // last line too: a longer section of the type plays the recut again, its first line right after.
      if (!(last.d > PICKUP_MAX || last.s < lineEnd - PICKUP_ZONE || last.s + last.d <= lineEnd - LEGATO_GAP)) continue;
      // Final cost: the last note's stress, and the pattern notes after the last match dropped. Pushed back as a
      // finished state, so the cheapest finished layout comes out first.
      // A line's last note shorter than a beat (owner 2026-11-28: line ends on eighths "too short"), laid where the
      // sing-on after the search cannot reach a beat: half a beat of room must stay before the line's end.
      const shortEnd = last.d < Q && last.s + Q > lineEnd - LEGATO_GAP ? COST.shortLineEnd : 0;
      // The last note is graded as it will be sung: a line's end shorter than a beat is sung on to one
      // (lineEndsSungOn), and sung on off the beat it is a push that takes the accent of the note before it
      // (owner 2026-12-11, If I was boss: "lock the MAIN door" sung "main" an eighth, "door" held after the beat).
      const sung = pushes && last.d < Q ? { s: last.s, d: Q } : last;
      const before = st.parent?.last;
      const robbedAtEnd = pushes && before !== undefined && before.s + before.d === last.s && barOf(m, before.s) === barOf(m, last.s) && last.s % Q !== 0 && sung.d > before.d && (syl[st.j - 2]!.stress === '+' || syl[st.j - 2]!.lean === '+') ? STRESS.opposite : 0;
      const extra = sw * (stressCost(m, sung, st.pd, undefined, undefined, syl[st.j - 1]!, pushes) + robbedAtEnd) + strict * (source.length - 1 - st.k) * COST.drop + shortEnd;
      if (extra > 0) {
        heap.push(cost + extra, { ...st, j: syl.length + 1, k: source.length - 1, parent: st, g: cost + extra });
        continue;
      }
      return notesOf(st);
    }
    if (st.j > syl.length) return notesOf(st.parent!);
    const y = syl[st.j]!;
    const first = st.j === 0;
    // Where the next note may start.
    let from: number;
    let to: number;
    if (first) {
      // A section's first line may start on its rhythm's pickup (`sectionPickup` steps before the section).
      // A line after a rest of its own (everyLineRests) takes no pickup: the rest before it stays empty.
      from = noPickup ? lineStart : prev ? lineStart - PICKUP_STEPS : lineStart - sectionPickup;
      to = lineStart + MAX_REST;
    } else {
      from = st.last!.s + st.last!.d;
      to = Math.min(lineEnd - 1, from + MAX_REST);
    }
    const start = Math.max(from, prev ? prev.s + prev.d : Math.min(0, from));
    // On the eighth grid; with sixteenths also straight after a note that ends between eighths.
    const starts: number[] = [];
    for (let s = Math.ceil(start / EIGHTH) * EIGHTH; s <= to; s += EIGHTH) starts.push(s);
    if (sixteenths && start % EIGHTH !== 0 && start <= to) starts.unshift(start);
    for (const s of starts) {
      const pickup = s < lineStart;
      // A section's pickup carries weak syllables only.
      if (pickup && !prev && (y.stress === '+' || y.lean === '+')) continue;
      // A word is sung straight through: after a syllable that does not end its word, the next starts as it ends.
      if (!first && !syl[st.j - 1]!.endsWord && s !== st.last!.s + st.last!.d) continue;
      if (!first && st.last!.s < lineStart) {
        // After a pickup: legato on, and the line's first own note within its first beat.
        if (s - (st.last!.s + st.last!.d) >= LEGATO_GAP) continue;
        if (!pickup && s > lineStart + Q) continue;
      }
      for (const d of durs) {
        if (s + d > lineEnd) continue;
        if (pickup && d > PICKUP_MAX) continue;
        if (!fitsLength(y, d)) continue;
        const note = { s, d };
        // The note before it in its bar, and the grade of the last placed note now that its next is known.
        let pd: number | undefined;
        let stress = 0;
        if (first) {
          if (prev && barOf(m, prev.s) === barOf(m, s)) {
            // A pickup in the previous line's last bar: that note's grade changes, and it must not join the pickup.
            stress += stressCost(m, prev, prev.pd, d, s, prev.syllable, pushes);
            if (!(prev.d > PICKUP_MAX || prev.s < lineStart - PICKUP_ZONE || s - (prev.s + prev.d) >= LEGATO_GAP)) continue;
            pd = prev.d;
          }
          // Schlager feel: a line drawn to want a pickup, whose first syllable is unstressed, starts before its bar line.
          if (wantsPickup && termOn('pickups') && prev && !pickup && y.stress !== '+' && y.lean !== '+') stress += (schlager!.pickupWeight ?? 1) * PICKUP_MISS;
        } else {
          const last = st.last!;
          // Inside a word, a secondary stress next to the stressed syllable is never the longer of the two ("flash"
          // short and "light" held is heard flash-LIGHT).
          const before = syl[st.j - 1]!;
          if (!before.endsWord && ((y.stress !== '+' && before.stress === '+' && d > last.d) || (y.stress === '+' && before.stress !== '+' && last.d > d))) stress += pushes ? sw * STRESS.opposite : STRESS.either;
          const same = barOf(m, last.s) === barOf(m, s);
          stress += sw * stressCost(m, last, st.pd, same ? d : undefined, s, syl[st.j - 1]!, pushes);
          // Sung on before a rest (singOn), a weak syllable off the beat becomes a push: graded at that length.
          const lastSyl = syl[st.j - 1]!;
          if (pushes && s > last.s + last.d && !lastSyl.small && last.s >= lineStart && last.d < Q && last.s % Q !== 0 && st.pd !== undefined && lastSyl.stress === '-') {
            const sungOn = Math.min(Q, s - last.s - EIGHTH);
            if (sungOn > last.d && sungOn > st.pd && fitsSung(lastSyl.length, sungOn, bpm, schlager !== undefined)) stress += sw * STRESS.opposite;
          }
          pd = same ? last.d : undefined;
        }
        // Held two beats or more it stalls the line (owner 2026-11-28, Pick Me Up: "pick me—— up").
        const held = y.small && d >= Q && st.j < syl.length - 1 ? (heldSmallWord * d) / Q + (d >= 2 * Q ? COST.heldSmallWordLong : 0) : 0;
        // A rest between words of a line is a breath of a beat or more, and never after a small word (owner,
        // 2026-11-27: "Got the cake and the candles lit" phrased awkwardly, an eighth then a rest, "the | candles").
        const gap = first ? 0 : s - (st.last!.s + st.last!.d);
        const was = first ? undefined : syl[st.j - 1]!;
        const rest = gap > 0 && was
          ? (was.small ? REST.afterSmallWord : 0) + (gap < Q ? REST.short : 0) + (was.length !== 'any' && !was.phraseEnd ? REST.unheld : 0)
          : 0;
        // Eighths in a row: a fourth and every further one costs (phrasing).
        // (Older songs keep 0, so their search is as before.)
        const run = !phrasing ? 0 : d === EIGHTH && !first && gap === 0 && st.last!.d === EIGHTH ? Math.min(RUN, st.run + 1) : d === EIGHTH ? 1 : 0;
        // Sub-phrases (phrasing): no long note or rest inside one.
        if (phrasing && st.j < syl.length - 1 && !y.phraseEnd && d >= SUB_PHRASE_HOLD && !(midHold && d === SCHLAGER_MID_HOLD && y.endsWord && (y.stress === '+' || y.lean === '+'))) continue;
        if (phrasing && was && !was.phraseEnd && gap >= SUB_PHRASE_REST) continue;
        const runCost = d === EIGHTH && st.run >= RUN && !first && gap === 0 && st.last!.d === EIGHTH ? runCostOf : 0;
        // A new word set apart from the one before as real songs rarely set that kind of pair ("I'll run | it" with
        // "run" held and "it" on the bar; word-links.ts). Not across a break or sub-phrase mark (the songs' counts stop
        // at a sentence mark too), and not on a line sung to an earlier line's rhythm, which keeps that rhythm.
        const bond = phrasing && !echoLine && was?.linkAfter && !was.phraseEnd ? WORD_BOND * wordBondCost(was.linkAfter, (s - st.last!.s) / Q, (((s % m.barSteps) + m.barSteps) % m.barSteps) / Q) : 0;
        for (const p of placements(s, d, st.k)) {
          const next: State = { j: st.j + 1, last: note, pd, k: p.k, parent: st, g: cost + p.cost + held + stress + rest + runCost + bond, run };
          const nk = key(next);
          if (done.has(nk) || (best.get(nk) ?? Infinity) <= next.g) continue;
          best.set(nk, next.g);
          heap.push(next.g + h(next.j, next.k), next);
        }
      }
    }
  }
  throw new Error(`recut: no rhythm for ${what} (a bug: every line of 4 to 11 syllables has one)`);
}

/** A note shorter than a beat before a rest inside its line is sung on into the rest, up to a beat (owner,
 *  2026-11-27: an eighth then a rest, "make a fuss | tonight", should be a quarter), where the length rule lets its
 *  syllable last that long, unless it is a small word. The onsets stay, and the ear hears a stress at the onset: the stresses were laid on the
 *  notes as found, and a note sung on into a rest does not weigh more. The line's last note stays as laid (the next
 *  line's pickup rules read it). */
/** The words a line ends on, repeated: "nobody knows, knows, knows" → 3 (the word and its two echoes); 1 without. Only
 *  one-syllable words echo. */
export function echoCount(text: string): number {
  const words = wordsOf(text).map((w) => w.toLowerCase().replace(/[‘’`]/gu, "'"));
  const last = words.at(-1);
  if (last === undefined) return 1;
  const p = pronounceLine(last)[0];
  if (!p || p.phones.length !== 1) return 1;
  let n = 1;
  while (n < words.length && words[words.length - 1 - n] === last) n++;
  return n;
}

/**
 * A line ending on a word and its echoes (owner 2026-12-03: "knows, knows, knows needs to be in equal distance - like
 * an echo. The whole chorus works like that"; "Don't need to be on one pitch - just evenly spaced out"): the word and its
 * repeats evenly spaced and equally long, a beat apart
 * where the line has room for them (an eighth otherwise), from where the word falls. Unchanged when they do not fit.
 */
function echoed(laid: readonly Note[], text: string, limit: number): Note[] {
  const n = echoCount(text);
  if (n < 2) return [...laid];
  const first = laid.length - n;
  const s0 = laid[first]!.s;
  const step = [Q, Q / 2].find((st) => s0 + n * st <= limit);
  if (step === undefined) return [...laid];
  return laid.map((note, i) => (i < first ? note : { s: s0 + (i - first) * step, d: step }));
}

/**
 * Room for heavy words (owner 2026-12-06: "danced etc. with the too short vowels"; "A Drink(1/2) And(1)" sang "drink"
 * like a sixteenth): a stressed syllable with three or more consonants on a note shorter than HEAVY_MIN_MS, followed
 * straight away by a longer note of a lighter syllable inside the line, swaps lengths with it. The heavy word keeps its
 * onset ("A Drink(1) And(1/2)"); every other note stays. Not when the length rule refuses the heavy syllable the longer
 * note, and never with the line's last note (the next line's pickup rules read it).
 */
function roomForHeavyWords(laid: readonly Note[], syl: readonly Syllable[], lineStart: number, bpm: number, schlager = false): Note[] {
  const out = [...laid];
  for (let i = 0; i + 2 < out.length; i++) {
    const n = out[i]!;
    const next = out[i + 1]!;
    const y = syl[i]!;
    if (!y.heavy || n.s < lineStart || (n.d * 60000) / (Q * bpm) >= HEAVY_MIN_MS) continue;
    if (next.s !== n.s + n.d || next.d <= n.d || syl[i + 1]!.heavy) continue;
    if (!fitsSung(y.length, next.d, bpm, schlager) || (next.d >= HOLD && !y.endsWord)) continue;
    out[i] = { s: n.s, d: next.d };
    out[i + 1] = { s: n.s + next.d, d: n.d };
  }
  return out;
}

function singOn(laid: readonly Note[], syl: readonly Syllable[], lineStart: number, bpm: number, schlager = false): Note[] {
  return laid.map((n, i) => {
    const next = laid[i + 1];
    // A small word is not held (it leads into the next word): it stays as laid.
    if (!next || n.s < lineStart || n.d >= Q || syl[i]!.small) return n;
    // A rest stays (an eighth at least): the words keep their breath.
    const d = Math.min(Q, next.s - n.s - EIGHTH);
    return d > n.d && fitsSung(syl[i]!.length, d, bpm, schlager) ? { s: n.s, d } : n;
  });
}

/** A line's last note shorter than a beat is sung on to a beat (owner 2026-11-28, Pick Me Up: "act and back, being the
 *  last note should get a quarter note"), whatever its vowel, where the next note leaves room: half a beat of rest
 *  before it stays, so the note still reads as its own line's end (lyric-lines.ts), and the section's end. */
function lineEndsSungOn(m: RecutMetre, notes: readonly Note[], lineEnds: readonly number[], bars: number, lineLimits: readonly number[]): Note[] {
  const out = [...notes];
  lineEnds.forEach((i, line) => {
    const n = out[i]!;
    if (n.d >= Q) return;
    const next = out[i + 1];
    // (The section's end too: the section repeats, or the next one starts; and a line's vocal space stays empty.)
    const room = Math.min((next ? next.s : bars * m.barSteps) - LEGATO_GAP, lineLimits[line]!) - n.s;
    const d = Math.min(Q, room);
    if (d > n.d) out[i] = { s: n.s, d };
  });
  return out;
}

/** The rhythm recut to the section's lines (one line per LINE_BARS bars, in order). With `restBeats`, every second line
 *  ends that many beats before its bars do: the voice rests at the end of each 4 bars, room for vocal effects (a genre
 *  recipe's vocal space, owner 2026-12-02, after "Would You", whose vocal rests every 4th bar). With `repeatLines`, a line
 *  with the words of an earlier one is sung to its rhythm (a chorus's title line, owner 2026-12-04). */
export interface RecutOptions {
  readonly bpm: number;
  readonly bars: number;
  readonly echo?: boolean;
  readonly restBeats?: number;
  readonly everyLineRests?: boolean;
  readonly repeatLines?: boolean;
  readonly phrasing?: RecutPhrasing;
}

/** recutRhythmIn in common time. */
export function recutRhythm(rhythm: Precedent, lines: readonly string[], opts: RecutOptions): RecutRhythm {
  return recutRhythmIn(FOUR_FOUR, rhythm, lines, opts);
}

/** The rhythm recut to the section's lines in the metre `ts` (one line per lineBeats(ts)). */
export function recutRhythmIn(ts: TimeSignature, rhythm: Precedent, lines: readonly string[], opts: RecutOptions): RecutRhythm {
  const m = recutMetre(ts);
  const LINE_STEPS = m.lineSteps;
  if (lines.length * m.lineBars !== opts.bars) {
    throw new Error(`recut: ${lines.length} lines for ${opts.bars} bars (one line per ${m.lineBars} bars)`);
  }
  const pickups = opts.phrasing?.sectionPickups === true;
  const source = laidOut(m, rhythm, opts.bars, pickups);
  // How far the first line may start before the section: as far as the rhythm's own pickup goes.
  const sectionPickup = pickups ? Math.max(0, ...source.filter((n) => n.s < 0).map((n) => -n.s)) : 0;
  const notes: Note[] = [];
  // Each line as the search laid it (before singOn), for the lines that echo it.
  const asLaid: Note[][] = [];
  const lineEnds: number[] = [];
  const firstSame = lines.map((text, i) => (opts.repeatLines ? lines.findIndex((l) => bareLine(l) === bareLine(text)) : i));
  // A repeated line keeps the rhythm it has the first time, its own rests too.
  const repeated = (i: number) => opts.repeatLines === true && firstSame.some((f, k) => k !== i && f === firstSame[i]);
  // everyLineRests (a children's action song, children-rules.ts): every line rests, and no line takes a pickup into it.
  const restSteps = (i: number) => (opts.everyLineRests === true || ((i + 1) % m.restEvery === 0 && !repeated(i)) ? (opts.restBeats ?? 0) * Q : 0);
  const lineLimits = lines.map((_, i) => (i + 1) * LINE_STEPS - restSteps(i));
  let prev: Tail | undefined;
  lines.forEach((text, i) => {
    const lineStart = i * LINE_STEPS;
    const same = firstSame[i]!;
    // A line with the words of an earlier one is sung as that one: its marks too.
    const syl = syllablesOf(text, opts.phrasing?.subPhrases?.[same]);
    if (syl.length === 0) throw new Error(`recut: line ${i + 1} has no words`);
    // With echo (verses and choruses, free-lyrics.ts ECHO_TYPES), lines 3 and 4 of each group of 4 are recut from the
    // rhythm lines 1 and 2 got, pickups too: the same words come out on the same notes, other words on the nearest.
    // Schlager variety: a line its form repeats an earlier line in takes that line's rhythm.
    const formFrom = opts.phrasing?.schlager?.echoFrom?.[i];
    const copied = same < i
      ? asLaid[same]!.map((n) => ({ s: n.s + (i - same) * LINE_STEPS, d: n.d }))
      : formFrom !== undefined
      ? asLaid[formFrom]!.map((n) => ({ s: n.s + (i - formFrom) * LINE_STEPS, d: n.d }))
      : opts.echo && i % 4 >= 2
      ? asLaid[i - 2]!.map((n) => ({ s: n.s + 2 * LINE_STEPS, d: n.d }))
      : opts.phrasing?.schlager
      ? // Schlager feel: a pickup in the rhythm (up to a beat before the line) is the line's own, not the last line's end.
        source.filter((n) => n.s >= lineStart - (i > 0 ? PICKUP_STEPS : sectionPickup) && n.s < (i + 1 < lines.length ? Math.min(lineLimits[i]!, (i + 1) * LINE_STEPS - PICKUP_STEPS) : lineLimits[i]!))
      : source.filter((n) => n.s >= lineStart - (i > 0 ? 0 : sectionPickup) && n.s < lineLimits[i]!);
    // Schlager feel: a line sung to an earlier line's rhythm that had no pickup (a section's first line) takes the
    // rhythm's own pickup.
    const echoing = same < i || formFrom !== undefined || (opts.echo === true && i % 4 >= 2);
    const own = opts.phrasing?.schlager && echoing && i > 0 && !copied.some((n) => n.s < lineStart)
      ? [...source.filter((n) => n.s >= lineStart - PICKUP_STEPS && n.s < lineStart), ...copied]
      : copied;
    // A line sung to an earlier line's rhythm takes that line's draw of eighth runs too, so it comes out the same.
    const drawn = same < i ? same : formFrom !== undefined ? formFrom : opts.echo && i % 4 >= 2 ? i - 2 : i;
    // With stressPushes, a line with an earlier line's very words is sung on that line's notes as laid (the hook comes
    // back as it was: the pickup a repeat may take put "un-TIL" on other notes than "STAY un-til" had), unless they
    // would run into the line before.
    const asBefore = opts.phrasing?.stressPushes === true && same < i && (prev === undefined || copied[0]!.s >= prev.s + prev.d);
    const raw = asBefore ? copied : recutLine(m, own, syl, lineStart, prev, opts.bpm, `line ${i + 1} "${text}" on "${rhythm.id}"`, restSteps(i), opts.phrasing, drawn, echoing, i === 0 ? sectionPickup : 0, opts.everyLineRests === true);
    const schlager = opts.phrasing?.schlager !== undefined;
    const roomy = opts.phrasing?.roomyWords === true ? roomForHeavyWords(raw, syl, lineStart, opts.bpm, schlager) : raw;
    asLaid.push(roomy);
    const sungOn = echoed(singOn(roomy, syl, lineStart, opts.bpm, schlager), text, lineLimits[i]!);
    // A line's rest stays empty: its last note is not sung on into it.
    const laid = opts.everyLineRests === true ? sungOn.map((n) => (n.s + n.d > lineLimits[i]! ? { s: n.s, d: lineLimits[i]! - n.s } : n)) : sungOn;
    notes.push(...laid);
    lineEnds.push(notes.length - 1);
    const last = laid.at(-1)!;
    const before = laid.at(-2);
    prev = { ...last, syllable: syl.at(-1)!, pd: before && barOf(m, before.s) === barOf(m, last.s) ? before.d : undefined };
  });
  const out: RecutRhythm = { pattern: String(rhythm.id), source: rhythm, bars: opts.bars, notes: lineEndsSungOn(m, notes, lineEnds, opts.bars, lineLimits).map((n) => ({ start: n.s / Q, duration: n.d / Q })) };
  // The lines must read back as written (a bug otherwise).
  const read = lyricLines(recutBarsIn(ts, out), ts);
  const counts = lines.map((l) => syllablesOf(l).length);
  if (read.length !== lines.length || read.some((l, i) => l.length !== counts[i])) {
    throw new Error(`recut: the lines on "${rhythm.id}" read back as ${read.map((l) => l.length).join('/')} notes, not ${counts.join('/')}`);
  }
  return out;
}

/** The recut's notes as common-time vocal bars (lyric-lines.ts reads them so). */
export function recutBars(r: Pick<RecutRhythm, 'bars' | 'notes'>): { notes: Record<string, { type: 'vocalNote'; duration: number }[]> }[] {
  return recutBarsIn(FOUR_FOUR, r);
}

/** The recut's notes as vocal bars of the metre `ts`. */
export function recutBarsIn(ts: TimeSignature, r: Pick<RecutRhythm, 'bars' | 'notes'>): { notes: Record<string, { type: 'vocalNote'; duration: number }[]> }[] {
  return Array.from({ length: r.bars }, (_, bar) => ({
    notes: Object.fromEntries(
      // a pickup (a note before the section) in bar 0 at its negative beat
      r.notes.filter((n) => barAndBeat(n.start, ts).bar === bar).map((n) => [String(barAndBeat(n.start, ts).beat), [{ type: 'vocalNote' as const, duration: n.duration }]]),
    ),
  }));
}

/** The recut as a rhythm precedent (start 0, end its bars) for drapeOnRhythm; the drape gives the notes their pitches. */
export function recutAsPrecedent(r: RecutRhythm): Precedent {
  const key = (b: number) => (Number.isInteger(b) ? `${b}.0` : String(b));
  return {
    id: `${r.pattern}~recut`,
    properties: { name: `${r.pattern} recut`, start: 0, end: r.bars, useOriginal: false, useRemix: false, source: { kind: 'casperaki' } },
    melody: Object.fromEntries(r.notes.map((n) => [key(n.start), [{ note: 'recut', midi: 0, duration: n.duration }]])),
    chords: {},
  };
}

/** A chosen melody's own rhythm as a pattern to cut words to (Write lyrics keeps the melody: owner 2026-12-11), under
 *  its rhythm's id. */
export function notesAsPrecedent(id: string, bars: number, notes: readonly { readonly start: number; readonly duration: number }[]): Precedent {
  const key = (b: number) => (Number.isInteger(b) ? `${b}.0` : String(b));
  return {
    id,
    properties: { name: `${id} as sung`, start: 0, end: bars, useOriginal: false, useRemix: false, source: { kind: 'casperaki' } },
    melody: Object.fromEntries(notes.map((n) => [key(n.start), [{ note: 'kept', midi: 0, duration: n.duration }]])),
    chords: {},
  };
}

/**
 * How badly a recut fits its words (0 = no fault found; owner 2026-12-03: "the way the lyrics are distributed over the
 * notes is not ideal ... The chorus is particularly bad"): a stressed syllable heard weak (+3) or a weak one heard
 * stressed (+2), a weak syllable held longer than the stressed one next to it in its word (+2), and a line that starts
 * late in its two bars (+1 a beat after the first two) or leaves its first bar empty (+3).
 */
export function recutFit(r: RecutRhythm, lines: readonly string[]): number {
  return recutFitIn(FOUR_FOUR, r, lines);
}

/** recutFit in the metre `ts`: its lines lineBeats(ts), its notes heard as the metre hears them. */
export function recutFitIn(ts: TimeSignature, r: RecutRhythm, lines: readonly string[]): number {
  const m = recutMetre(ts);
  const syl = lines.map((l) => syllablesOf(l));
  if (syl.reduce((a, l) => a + l.length, 0) !== r.notes.length) throw new Error(`recutFit: ${r.notes.length} notes for ${syl.reduce((a, l) => a + l.length, 0)} syllables`);
  let cost = 0;
  let k = 0;
  syl.forEach((line, i) => {
    const notes = r.notes.slice(k, k + line.length);
    k += line.length;
    const lineStart = (i * m.lineSteps) / Q;
    // the first note on or after the line's start (a pickup before it belongs to the line)
    const firstIn = notes.find((n) => n.start >= lineStart - 1e-9) ?? notes[0]!;
    cost += Math.max(0, firstIn.start - lineStart - 2);
    if (line.length >= 4 && notes.every((n) => n.start >= lineStart + m.barBeats - 1e-9 || n.start < lineStart)) cost += 3;
    notes.forEach((n, j) => {
      const s = line[j]!;
      const beat = m.ts === FOUR_FOUR ? n.start % m.barBeats : splitBeat(m.ts, n.start).beat;
      const heard = heardStressIn(m.ts, beat, n.duration, notes[j - 1]?.duration, notes[j + 1]?.duration);
      if (s.stress === '+' && s.lean !== '-' && heard === '-') cost += 3;
      if ((s.stress === '-' || s.lean === '-') && s.lean !== '+' && heard === '+' && n.duration >= 1) cost += 2;
      if (s.stress !== '+' && !s.endsWord) {
        const next = notes[j + 1];
        if (next && line[j + 1]!.stress === '+' && n.duration > next.duration) cost += 2;
      }
      if (s.stress !== '+' && j > 0 && line[j - 1]!.stress === '+' && !line[j - 1]!.endsWord && n.duration > notes[j - 1]!.duration) cost += 2;
    });
  });
  return cost;
}
