// Checks for lyrics written first (docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md, step 1): the
// words come before the notes, so there are no slots to fit; what is checked is what the recut needs and what makes
// the words good pop: dictionary words, lines of 4 to 11 syllables, ABCB rhymes, no rhyme word used twice unless it is
// a word of the title or the whole line repeats (owner, 2026-11-27), and an opening that does not start like one of
// the owner's recent songs. Messages are plain English for the language model.

import { segmentType } from '../arrangement-polish/segment-type.js';
import { rhymeScheme } from './lyric-lines.js';
import { pronounce, wordsOf, wordsRhyme } from './written-lyrics.js';

export const MIN_LINE_SYLLABLES = 4;
export const MAX_LINE_SYLLABLES = 11;
/** An opening is too close to a recent one when it starts with the same three words, or when this share of its words
 *  is in it. */
const SAME_START_WORDS = 3;
const OVERLAP_SHARE = 0.6;

/** Section types whose lines 3 and 4 are sung to the rhythm of lines 1 and 2 (owner, 2026-11-27: good songwriting
 *  repeats the shape of the first couplet in the second, in verses and choruses; a bridge breaks it). The recut
 *  follows it (recut.ts, `echo`); the words must then have about as many syllables, line for line. */
export const ECHO_TYPES: ReadonlySet<string> = new Set(['verse', 'chorus']);
/** How many syllables a line of a children's song may differ from its tune's notes (children-words.ts): with one either
 *  way, any two verses differ by at most two a line, which the tune takes in split or merged notes. */
export const TUNE_LINE_SLACK = 1;
/** How many syllables an echoing line may differ from the line it echoes. */
const ECHO_SLACK = 1;

export interface FreeLyricsProblem {
  /** Section type. */
  readonly type: string;
  /** 0-based line, −1 for the whole part. */
  readonly line: number;
  readonly message: string;
}

const norm = (w: string) => w.toLowerCase().replace(/[‘’`]/gu, "'").replace(/[^a-z']/gu, '');
/** A line's words alone: lines that differ in their capitals and punctuation only are the same line. */
export const bareLine = (line: string): string =>
  line.toLowerCase().replace(/[‘’`]/gu, "'").replace(/[^a-z']+/gu, ' ').trim();
const lastWord = (line: string) => norm(wordsOf(line).at(-1) ?? '');

/** What is wrong with the lyrics (`parts`: section type → lines, in song order; `lineCounts`: lines each part must
 *  have), empty when they are fine. */
export function checkFreeLyrics(
  parts: Readonly<Record<string, readonly string[]>>,
  lineCounts: Readonly<Record<string, number>>,
  title: string,
  recentOpenings: readonly string[],
  /** A genre's vocal space (recipe vocalSpace): every second line ends early, so it has at most this many syllables. */
  shortLineMaxSyllables?: number,
  /** The most syllables a line may have (a recipe's lyricLineMaxSyllables), instead of MAX_LINE_SYLLABLES. */
  maxLineSyllables: number = MAX_LINE_SYLLABLES,
  /** A children's song: by part, per line, the syllables of the tune it is sung to (`target`, its notes) and the counts
   *  the line may have (`min` to `max`: what the tune can take, children-words.ts tuneLineBounds, and what the verses
   *  sung to it can follow), instead of MIN..max; its lines need not echo. */
  tuneSyllables?: Readonly<Record<string, readonly { readonly target: number; readonly min: number; readonly max: number }[]>>,
): FreeLyricsProblem[] {
  if (maxLineSyllables < MIN_LINE_SYLLABLES) throw new Error(`checkFreeLyrics: a line maximum of ${maxLineSyllables} syllables is under the minimum ${MIN_LINE_SYLLABLES}`);
  const problems: FreeLyricsProblem[] = [];
  const titleWords = new Set(wordsOf(title).map(norm));
  for (const [type, count] of Object.entries(lineCounts)) {
    const lines = parts[type];
    if (!lines || lines.length !== count) {
      problems.push({ type, line: -1, message: `This part needs exactly ${count} lines, but ${lines?.length ?? 0} were written.` });
      continue;
    }
    const counted: (number | undefined)[] = [];
    lines.forEach((text, i) => {
      const words = wordsOf(text);
      const unknown = words.filter((w) => !pronounce(w));
      if (unknown.length > 0) {
        problems.push({ type, line: i, message: `These words are not in the pronunciation dictionary (use other, common English words): ${unknown.join(', ')}.` });
        return;
      }
      const n = words.reduce((a, w) => a + pronounce(w)!.phones.length, 0);
      const tune = tuneSyllables?.[type];
      if (tune) {
        const t = tune[i];
        if (t === undefined) throw new Error(`checkFreeLyrics: the tune of the ${type} has ${tune.length} lines, but line ${i + 1} was checked`);
        if (t.min > t.max) throw new Error(`checkFreeLyrics: line ${i + 1} of the ${type} may have no number of syllables (${t.min} to ${t.max})`);
        if (n < t.min || n > t.max) {
          const spelled = words.map((w) => pronounce(w)!.syllables.join('-').toLowerCase()).join(' ');
          const give = t.min === t.max ? `exactly ${t.min}` : t.target >= t.min && t.target <= t.max ? `${t.target} (${t.min} to ${t.max} at most)` : `${t.min} to ${t.max}`;
          problems.push({ type, line: i, message: `It has ${n} syllables (${spelled}), but it is sung to a tune with ${t.target} notes on this line, one per syllable: give it ${give} syllables.` });
          return;
        }
        counted[i] = n;
        return;
      }
      if (n < MIN_LINE_SYLLABLES || n > maxLineSyllables) {
        // Spelled out as sung (the model miscounts otherwise), with how far off it is.
        const spelled = words.map((w) => pronounce(w)!.syllables.join('-').toLowerCase()).join(' ');
        const fix = n > maxLineSyllables ? `remove at least ${n - maxLineSyllables} syllable${n - maxLineSyllables === 1 ? '' : 's'}` : `add at least ${MIN_LINE_SYLLABLES - n}`;
        problems.push({ type, line: i, message: `It has ${n} syllables (${spelled}); every line must have ${MIN_LINE_SYLLABLES} to ${maxLineSyllables}: ${fix}.` });
        return;
      }
      if (shortLineMaxSyllables !== undefined && i % 2 === 1 && n > shortLineMaxSyllables) {
        const spelled = words.map((w) => pronounce(w)!.syllables.join('-').toLowerCase()).join(' ');
        problems.push({ type, line: i, message: `It has ${n} syllables (${spelled}); every second line (lines 2, 4, 6 and so on) is short, so the singer can rest after it: at most ${shortLineMaxSyllables} syllables. Remove at least ${n - shortLineMaxSyllables}.` });
        return;
      }
      counted[i] = n;
    });
    // Lines 3 and 4 of each group of 4 are sung to the rhythm of lines 1 and 2.
    if (ECHO_TYPES.has(segmentType(type)) && !tuneSyllables?.[type]) {
      lines.forEach((text, i) => {
        if (i % 4 < 2) return;
        const a = counted[i - 2];
        const b = counted[i];
        if (a === undefined || b === undefined || Math.abs(a - b) <= ECHO_SLACK) return;
        const spelled = wordsOf(text).map((w) => pronounce(w)!.syllables.join('-').toLowerCase()).join(' ');
        problems.push({ type, line: i, message: `This line is sung to the same rhythm as line ${i - 1}, so it needs about as many syllables: line ${i - 1} has ${a}, this line has ${b} (${spelled}). Give it ${Math.max(MIN_LINE_SYLLABLES, a - ECHO_SLACK)} to ${Math.min(maxLineSyllables, a + ECHO_SLACK)} syllables, with the stressed syllables in about the same places as in line ${i - 1}.` });
      });
    }
    // Rhymes (ABCB): each line with the first line of its rhyme group.
    const scheme = rhymeScheme(lines.length);
    scheme.forEach((letter, i) => {
      const first = scheme.indexOf(letter);
      if (first === i) return;
      const a = lastWord(lines[first]!);
      const b = lastWord(lines[i]!);
      if (!a || !b || !pronounce(a) || !pronounce(b)) return;
      if (a === b) {
        if (titleWords.has(a) || bareLine(lines[first]!) === bareLine(lines[i]!)) return;
        problems.push({ type, line: i, message: `Lines ${first + 1} and ${i + 1} must rhyme, but both end on "${b}": the same word may end two lines only when it is a word of the song's title or the whole line is repeated. Rewrite line ${i + 1} so it ends on a different word that rhymes with "${a}".` });
      } else if (!wordsRhyme(a, b)) {
        problems.push({ type, line: i, message: `Lines ${first + 1} and ${i + 1} must rhyme, but "${a}" and "${b}" do not (a rhyme has the same vowel sound and a similar ending). Rewrite line ${i + 1}, or both lines, so they end on rhyming words.` });
      }
    });
  }
  // Across the song: a word ends two different lines only when it is a title word or the lines are the same.
  const seen = new Map<string, { type: string; line: number; text: string }>();
  for (const [type, lines] of Object.entries(parts)) {
    if (!(type in lineCounts)) continue;
    lines.forEach((text, i) => {
      const w = lastWord(text);
      if (!w || titleWords.has(w)) return;
      const before = seen.get(w);
      if (!before) {
        seen.set(w, { type, line: i, text });
        return;
      }
      if (bareLine(before.text) === bareLine(text)) return;
      const already = problems.some((p) => p.type === type && p.line === i);
      if (!already) problems.push({ type, line: i, message: `"${w}" already ends another line of the song; end this line on a different word (a word may end two lines only when it is a word of the title or the whole line is repeated).` });
    });
  }
  // The opening: the first line of the first part.
  const firstType = Object.keys(parts).find((t) => t in lineCounts);
  const opening = firstType ? parts[firstType]![0] : undefined;
  if (firstType && opening) {
    const mine = wordsOf(opening).map(norm);
    for (const recent of recentOpenings) {
      const theirs = wordsOf(recent).map(norm);
      const sameStart = mine.length >= SAME_START_WORDS && mine.slice(0, SAME_START_WORDS).join(' ') === theirs.slice(0, SAME_START_WORDS).join(' ');
      const shared = mine.filter((w) => theirs.includes(w)).length;
      if (sameStart || (mine.length > 0 && shared / mine.length >= OVERLAP_SHARE)) {
        problems.push({ type: firstType, line: 0, message: `The song's first line is too close to the first line of a recent song ("${recent}"). Start the song in a completely different way: another situation, another image, other words.` });
        break;
      }
    }
  }
  return problems;
}
