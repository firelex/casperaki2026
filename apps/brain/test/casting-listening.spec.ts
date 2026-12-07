// What a music-listening model (Music Flamingo, on the Spark) heard in a song, for the judges (owner 2026-12-07:
// "give some short structured metadata from the song and then Flamingo output"). Four questions, kept per song version.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LISTENING_QUESTIONS, listeningNotes, type MusicListener } from '../src/casting/listening.js';

function fakeListener(): MusicListener & { asked: string[] } {
  const asked: string[] = [];
  return { asked, describe: async (_audio, prompt) => (asked.push(prompt), `answer to: ${prompt.slice(0, 20)}`) };
}

describe('listeningNotes', () => {
  it('asks the four questions about the exported song and keeps the answers for that version', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'listen-'));
    const audio = join(dir, 'song.wav');
    writeFileSync(audio, 'x');
    let exports = 0;
    const listener = fakeListener();
    const exportSong = async () => (exports++, audio);
    const notes = await listeningNotes({ listener, cacheDir: dir, exportSong }, 'abc123', new AbortController().signal);
    expect(listener.asked).toEqual(Object.values(LISTENING_QUESTIONS));
    expect(notes.description).toContain('answer to:');
    expect(Object.keys(notes).sort()).toEqual(['best', 'description', 'holdsBack', 'rating']);
    const again = await listeningNotes({ listener, cacheDir: dir, exportSong }, 'abc123', new AbortController().signal);
    expect(again).toEqual(notes);
    expect(exports).toBe(1);
    expect(listener.asked).toHaveLength(4);
    expect(JSON.parse(readFileSync(join(dir, 'abc123.json'), 'utf8'))).toEqual(notes);
  });

  it('fails loud when the listener fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'listen-'));
    const listener: MusicListener = { describe: async () => { throw new Error('Music Flamingo answered 503'); } };
    await expect(listeningNotes({ listener, cacheDir: dir, exportSong: async () => join(dir, 'a.wav') }, 'v1', new AbortController().signal)).rejects.toThrow(/503/u);
  });
});
