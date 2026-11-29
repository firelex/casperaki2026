// The musicVideoShotList task (docs/superpowers/plans/2026-11-29-music-video-shot-list.md, Task 8): DeepSeek writes the
// treatment and the choruses' shot list in the background; the result is kept in the task and as shot-list.json.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong } from '@casperaki/song-schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EventHub } from '../src/events.js';
import type { ChatModel } from '../src/llm/chatModel.js';
import { musicVideoFacts } from '../src/musicVideo/facts.js';
import { hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { BackgroundTasks, TaskError } from '../src/tasks/tasks.js';

const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'music-video-2' });
const facts = musicVideoFacts(song, 'Casper Pop');
const songId = 'abcdef0123456789';

/** A fake model whose answers pass the writer's checks (one shot a bar), or fail with `bad`. */
function fakeChat(bad = false): ChatModel {
  return {
    complete: async (messages) => {
      if (messages[0]!.content.includes('treatment')) {
        return JSON.stringify({ contact: 'Sam', sections: facts.sections.map((s) => ({ name: s.name, time: 'now', setting: 'neon', happens: 'dancing' })) });
      }
      if (bad) return 'no idea';
      const name = /THE SECTION: ([A-Za-z0-9]+)/u.exec(messages[1]!.content)![1]!;
      const bars = facts.sections.find((s) => s.name === name)!.bars;
      return JSON.stringify({
        shots: Array.from({ length: bars }, (_, i) => ({ from: { bar: i, beat: 0 }, to: { bar: i + 1, beat: 0 }, set: 'neonChorus', cast: [{ who: 'singer', mark: 'front', action: 'sing' }], camera: 'auto' })),
      });
    },
  };
}

let dir: string;
let store: SongsStore;
const tasksWith = (chat: ChatModel | undefined) =>
  new BackgroundTasks({ store, events: new EventHub(), hash: hashCanonical, clock: () => new Date().toISOString(), ...(chat ? { musicVideo: { chat, filesDir: dir } } : {}) });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'music-video-'));
  store = openSongsStore({ path: ':memory:' });
  const canonical = canonicalStringifySong(song, 2);
  store.put({ id: songId, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
  store.upsertProject({ ownerId: 'me', songId, title: 'Casper Pop', createdAt: 't', updatedAt: 't' });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const refused = (f: () => unknown, status: number, code: string) => {
  try {
    f();
  } catch (err) {
    expect(err).toBeInstanceOf(TaskError);
    expect((err as TaskError).status).toBe(status);
    expect((err as TaskError).code).toBe(code);
    return;
  }
  throw new Error(`expected a ${status} ${code}`);
};

describe('writing a music video shot list', () => {
  it('writes the treatment and every section in the background, done with the list, kept as shot-list.json', async () => {
    const tasks = tasksWith(fakeChat());
    const task = tasks.startMusicVideoShotList('me', songId, { dancers: 2 });
    expect(task.kind).toBe('musicVideoShotList');
    refused(() => tasks.startMusicVideoShotList('me', songId, { dancers: 2 }), 409, 'already_running');
    await tasks.idle();
    const done = store.getTask('me', task.id)!;
    expect(done.state).toBe('done');
    const result = done.result as { treatment: { contact: string }; shotList: { shots: unknown[] }; dancers: number };
    expect(result.treatment.contact).toBe('Sam');
    expect(result.dancers).toBe(2);
    // The whole song is filmed (2026-11-29 design): one shot a bar in every section.
    expect(result.shotList.shots.length).toBe(facts.sections.reduce((n, s) => n + s.bars, 0));
    const file = join(dir, task.id, 'shot-list.json');
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(result);
  });
  it('fails with the writer\'s message when the answer is no good', async () => {
    const tasks = tasksWith(fakeChat(true));
    const task = tasks.startMusicVideoShotList('me', songId, { dancers: 0 });
    await tasks.idle();
    const failed = store.getTask('me', task.id)!;
    expect(failed.state).toBe('failed');
    expect(failed.message).toMatch(/not JSON.*no idea/);
  });
  it('refuses without a language model, a song that is not the owner\'s, and a dancer count outside 0 to 4', () => {
    refused(() => tasksWith(undefined).startMusicVideoShotList('me', songId, { dancers: 2 }), 503, 'no_music_video');
    const tasks = tasksWith(fakeChat());
    refused(() => tasks.startMusicVideoShotList('someone', songId, { dancers: 2 }), 404, 'not_found');
    refused(() => tasks.startMusicVideoShotList('me', songId, { dancers: 5 }), 400, 'invalid_dancers');
    refused(() => tasks.startMusicVideoShotList('me', songId, { dancers: 'two' }), 400, 'invalid_dancers');
  });
});
