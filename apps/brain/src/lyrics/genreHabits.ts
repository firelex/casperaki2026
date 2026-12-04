// How a genre's lyrics are built, as sentences for the lyric writer: a few hand-written ones, and where the lines are
// stressed, measured from the genre's reference songs (@casperaki/arrangement data/vocals/habits.json).
// docs/superpowers/specs/2026-12-04-catchier-melodies-design.md, "Lyrics by genre".

import { genreRecipe } from '@casperaki/song-schema';
import { habitGroup, loadHabits, type HabitGroup } from '@casperaki/arrangement';

const WRITTEN: Readonly<Record<HabitGroup, readonly string[]>> = {
  luke: ['Lines are short and rhythmic, like something shouted at a party.', 'One cheeky phrase comes back again and again in the chorus.'],
  martin: [
    'Lines that answer each other (lines 1 and 3, lines 2 and 4) have the same number of syllables and the same stressed beats, even if the grammar has to bend a little.',
    'The title lands at the start or the end of the chorus, and comes back in its last line.',
  ],
  sheeran: ['Lines are conversational, as if telling a friend a story, with small everyday details.', 'The chorus is simpler than the verse: one feeling, in plain words.'],
  // No limit on the words: the owner had Dance's lyrics written as Bright Pop's (2026-12-03).
  guetta: ['The verse paints one simple picture, in words anyone would use.'],
  schlager: ['Everything rhymes cleanly and is easy to sing along to on first hearing.', 'The chorus says one big, warm feeling and repeats its first line.'],
  latin: ['Short, rhythmic phrases about dancing, heat and closeness, with words that repeat for their sound.'],
  rock: ['Direct, defiant lines with strong verbs. The chorus is one statement, repeated.'],
  urban: ['Lines talk more than they sing, with rhymes inside the line as well as at its end, and short phrases that repeat.'],
};

/** From this overlap of their stressed beats on, neighbouring lines are asked to match. */
const NEIGHBOURS_MATCH = 0.5;

/** The sentences about a genre (a generator genre id); an unknown genre is an error. */
export function lyricHabits(genre: string): readonly string[] {
  const group = habitGroup(genre);
  const { verse, chorus } = loadHabits()[group].stress;
  const inTen = (x: number) => Math.round(x * 10);
  const recipe = genreRecipe(genre);
  const matching = [...(verse.neighbours >= NEIGHBOURS_MATCH ? ['verse'] : []), ...(chorus.neighbours >= NEIGHBOURS_MATCH ? ['chorus'] : [])];
  return [
    ...WRITTEN[group],
    // A recipe with its own line lengths keeps them.
    ...(recipe?.lyricLineMaxSyllables === undefined && recipe?.vocalSpace === undefined
      ? [`Lines have about ${Math.round(verse.syllables)} syllables in the verse and about ${Math.round(chorus.syllables)} in the chorus.`]
      : []),
    `How lines begin: about ${inTen(verse.runUp)} in 10 verse lines and ${inTen(chorus.runUp)} in 10 chorus lines start with one or two unstressed syllables that lead into the first stressed one ("I was WAITing", "and you KNOW"). The other lines start straight on a stressed syllable ("HOLD me", "NObody").`,
    ...(matching.length > 0 ? [`In the ${matching.join(' and the ')}, lines next to each other have their stressed syllables in the same places.`] : []),
  ];
}
