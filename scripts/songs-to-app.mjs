// Adds songs made on the listening brain (listening-songs.mjs) to the live app, under its built-in sign-in, through its API.
// node scripts/songs-to-app.mjs <folder of song .json files> "<name>=<title>" ... (<name>: the file's name without .json, as
// listening-songs.mjs names it, e.g. ballad-3-4-a1)
import { constants } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';

const BASE = 'http://127.0.0.1:16500';
// The demo login opens only for a visitor the gateway names (X-Gateway-Login); this script talks to the brain directly.
const GATEWAY = { 'x-gateway-login': 'songs-to-app' };
const TAKES = `${homedir()}/casperaki-data`;
const [folder, ...songs] = process.argv.slice(2);
if (!folder || songs.length === 0) throw new Error('usage: songs-to-app.mjs <folder> "<name>=<title>" ...');
const login = /DEMO_CREDENTIALS = \{\s*email: '([^']+)',\s*password: '([^']+)'/u.exec(await readFile(new URL('../apps/brain/src/auth/demoAuth.ts', import.meta.url), 'utf8'));
if (!login) throw new Error('the demo login is not in demoAuth.ts');
const signedIn = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { ...GATEWAY, 'content-type': 'application/json' }, body: JSON.stringify({ email: login[1], password: login[2] }) });
if (!signedIn.ok) throw new Error(`sign-in: ${signedIn.status}`);
const cookie = signedIn.headers.get('set-cookie').split(';')[0];
async function json(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { ...GATEWAY, cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 800)}`);
  return res.json();
}
for (const item of songs) {
  const [name, title] = item.split('=');
  const text = await readFile(`${folder}/${name}.json`, 'utf8');
  const song = JSON.parse(text);
  for (const [, file] of new Set([...text.matchAll(/vocal-take:([0-9a-f]{64}\.[a-z0-9]+)/gu)].map((m) => m[1])).entries()) {
    await copyFile(`${TAKES}/melody-listening/vocal-takes/${file}`, `${TAKES}/vocal-takes/${file}`, constants.COPYFILE_EXCL).catch((e) => {
      if (e.code !== 'EEXIST') throw e; // the same take is there already
    });
  }
  const p = song.generator.params;
  // A placeholder the save replaces; always Bright Pop, since an empty Organic song fails (2026-12-04).
  const { id } = await json('POST', '/api/songs/empty', { genre: 'brightPop', key: p.key, bpm: p.bpm, title });
  const saved = await json('PUT', `/api/songs/${id}`, { song, title });
  const playback = await json('GET', `/api/songs/${saved.id}/playback`);
  console.log(`${title}: ${saved.id}, playback ${Object.keys(playback).join(' ')}`);
}
