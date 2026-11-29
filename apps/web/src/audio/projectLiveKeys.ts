import type { GeneratedSong } from '../api/songs';
import { liveKeyOf } from './useLiveTransport';

// The Projects page plays a saved song under the same key the editor gives it (liveKeyOf: the song's content), so
// opening the editor while it plays finds it playing: the transport shows it, Stop and Space act on it.

/** Project id → the key its song was played or prepared under. */
const keys = new Map<string, string>();

/** The live player's key for the project `id`'s saved song (fetched with `getSong`), remembered for isProjectKey. */
export async function projectLiveKey(id: string, getSong: (id: string) => Promise<GeneratedSong>): Promise<string> {
  const saved = await getSong(id);
  if (saved.id !== id) throw new Error(`projectLiveKey: asked for the song "${id}", got "${saved.id}"`);
  const key = liveKeyOf(saved.song);
  keys.set(id, key);
  return key;
}

/** Whether `liveKey` (the player's) is the project `id`'s song. */
export function isProjectKey(liveKey: string | undefined, id: string): boolean {
  return liveKey !== undefined && keys.get(id) === liveKey;
}
