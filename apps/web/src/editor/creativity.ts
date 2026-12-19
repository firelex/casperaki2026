// The ways a song or its melody gets written (owner 2026-12-18, 2026-12-19; docs/superpowers/specs/
// 2026-12-19-write-melody-three-ways-design.md): New song's Creativity and Write melody's.
import { aiSongOffered, humSongOffered } from '@casperaki/song-schema/genres';

/** New song's ways in: Casperaki with the melody shown or the backing track only, AI, Hum. */
export type Creativity = 'casperakiMelody' | 'casperaki' | 'ai' | 'hum';

export const CREATIVITY: ReadonlyArray<{ value: Creativity; label: string; blurb: string }> = [
  { value: 'casperakiMelody', label: 'Casperaki (backing track and melody)', blurb: 'Casperaki writes the song with its melody on the Vocal track, played by piano until it is sung.' },
  { value: 'casperaki', label: 'Casperaki (backing track only)', blurb: 'The quickest: the backing track with an empty Vocal track. Write melody adds one later.' },
  { value: 'ai', label: 'AI', blurb: 'Lyrics first; the AI writes the form, chords and melody to them, and Casperaki builds the backing. About a minute or two.' },
  { value: 'hum', label: 'Hum', blurb: 'Hum or sing your tune; Casperaki finds its chords and writes the song around it.' },
];

/** Whether a creativity is offered for a genre: AI only where aiSongOffered, Hum only where humSongOffered (neither for
 *  a children's song). */
const offered = (value: string, genre: string): boolean => (value === 'ai' ? aiSongOffered(genre) : value === 'hum' ? humSongOffered(genre) : true);

/** The New song creativities offered for a genre. */
export const creativitiesFor = (genre: string): typeof CREATIVITY => CREATIVITY.filter((c) => offered(c.value, genre));

/** Write melody's ways: Casperaki, AI, Hum. */
export type MelodyCreativity = 'casperaki' | 'ai' | 'hum';

export const MELODY_CREATIVITY: ReadonlyArray<{ value: MelodyCreativity; label: string; blurb: string }> = [
  { value: 'casperaki', label: 'Casperaki', blurb: 'A new melody for the sections you choose. Every section of a kind shares its melody, and their words go; the others keep theirs.' },
  { value: 'ai', label: 'AI', blurb: "The AI writes the melody to the sections' words (written first where there are none), with chords of its own there; the backing plays the new chords. About a minute or two." },
  { value: 'hum', label: 'Hum', blurb: 'Hum or sing the melody of one kind of section, as on the Hum a song page; every section of that kind takes it, and it keeps its chords.' },
];

/** The Write melody creativities offered for a genre. */
export const melodyCreativitiesFor = (genre: string): typeof MELODY_CREATIVITY => MELODY_CREATIVITY.filter((c) => offered(c.value, genre));
