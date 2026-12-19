// The brain's routes on songs in 3/4 and 6/8 (task 14 of docs/superpowers/plans/2026-12-19-three-four-six-eight):
// the AI's melody checked against the song's metre at the route's edge, and Detect chords (the hum chord fitter, which
// fits common-time melodies) and Write melody with Hum (a common-time hum) refused plainly on a waltz or a jig.
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

interface Harness { url: string; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store: SongsStore = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })),
  };
}

const fixture = (name: string): Song =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../packages/song-schema/test/fixtures/metre/${name}.json`, import.meta.url)), 'utf8')) as Song;
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('routes on songs in 3/4 and 6/8', () => {
  let h: Harness;
  beforeAll(async () => { h = await boot(); });
  afterAll(async () => { await h.stop(); });

  it("the AI's melody with four chords a bar for the waltz: 400, saying a bar takes three", async () => {
    const waltz = fixture('waltz-3-4');
    const ai = { types: ['chorus'], sections: { chorus: { chords: [['C', 'C', 'G', 'G']], vocal: [{ start: 0, duration: 1, midi: 72 }] } } };
    const r = await post(`${h.url}/api/tracks/edit`, { song: waltz, op: { kind: 'applyAiMelody', ai } });
    expect(r.status).toBe(400);
    const body = (await r.json()) as { error: string; message: string };
    expect(body.error).toBe('bad_ai_section');
    expect(body.message).toMatch(/^The AI's melody does not fit this 3\/4 song \(each bar takes 3 chords\)/u);
  });

  it("is checked at the edge: with words written first, the wrong chord count is still what is refused", async () => {
    const ai = { types: ['chorus'], sections: { chorus: { chords: [['C', 'C', 'G', 'G']], vocal: [{ start: 0, duration: 1, midi: 72 }] } } };
    const r = await post(`${h.url}/api/tracks/edit`, { song: fixture('waltz-3-4'), op: { kind: 'applyAiMelody', lyricsFirst: { chorus: ['sing it out tonight'] }, ai } });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe('bad_ai_section');
  });

  it("the AI's melody with three chords a bar for the jig: 400, saying a bar takes two", async () => {
    const ai = { types: ['chorus'], sections: { chorus: { chords: [['G', 'G', 'D']], vocal: [{ start: 0, duration: 1, midi: 67 }] } } };
    const r = await post(`${h.url}/api/tracks/edit`, { song: fixture('jig-6-8'), op: { kind: 'applyAiMelody', ai } });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { message: string }).message).toMatch(/^The AI's melody does not fit this 6\/8 song \(each bar takes 2 chords\)/u);
  });

  it('Detect chords on the waltz and the jig: 400, it finds chords for 4/4 songs only', async () => {
    for (const [name, ts] of [['waltz-3-4', '3/4'], ['jig-6-8', '6/8']] as const) {
      const r = await post(`${h.url}/api/tracks/chord-fit`, { song: fixture(name), section: 'verse1' });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: 'chord_fit_metre', message: `Detect chords finds chords for 4/4 songs only: this song is in ${ts}.` });
    }
  });

  it('Write melody with Hum on the waltz and the jig: 400 hum_metre, the song unchanged', async () => {
    for (const [name, ts] of [['waltz-3-4', '3/4'], ['jig-6-8', '6/8']] as const) {
      const song = fixture(name);
      const notes = Array.from({ length: 8 }, (_, i) => ({ start: i * 4, duration: 2, midi: 67 }));
      const r = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'applyHummedMelody', type: 'chorus', bars: 8, notes } });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: 'hum_metre', message: `A hummed melody is in 4/4 (8 bars of four beats), but this song is in ${ts}. Hum a melody for a 4/4 song.` });
    }
  });
});
