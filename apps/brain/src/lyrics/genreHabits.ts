// How a song's lyrics are built, as sentences for the lyric writer: a few hand-written ones, and where the lines are
// stressed, measured from the genre's reference songs (@casperaki/arrangement data/vocals/habits.json) or the melody
// style's (melody-styles.json). docs/superpowers/specs/2026-12-04-catchier-melodies-design.md, "Lyrics by genre", and
// 2026-12-05-melody-styles-design.md, "Words belong to the style".

import { createHash } from 'node:crypto';

import { bareLine, habitGroup, LINE_FORMS, loadHabits, loadMelodyStyles, type HabitGroup, type LineForm } from '@casperaki/arrangement';
import type { MelodyStyle } from '@casperaki/song-schema/melody-styles';

const WRITTEN: Readonly<Record<HabitGroup, readonly string[]>> = {
  luke: ['Lines are rhythmic, like something shouted at a party.', 'One cheeky phrase comes back again and again in the chorus.'],
  martin: [
    'Lines that answer each other (lines 1 and 3, lines 2 and 4) have the same number of syllables and the same stressed beats, even if the grammar has to bend a little.',
    'The title lands at the start or the end of the chorus, and comes back in its last line.',
  ],
  sheeran: ['Lines are conversational, as if telling a friend a story, with small everyday details.', 'The chorus is simpler than the verse: one feeling, in plain words.'],
  // No limit on the verse's words: the owner had Dance's lyrics written as Bright Pop's (2026-12-03).
  guetta: ['The verse paints one simple picture, in words anyone would use.'],
  schlager: ['Everything rhymes cleanly and is easy to sing along to on first hearing.', 'The chorus says one big, warm feeling and repeats its first line.'],
  latin: ['Rhythmic phrases about dancing, heat and closeness, with words that repeat for their sound.'],
  rock: ['Direct, defiant lines with strong verbs. The chorus is one statement, repeated.'],
  urban: ['Lines talk more than they sing, with rhymes inside the line as well as at its end, and short phrases that repeat.'],
};

/** The same for a song with a melody style: the genre's tone, without what it says about repeating, which is the style's. */
const TONE: Readonly<Record<HabitGroup, readonly string[]>> = {
  luke: ['Lines are rhythmic, like something shouted at a party.'],
  martin: ['Lines are bright and direct, and easy to picture.'],
  sheeran: WRITTEN.sheeran,
  guetta: WRITTEN.guetta,
  schlager: ['Everything rhymes cleanly and is easy to sing along to on first hearing.', 'The chorus says one big, warm feeling.'],
  latin: ['Rhythmic phrases about dancing, heat and closeness.'],
  rock: ['Direct, defiant lines with strong verbs.'],
  urban: ['Lines talk more than they sing, with rhymes inside the line as well as at its end.'],
};

/** From this overlap of their stressed beats on, neighbouring lines are asked to match. */
const NEIGHBOURS_MATCH = 0.5;

/** How a chorus repeats (owner 2026-12-04: "the choruses need to be more repetitive"), per group of four lines: the same
 *  letter is the same line, word for word. Drawn per song. */
export type ChorusForm = LineForm;
/** Forms that a style's own songs sometimes have, but that contradict what its name promises. */
const NOT_IN: Readonly<Record<MelodyStyle, readonly LineForm[]>> = {
  shortAndSweet: [],
  oneLineLoop: ['AABC', 'ABCD'],
  growingTune: ['AAAB', 'AABA', 'ABAB'],
  smoothFlow: ['AAAB', 'AABA', 'ABAB'],
  schlager: [],
};

/** The form of a song's chorus, drawn by the song's seed: mostly a four-bar tune sung twice, as in Dr. Luke's choruses
 *  (docs/77), or as often as in the songs of its melody style. */
export const chorusFormOf = (seed: string | number, style?: MelodyStyle): ChorusForm => {
  const r = createHash('sha256').update(`chorus form ${seed}`).digest().readUInt32BE() / 2 ** 32;
  if (!style) return r < 0.65 ? 'ABAB' : r < 0.85 ? 'AAAB' : 'AABA';
  const { forms } = loadMelodyStyles()[style].lyrics;
  const fitting = LINE_FORMS.filter((f) => !NOT_IN[style].includes(f));
  let left = r * fitting.reduce((a, f) => a + forms[f], 0);
  return fitting.find((f) => (left -= forms[f]) < 0)!;
};

const FORM_TEXT: Readonly<Record<ChorusForm, string>> = {
  AAAB: 'lines 1, 2 and 3 are the same line, word for word, and line 4 answers it',
  AABA: 'lines 1, 2 and 4 are the same line, word for word, and line 3 is different',
  ABAB: 'lines 1 and 3 are the same line, word for word, and lines 2 and 4 are another line, also the same word for word',
  ABAC: 'lines 1 and 3 are the same line, word for word, and lines 2 and 4 are two different lines',
  AABC: 'lines 1 and 2 are the same line, word for word, and lines 3 and 4 are two different lines',
  ABCD: 'all four lines are different, each taking the thought further, and line 4 has the title again',
};

/** About how many syllables a style's lines have. */
const lineLength = (syllables: number) => `${Math.round(syllables) - 1} to ${Math.round(syllables) + 1}`;

export const chorusFormText = (form: ChorusForm, style?: MelodyStyle): string =>
  style
    ? `In every group of four chorus lines, ${FORM_TEXT[form]}. Line 1 contains the title, its words together and in order. Every chorus line is one phrase sung in one go: ${lineLength(loadMelodyStyles()[style].lyrics.chorus.syllables)} syllables, and no phrase of two or more words comes twice inside a line.`
    : `The chorus is very repetitive, so people can sing it after hearing it once. In every group of four chorus lines, ${FORM_TEXT[form]}. Line 1 contains the title, its words together and in order. Every chorus line is one phrase sung in one go: 7 to 10 syllables, and no phrase of two or more words comes twice inside a line (the whole line comes back instead).`;

const bare = (line: string) => bareLine(line).split(' ');
const pairsOf = (words: readonly string[]) => words.slice(1).map((w, k) => `${words[k]} ${w}`);

/** Where a chorus does not follow its form, in words for the lyric writer (0-based lines). */
export function chorusProblems(lines: readonly string[], form: ChorusForm, title: string, style?: MelodyStyle): { readonly line: number; readonly message: string }[] {
  // A title may repeat a phrase ("Round and Round and Round").
  const titlePairs = pairsOf(bare(title));
  const inTitle = titlePairs.filter((p, k) => titlePairs.indexOf(p) !== k);
  return lines.flatMap((text, i) => {
    const words = bare(text);
    const pairs = pairsOf(words);
    const twice = pairs.find((p, k) => p.split(' ')[0] !== p.split(' ')[1] && pairs.indexOf(p) !== k && !inTitle.includes(p));
    const comesBack = !style || form.split(form[i % 4]!).length > 2;
    if (twice) return [{ line: i, message: `"${twice}" comes twice inside this line. Say the phrase once${comesBack ? '; the whole line is repeated as a line of its own' : ', and finish the line with other words'}.` }];
    const group = i - (i % 4);
    const like = group + form.indexOf(form[i % 4]!);
    // In a melody style, lines with letters of their own are lines of their own (a tune that develops needs new words).
    const same = style && like === i ? lines.slice(group, i).findIndex((other) => bare(other).join(' ') === words.join(' ')) : -1;
    if (same >= 0) return [{ line: i, message: `It is the same as line ${group + same + 1} of the chorus; write a different line here.` }];
    if (like === i || like >= lines.length || bare(lines[like]!).join(' ') === words.join(' ')) return [];
    return [{ line: i, message: `It must be exactly the same line as line ${like + 1} of the chorus, word for word.` }];
  });
}

/** The sentences about a genre (a generator genre id), in the song's melody style; an unknown genre is an error. */
export function lyricHabits(genre: string, style?: MelodyStyle): readonly string[] {
  const group = habitGroup(genre);
  const { verse, chorus } = style ? loadMelodyStyles()[style].lyrics : loadHabits()[group].stress;
  const inTen = (x: number) => Math.round(x * 10);
  const matching = [...(verse.neighbours >= NEIGHBOURS_MATCH ? ['verse'] : []), ...(chorus.neighbours >= NEIGHBOURS_MATCH ? ['chorus'] : [])];
  return [
    ...(style ? TONE : WRITTEN)[group],
    `Verse lines have ${Math.round(verse.syllables) - 2} to ${Math.round(verse.syllables)} syllables.`,
    `How lines begin: about ${inTen(verse.runUp)} in 10 verse lines and ${inTen(chorus.runUp)} in 10 chorus lines start with one or two unstressed syllables that lead into the first stressed one ("I was WAITing", "and you KNOW"). The other lines start straight on a stressed syllable ("HOLD me", "NObody").`,
    ...(matching.length > 0 ? [`In the ${matching.join(' and the ')}, lines next to each other have their stressed syllables in the same places.`] : []),
  ];
}
