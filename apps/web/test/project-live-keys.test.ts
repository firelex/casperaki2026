// The Projects page plays a saved song under the key the editor gives it (its content), so opening the editor while
// it plays finds it playing (src/audio/projectLiveKeys.ts).

import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import type { GeneratedSong } from '../src/api/songs';
import { isProjectKey, projectLiveKey } from '../src/audio/projectLiveKeys';
import { liveKeyOf } from '../src/audio/useLiveTransport';
import { initEditState } from '../src/state/song-edit';
import { makeFixtureSong } from './fixture';

describe("the Projects page's key for a song", () => {
  const fixture = makeFixtureSong();
  const saved: GeneratedSong = { ...fixture, id: 'p1', song: { ...fixture.song, bpm: 111 } as Song };
  // what the brain sends again when the editor opens it (the same content, a new object)
  const getSong = async (id: string) => (id === 'p1' ? (JSON.parse(JSON.stringify(saved)) as GeneratedSong) : { ...saved, id });

  it('is the key the editor gives the same saved song, so both pages agree on what plays', async () => {
    const key = await projectLiveKey('p1', getSong);
    // the editor opens the saved song: its working copy is that song, keyed by content
    const editor = initEditState((await getSong('p1')).song);
    expect(key).toBe(liveKeyOf(editor.working));
    expect(isProjectKey(key, 'p1')).toBe(true);
    expect(isProjectKey(key, 'p2')).toBe(false);
    expect(isProjectKey(undefined, 'p1')).toBe(false);
    // the old id key no longer means it
    expect(isProjectKey('p1', 'p1')).toBe(false);
  });

  it('errors when the brain answers with another song', async () => {
    await expect(projectLiveKey('p1', async () => ({ ...saved, id: 'x' }))).rejects.toThrow(/asked for the song "p1", got "x"/u);
  });
});
