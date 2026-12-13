// Sung songs made once per test file (owner 2026-12-13: the tests took too long). Making one through the fake vocals
// service (generate, write the melody and lyrics, sing, apply) takes about 25 s; later tests copy the stored song into
// their own store, as a project of the dev owner (no tasks, no earlier versions), and its takes into their own takes
// directory.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { DEV_OWNER_ID } from '../src/routes/songs.js';
import type { SongsStore, StoredSong } from '../src/store.js';

export function madeSongs(name: string) {
  const made = new Map<string, StoredSong & { title: string; takes: string }>();
  const keep = mkdtempSync(join(tmpdir(), `${name}-made-`));
  afterAll(() => rmSync(keep, { recursive: true, force: true }));
  /** The song `key` in `store` and its takes in `takesDir`: made by `make` the first time, copied after that. */
  return async function once(key: string, store: SongsStore, takesDir: string, make: () => Promise<{ id: string; song: Song }>): Promise<{ id: string; song: Song }> {
    const had = made.get(key);
    if (had !== undefined) {
      const { title, takes, ...stored } = had;
      cpSync(takes, takesDir, { recursive: true });
      store.put(stored);
      store.upsertProject({ ownerId: DEV_OWNER_ID, songId: stored.id, title, createdAt: stored.createdAt, updatedAt: stored.createdAt });
      return { id: stored.id, song: stored.song };
    }
    const fresh = await make();
    const stored = store.get(fresh.id);
    const project = store.getProject(DEV_OWNER_ID, fresh.id);
    if (stored === undefined || project === undefined) throw new Error(`the made song ${fresh.id} is not stored as a project of the dev owner`);
    const takes = join(keep, key);
    cpSync(takesDir, takes, { recursive: true });
    made.set(key, { ...stored, title: project.title, takes });
    return fresh;
  };
}
