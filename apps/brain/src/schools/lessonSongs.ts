// The Music Production school's lesson songs: whole songs kept in the repo (data/school-songs/<id>.json) with the
// sung takes they use (data/school-takes/<sha256>.ogg), so a lesson plays the same on every machine.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseSong, type Song } from '@casperaki/song-schema';

/** The brain's data folder (apps/brain/data). */
export const BRAIN_DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));

const SONGS = 'school-songs';
const TAKES = 'school-takes';
/** A sung take is stored by the sha256 of its audio: the artifact's uri is vocal-take:<sha256>.ogg and the file is
 *  <sha256>.ogg in the takes folder (the same rule as the engine adapter and the casting video). */
const TAKE_URI = /^vocal-take:([0-9a-f]{64})\.ogg$/u;
const SONG_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;

function checkId(id: string): void {
  if (!SONG_ID.test(id)) throw new Error(`lesson song id "${id}" is not valid (letters, digits, - and _ only)`);
}

/** The sha256 of every sung take (and vocal FX patch) a song plays, in order, without repeats. */
export function songTakeShas(song: Song): string[] {
  const shas = new Set<string>();
  for (const a of song.aiArtifacts) {
    if (!a.output.uri.startsWith('vocal-take:')) continue;
    const m = TAKE_URI.exec(a.output.uri);
    if (!m) throw new Error(`the artifact ${a.id} has an unknown take uri "${a.output.uri}" (want vocal-take:<sha256>.ogg)`);
    shas.add(m[1]!);
  }
  return [...shas];
}

export function lessonSongIds(dataDir: string): string[] {
  const dir = join(dataDir, SONGS);
  return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length)).sort();
}

export function lessonSong(dataDir: string, id: string): Song {
  checkId(id);
  const file = join(dataDir, SONGS, `${id}.json`);
  if (!existsSync(file)) throw new Error(`unknown lesson song "${id}" (no ${file})`);
  try {
    return parseSong(JSON.parse(readFileSync(file, 'utf8')));
  } catch (err) {
    throw new Error(`lesson song "${id}" (${file}) is invalid: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Copies every data/school-takes/<sha>.ogg missing from takesDir (verifying the file's sha256 matches its name);
 *  throws when a lesson song uses a take that is in neither, or when takesDir is undefined and any song has takes. */
export function installSchoolTakes(dataDir: string, takesDir: string | undefined): { copied: number } {
  const needed = new Map<string, string>(); // sha -> a song that uses it
  for (const id of lessonSongIds(dataDir)) for (const sha of songTakeShas(lessonSong(dataDir, id))) if (!needed.has(sha)) needed.set(sha, id);
  if (needed.size === 0) return { copied: 0 };
  if (!takesDir) throw new Error(`lesson song "${[...needed.values()][0]}" has sung takes but BRAIN_VOCAL_TAKES_DIR is not set`);
  mkdirSync(takesDir, { recursive: true });
  let copied = 0;
  for (const [sha, songId] of needed) {
    const dest = join(takesDir, `${sha}.ogg`);
    if (existsSync(dest)) continue;
    const src = join(dataDir, TAKES, `${sha}.ogg`);
    if (!existsSync(src)) throw new Error(`lesson song "${songId}" uses the take ${sha}.ogg, which is in neither ${join(dataDir, TAKES)} nor ${takesDir}`);
    const actual = createHash('sha256').update(readFileSync(src)).digest('hex');
    if (actual !== sha) throw new Error(`${src} is not the take its name says: its sha256 is ${actual}`);
    copyFileSync(src, dest);
    copied += 1;
  }
  return { copied };
}
