// Every song job starts through one request (docs/superpowers/specs/2026-12-06-assistant-starts-jobs-design.md): the
// buttons' helpers post exactly the bodies they posted before, and the Studio assistant's jobs post the same way.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { defaultBrainClient } from '../src/api/client';
import { tasksApi } from '../src/api/tasks';

const song = { title: 'x' } as unknown as Song;

describe('starting jobs', () => {
  afterEach(() => vi.restoreAllMocks());

  it('posts the job with the song, as the buttons do', async () => {
    const post = vi.spyOn(defaultBrainClient, 'post').mockResolvedValue({ task: {} } as never);
    await tasksApi.startRequest('s1', song, { kind: 'sing', singerId: 'yue', sections: ['chorus1'] });
    await tasksApi.startSing('s1', song, 'yue', ['chorus1']);
    expect(post.mock.calls[0]).toEqual(['/api/tasks', { kind: 'sing', singerId: 'yue', sections: ['chorus1'], songId: 's1', song }]);
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  });

  it('Write lyrics sends what the song is about when the About box has it (owner 2026-12-11)', async () => {
    const post = vi.spyOn(defaultBrainClient, 'post').mockResolvedValue({ task: {} } as never);
    await tasksApi.start('writeLyrics', 's1', song, ['verse'], "a child who dreams of running their dad's company");
    await tasksApi.start('writeLyrics', 's1', song, ['verse'], undefined);
    expect(post.mock.calls.map((c) => c[1])).toEqual([
      { kind: 'writeLyrics', types: ['verse'], about: "a child who dreams of running their dad's company", songId: 's1', song },
      { kind: 'writeLyrics', types: ['verse'], songId: 's1', song },
    ]);
  });

  it('keeps every button helper body as it was', async () => {
    const post = vi.spyOn(defaultBrainClient, 'post').mockResolvedValue({ task: {} } as never);
    await tasksApi.start('writeLyrics', 's1', song);
    await tasksApi.start('writeLyrics', 's1', song, ['verse']);
    await tasksApi.startWriteRapLyrics('s1', song, 'trap', ['verse1']);
    await tasksApi.startVocalFx('s1', song);
    await tasksApi.startTranscribeTrack('s1', song, 'Upload');
    await tasksApi.startCleanTrack('s1', song, { track: 'Upload', separate: true, dereverb: false, chain: true });
    await tasksApi.startAceLayer('s1', song, 'synth', ' warm pad ', { startBar: 4, endBar: 8 }, undefined, ['Drums', 'Keys']);
    await tasksApi.startAdlibs('s1', song, '(oh)', 'soul', 'vocals', ['chorus2']);
    await tasksApi.startRap('s1', song, 'fast', ['verse1'], { verse1: 'a\nb' });
    const bodies = post.mock.calls.map((c) => c[1]);
    const base = { songId: 's1', song };
    expect(bodies).toEqual([
      { kind: 'writeLyrics', ...base },
      { kind: 'writeLyrics', types: ['verse'], ...base },
      { kind: 'writeRapLyrics', style: 'trap', sections: ['verse1'], ...base },
      { kind: 'vocalFx', ...base },
      { kind: 'transcribeTrack', track: 'Upload', ...base },
      { kind: 'cleanTrack', track: 'Upload', separate: true, dereverb: false, chain: true, ...base },
      { kind: 'aceLayer', instrument: 'synth', hearsTracks: ['Drums', 'Keys'], words: 'warm pad', range: { startBar: 4, endBar: 8 }, ...base },
      { kind: 'aceLayer', instrument: 'adlibs', lyrics: '(oh)', voice: 'vocals', sections: ['chorus2'], words: 'soul', ...base },
      { kind: 'aceLayer', instrument: 'rap', sections: ['verse1'], words: 'fast', rapWords: { verse1: 'a\nb' }, ...base },
    ]);
  });
});
