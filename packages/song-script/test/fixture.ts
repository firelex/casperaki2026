// The reference song (a real generated song: Bass and Drums as plain notes, Pad as chords, Synths as notes that
// follow the chords, Guitar as guitar events, three sung tracks), read fresh for every test.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Song } from '@casperaki/song-schema';

const PATH = fileURLToPath(new URL('../../../reference-songs/casper-pop-new-arrangement-12-no-bridge-claps/song.json', import.meta.url));
const TEXT = readFileSync(PATH, 'utf8');

export function referenceSong(): Song {
  return JSON.parse(TEXT) as Song;
}
