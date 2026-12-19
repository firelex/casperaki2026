// New song with Creativity "AI" (docs/superpowers/specs/2026-12-18-ai-songwriting-design.md): the request, and where the
// Tasks menu takes an AI song's task.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { defaultBrainClient } from '../src/api/client';
import { tasksApi, type BackgroundTask } from '../src/api/tasks';
import { taskPage } from '../src/layout/TasksMenu';
import { creativitiesFor } from '../src/editor/GenerateDialog';

const task = (over: Partial<BackgroundTask>): BackgroundTask => ({ id: 't1', kind: 'aiSong', songId: null, title: 'New song', state: 'running', startedAt: '2026-12-18T00:00:00Z', ...over });

describe('AI songwriting', () => {
  afterEach(() => vi.restoreAllMocks());

  it('posts the chosen genre, key, tempo, seed and title', async () => {
    const post = vi.spyOn(defaultBrainClient, 'post').mockResolvedValue({ task: task({}) } as never);
    await tasksApi.startAiSong({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'seed-x', title: 'Hello' });
    expect(post.mock.calls[0]).toEqual(['/api/songs/ai', { genre: 'brightPop', key: 'C', bpm: 120, seed: 'seed-x', title: 'Hello' }]);
  });

  it("is not offered for a children's song", () => {
    for (const genre of ['children', 'childrenAction', 'childrenListening', 'childrenWindDown']) expect(creativitiesFor(genre).map((c) => c.value)).toEqual(['casperakiMelody', 'casperaki']);
    expect(creativitiesFor('brightPop').map((c) => c.value)).toEqual(['casperakiMelody', 'casperaki', 'ai', 'hum']);
  });

  it('opens the songs page while the song is written, and the song once made', () => {
    expect(taskPage(task({}))).toBe('/studio');
    expect(taskPage(task({ state: 'done', madeSongId: 'abc' }))).toBe('/editor/abc/timeline');
  });
});

import { melodyCreativitiesFor } from '../src/editor/creativity';

describe('Write melody: Casperaki, AI and Hum (owner 2026-12-19)', () => {
  it('offers the three ways, and only Casperaki for a children\'s song', () => {
    expect(melodyCreativitiesFor('brightPop').map((c) => c.value)).toEqual(['casperaki', 'ai', 'hum']);
    expect(melodyCreativitiesFor('children').map((c) => c.value)).toEqual(['casperaki']);
  });
});
