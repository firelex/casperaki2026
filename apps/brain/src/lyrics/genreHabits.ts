// How a genre's lyrics are built, as sentences for the lyric writer: a few hand-written ones, and where the lines are
// stressed, measured from the genre's reference songs (@casperaki/arrangement data/vocals/habits.json).
// docs/superpowers/specs/2026-12-04-catchier-melodies-design.md, "Lyrics by genre".

import { createHash } from 'node:crypto';

import { bareLine, habitGroup, loadHabits, type HabitGroup } from '@casperaki/arrangement';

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

/** From this overlap of their stressed beats on, neighbouring lines are asked to match. */
const NEIGHBOURS_MATCH = 0.5;

/** How a chorus repeats (owner 2026-12-04: "the choruses need to be more repetitive"), per group of four lines: the same
 *  letter is the same line, word for word. Drawn per song. */
export const CHORUS_FORMS = ['AAAB', 'AABA', 'ABAB'] as const;
export type ChorusForm = (typeof CHORUS_FORMS)[number];
/** The form of a song's chorus, drawn by the song's seed: mostly a four-bar tune sung twice, as in Dr. Luke's choruses (docs/77). */
export const chorusFormOf = (seed: string | number): ChorusForm => {
  const r = createHash('sha256').update(`chorus form ${seed}`).digest().readUInt32BE() / 2 ** 32;
  return r < 0.65 ? 'ABAB' : r < 0.85 ? 'AAAB' : 'AABA';
};

const FORM_TEXT: Readonly<Record<ChorusForm, string>> = {
  AAAB: 'lines 1, 2 and 3 are the same line, word for word, and line 4 answers it',
  AABA: 'lines 1, 2 and 4 are the same line, word for word, and line 3 is different',
  ABAB: 'lines 1 and 3 are the same line, word for word, and lines 2 and 4 are another line, also the same word for word',
};

export const chorusFormText = (form: ChorusForm): string =>
  `The chorus is very repetitive, so people can sing it after hearing it once. In every group of four chorus lines, ${FORM_TEXT[form]}. Line 1 contains the title, its words together and in order. Every chorus line is one phrase sung in one go: 7 to 10 syllables, and no phrase of two or more words comes twice inside a line (the whole line comes back instead).`;

const bare = (line: string) => bareLine(line).split(' ');
const pairsOf = (words: readonly string[]) => words.slice(1).map((w, k) => `${words[k]} ${w}`);

/** Where a chorus does not follow its form, in words for the lyric writer (0-based lines). */
export function chorusProblems(lines: readonly string[], form: ChorusForm, title: string): { readonly line: number; readonly message: string }[] {
  // A title may repeat a phrase ("Round and Round and Round").
  const titlePairs = pairsOf(bare(title));
  const inTitle = titlePairs.filter((p, k) => titlePairs.indexOf(p) !== k);
  return lines.flatMap((text, i) => {
    const words = bare(text);
    const pairs = pairsOf(words);
    const twice = pairs.find((p, k) => p.split(' ')[0] !== p.split(' ')[1] && pairs.indexOf(p) !== k && !inTitle.includes(p));
    if (twice) return [{ line: i, message: `"${twice}" comes twice inside this line. Say the phrase once; the whole line is repeated as a line of its own.` }];
    const group = i - (i % 4);
    const like = group + form.indexOf(form[i % 4]!);
    if (like === i || like >= lines.length || bare(lines[like]!).join(' ') === words.join(' ')) return [];
    return [{ line: i, message: `It must be exactly the same line as line ${like + 1} of the chorus, word for word.` }];
  });
}

/** The sentences about a genre (a generator genre id); an unknown genre is an error. */
export function lyricHabits(genre: string): readonly string[] {
  const group = habitGroup(genre);
  const { verse, chorus } = loadHabits()[group].stress;
  const inTen = (x: number) => Math.round(x * 10);
  const matching = [...(verse.neighbours >= NEIGHBOURS_MATCH ? ['verse'] : []), ...(chorus.neighbours >= NEIGHBOURS_MATCH ? ['chorus'] : [])];
  return [
    ...WRITTEN[group],
    `Verse lines have ${Math.round(verse.syllables) - 2} to ${Math.round(verse.syllables)} syllables.`,
    `How lines begin: about ${inTen(verse.runUp)} in 10 verse lines and ${inTen(chorus.runUp)} in 10 chorus lines start with one or two unstressed syllables that lead into the first stressed one ("I was WAITing", "and you KNOW"). The other lines start straight on a stressed syllable ("HOLD me", "NObody").`,
    ...(matching.length > 0 ? [`In the ${matching.join(' and the ')}, lines next to each other have their stressed syllables in the same places.`] : []),
  ];
}
