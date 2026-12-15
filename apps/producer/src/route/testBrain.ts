// The test brain (apps/producer/scripts/test-brain.sh): the only brain the producer may write projects on.
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The songs database of the test brain (a copy of the live one). */
export const TEST_BRAIN_SONGS_DB = join(homedir(), 'casperaki-data', 'producer-test', 'songs.sqlite');

/** Throws unless the brain writes the test brain's songs database (as GET /api/producer/songs-db, the brain itself,
 *  says): the route check writes a template project, the rehearsal deletes projects and saves edits. */
export function requireTestBrain(songsDbPath: string): void {
  if (songsDbPath !== TEST_BRAIN_SONGS_DB) throw new Error(`The route check, the rehearsal and route episodes run only on the test brain (scripts/test-brain.sh): this brain writes ${songsDbPath}, not the test brain's copy ${TEST_BRAIN_SONGS_DB}`);
}
