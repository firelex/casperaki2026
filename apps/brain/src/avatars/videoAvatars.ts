// The avatars a dance floor video shows (all of one style): the owner's avatars by id, in the order chosen, and the lead: the first of
// them whose voice is the singer of the song's latest finished Sing (it sings the song). Without such an avatar
// nobody sings and all dance.

import type { SongsStore, TaskRow } from '../store.js';
import { SingOptionsSchema } from '../tasks/tasks.js';
import { VideoInputError, type VideoAvatar } from '../video/videoInput.js';
import type { UserAvatars } from './userAvatars.js';

/** How many avatars a video can show (the engine's limit). */
export const MAX_VIDEO_AVATARS = 5;

/** The singer of the song's latest finished Sing, or undefined when it was never sung. */
export function songSinger(store: SongsStore, ownerId: string, songId: string): string | undefined {
  return songSingers(store.listTasks(ownerId, '')).get(songId);
}

/** Each song's singer (its latest finished Sing's), from the owner's tasks (newest first, as listTasks gives them):
 *  for many songs at once, since the tasks hold whole songs and reading them per song took seconds each. */
export function songSingers(tasks: readonly TaskRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of tasks) {
    if (t.kind !== 'sing' || t.state !== 'done' || t.songId === null || out.has(t.songId)) continue;
    const o = SingOptionsSchema.safeParse(t.options);
    if (o.success) out.set(t.songId, o.data.singerId);
  }
  return out;
}

export function videoAvatars(store: SongsStore, avatars: UserAvatars, ownerId: string, songId: string, ids: readonly string[]): VideoAvatar[] {
  if (ids.length === 0) throw new VideoInputError(400, 'no_avatars', 'Choose at least one avatar for the video.');
  if (ids.length > MAX_VIDEO_AVATARS) throw new VideoInputError(400, 'too_many_avatars', `A video shows at most ${MAX_VIDEO_AVATARS} avatars; ${ids.length} were chosen.`);
  if (new Set(ids).size !== ids.length) throw new VideoInputError(400, 'invalid_body', 'An avatar was chosen twice.');
  const mine = avatars.list(ownerId);
  const chosen = ids.map((id) => {
    const a = mine.find((x) => x.id === id);
    if (!a) throw new VideoInputError(400, 'unknown_avatar', `You have no avatar "${id}".`);
    return a;
  });
  // One style per video (anime and realistic side by side clash).
  if (new Set(chosen.map((a) => a.style)).size > 1) throw new VideoInputError(400, 'mixed_styles', 'A video uses avatars of one style: all anime or all realistic.');
  const singer = songSinger(store, ownerId, songId);
  const lead = singer === undefined ? -1 : chosen.findIndex((a) => a.singerId === singer);
  return chosen.map((a, i) =>
    a.style === 'anime' ? { id: a.id, name: a.name, recipe: a.recipe, sings: i === lead } : { id: a.id, name: a.name, vrm: avatars.vrmPath(ownerId, a.id), sings: i === lead },
  );
}
