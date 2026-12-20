// Makes sung songs on the listening brain (scripts/listening-brain.sh): generate, Write melody, Write lyrics, Sing, render.
// node scripts/listening-songs.mjs <out folder> <singer id> <genre:key:bpm:seed:title[:melody style[:metre]]> ... (the lyrics are built on
// the title; an empty melody style is none; metre 3/4 or 6/8 asks for the song in it, absent the genre draws). Each song
// <name> = <genre>[-<melody style>][-3-4|-6-8]-<seed>: <name>.json, <name>-mastered.mp3 and <name>-unmastered.mp3.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const BASE = 'http://127.0.0.1:16599';
const [out, singerId, ...songs] = process.argv.slice(2);
if (!out || !singerId || songs.length === 0) throw new Error('usage: listening-songs.mjs <out folder> <singer id> <genre:key:bpm:seed:title[:melody style[:metre]]> ...');
await mkdir(out, { recursive: true });
const source = await readFile(new URL('../apps/brain/src/auth/demoAuth.ts', import.meta.url), 'utf8');
const login = /DEMO_CREDENTIALS = \{\s*email: '([^']+)',\s*password: '([^']+)'/u.exec(source);
if (!login) throw new Error('the demo login is not in demoAuth.ts');
const signedIn = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: login[1], password: login[2] }) });
if (!signedIn.ok) throw new Error(`sign-in: ${signedIn.status}`);
const cookie = signedIn.headers.get('set-cookie').split(';')[0];

async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 600)}`);
  return res;
}
const json = async (...a) => (await call(...a)).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs a background task and applies its result; the saved song. */
async function task(body) {
  const { task: started } = await json('POST', '/api/tasks', body);
  for (;;) {
    const now = (await json('GET', '/api/tasks')).tasks.find((t) => t.id === started.id);
    if (!now) throw new Error(`${body.kind}: the task is gone`);
    if (['failed', 'cancelled'].includes(now.state)) throw new Error(`${body.kind} ${now.state}: ${JSON.stringify(now).slice(0, 800)}`);
    if (!['queued', 'running'].includes(now.state)) break;
    await wait(3000);
  }
  const { songId } = await json('POST', `/api/tasks/${started.id}/apply`);
  return { id: songId, song: (await json('GET', `/api/songs/${songId}`)).song };
}

async function make(spec) {
  const [genre, key, bpm, seed, title, melodyStyle, timeSignature] = spec.split(':');
  if (!title) throw new Error(`${spec}: no title`);
  if (timeSignature !== undefined && !['3/4', '6/8'].includes(timeSignature)) throw new Error(`${spec}: metre ${timeSignature} (3/4 or 6/8)`);
  // A file name per song: two songs of one genre (or style) differ in their seed, and a 3/4 or 6/8 song says its metre.
  if (!/^[\w.-]+$/u.test(seed)) throw new Error(`${spec}: the seed ${seed} goes into the file names: letters, digits, . _ - only`);
  const name = [genre, melodyStyle || undefined, timeSignature?.replace('/', '-'), seed].filter((x) => x !== undefined).join('-');
  const log = (s) => console.log(`${new Date().toISOString().slice(11, 19)} ${name}: ${s}`);
  const made = await json('POST', '/api/songs/generate', { genre, key, bpm: Number(bpm), seed, title, ...(melodyStyle ? { params: { melodyStyle } } : {}), ...(timeSignature ? { timeSignature } : {}) });
  const { song } = await json('POST', '/api/tracks/edit', { song: made.song, op: { kind: 'writeMelody' } });
  const worded = await task({ kind: 'writeLyrics', songId: made.id, song });
  log('lyrics written');
  const sung = await task({ kind: 'sing', songId: worded.id, song: worded.song, singerId });
  log('sung');
  await writeFile(`${out}/${name}.json`, JSON.stringify(sung.song));
  await call('POST', `/api/songs/${sung.id}/render`);
  for (;;) {
    const r = await json('GET', `/api/songs/${sung.id}/render`);
    const state = r.state ?? r.render?.state;
    if (state === 'done') break;
    if (!['queued', 'running'].includes(state)) throw new Error(`render: ${JSON.stringify(r).slice(0, 600)}`);
    await wait(3000);
  }
  await writeFile(`${out}/${name}-mastered.mp3`, Buffer.from(await (await call('GET', `/api/songs/${sung.id}/render.mp3`)).arrayBuffer()));
  await writeFile(`${out}/${name}-unmastered.mp3`, Buffer.from(await (await call('GET', `/api/songs/${sung.id}/render-unmastered.mp3`)).arrayBuffer()));
  log(`saved ${out}/${name}-mastered.mp3 and -unmastered.mp3 (song ${sung.id})`);
}
const results = await Promise.allSettled(songs.map(make));
results.forEach((r, i) => r.status === 'rejected' && console.error(`FAILED ${songs[i]}: ${r.reason.stack}`));
process.exitCode = results.some((r) => r.status === 'rejected') ? 1 : 0;
