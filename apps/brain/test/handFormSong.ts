// A generated song saved as a project, as POST /api/songs/generate makes it, but laid out with the hand-written genre
// forms (genreForms: true) instead of the real songs' forms fresh songs draw since 2026-12-13. Tests whose checks need a
// song's particular sections (two choruses in a row, a chorus with a longer rest after it) were written against songs
// with those forms; this keeps their songs as they were.
import { freshGenerateParams, orchestrate, STRUCTURE_PARAM, VOCAL_MELODY_PARAM, type GenerateParams } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';

import { DEV_OWNER_ID, generateProject } from '../src/routes/songs.js';
import type { SongsStore } from '../src/store.js';

export async function generateWithHandForms(store: SongsStore, request: GenerateParams, title: string): Promise<{ id: string; song: Song }> {
  // as the generate route: a new song's vocal tracks start empty
  const params: GenerateParams = { ...request, params: { ...(request.params ?? {}), [VOCAL_MELODY_PARAM]: false } };
  const fresh = freshGenerateParams(params);
  if (fresh.params?.[STRUCTURE_PARAM] === undefined) throw new Error('generateWithHandForms: fresh params carry no genre forms mark');
  const song = orchestrate({ ...fresh, params: { ...fresh.params, [STRUCTURE_PARAM]: true } });
  const { id } = await generateProject({ store, clock: () => new Date().toISOString() }, DEV_OWNER_ID, params, title, song);
  return { id, song };
}
