// Turns a song from the brain's store into a lesson song of the Music Production school.
//   pnpm -C apps/brain exec tsx scripts/export-school-song.ts <projectSongId> <lessonSongId>
// Reads the store at BRAIN_SONGS_DB_PATH (as the brain does) and the takes at BRAIN_VOCAL_TAKES_DIR; writes
// data/school-songs/<lessonSongId>.json and copies the takes the song uses into data/school-takes/.

import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { canonicalStringifySong } from '@casperaki/song-schema';

import { loadConfig } from '../src/config.js';
import { BRAIN_DATA_DIR } from '../src/schools/lessonSongs.js';
import { songTakeShas } from '../src/takeUri.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

export function exportSchoolSong(store: SongsStore, takesDir: string | undefined, dataDir: string, projectSongId: string, lessonSongId: string): { takes: number } {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(lessonSongId)) throw new Error(`lesson song id "${lessonSongId}" is not valid (letters, digits, - and _ only)`);
  const stored = store.get(projectSongId);
  if (!stored) throw new Error(`unknown song id "${projectSongId}": the store has no such song`);
  const shas = songTakeShas(stored.song);
  if (shas.length > 0 && !takesDir) throw new Error(`song ${projectSongId} has sung takes but BRAIN_VOCAL_TAKES_DIR is not set`);
  for (const sha of shas) {
    const src = join(takesDir!, `${sha}.ogg`);
    if (!existsSync(src)) throw new Error(`song ${projectSongId} uses the take ${sha}.ogg, which is missing from ${takesDir}`);
  }
  mkdirSync(join(dataDir, 'school-songs'), { recursive: true });
  mkdirSync(join(dataDir, 'school-takes'), { recursive: true });
  for (const sha of shas) copyFileSync(join(takesDir!, `${sha}.ogg`), join(dataDir, 'school-takes', `${sha}.ogg`));
  writeFileSync(join(dataDir, 'school-songs', `${lessonSongId}.json`), canonicalStringifySong(stored.song, 2) + '\n');
  return { takes: shas.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [projectSongId, lessonSongId] = process.argv.slice(2);
  if (!projectSongId || !lessonSongId) throw new Error('usage: export-school-song.ts <projectSongId> <lessonSongId>');
  const config = loadConfig();
  const store = openSongsStore({ path: config.songsDbPath });
  try {
    const { takes } = exportSchoolSong(store, config.vocalTakesDir, BRAIN_DATA_DIR, projectSongId, lessonSongId);
    console.log(`wrote data/school-songs/${lessonSongId}.json and ${takes} take(s)`);
  } finally {
    store.close();
  }
}
