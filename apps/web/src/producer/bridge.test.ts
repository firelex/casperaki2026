// The Studio's producer bridge (docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md): installed only with
// the session flag; reads the editor's song facts, whether an edit is settling and the Tasks menu's jobs.
import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema/schemas';

import { installProducerBridge, jobsOf, type ProducerEditState, type ProducerEnv, type ProducerInputs, type SongFacts } from './bridge';

const song = { title: 'Night Drive', bpm: 120 } as unknown as Song;
const facts: SongFacts = { songId: 's1', song, title: 'Night Drive', pro: true, mix: undefined, levels: undefined, parts: undefined, problems: { mix: undefined, levels: undefined } };
const idle: ProducerEditState = { playing: false, editing: false, saveState: 'saved', applying: false, loading: false };

function envWith(flag: string | null, inputs: Partial<ProducerInputs> = {}) {
  const win = {} as Window;
  const env: ProducerEnv = {
    window: win,
    storage: { getItem: (k: string) => (k === 'casperakiProducer' ? flag : null) },
    now: () => 0,
    tapOutput: () => {
      throw new Error('not used');
    },
    read: () => ({ facts, state: idle, tasks: [], ...inputs }),
  };
  return { win, env };
}

describe('the producer bridge', () => {
  it('is not installed without the session flag', () => {
    const { win, env } = envWith(null);
    expect(installProducerBridge(env)).toBeUndefined();
    expect(win.__casperakiProducer).toBeUndefined();
  });

  it('is taken off again when the page lets go of it', () => {
    const { win, env } = envWith('1');
    installProducerBridge(env)!();
    expect(win.__casperakiProducer).toBeUndefined();
  });

  it("snapshot returns the editor's song, title and pro flag", () => {
    const { win, env } = envWith('1', { state: { ...idle, playing: true } });
    installProducerBridge(env);
    const s = win.__casperakiProducer!.snapshot();
    expect(s).toMatchObject({ songId: 's1', song, title: 'Night Drive', pro: true, playing: true, settling: false, jobs: [], problems: {} });
    expect('mix' in s).toBe(false);
  });

  it('snapshot says so when no song is open', () => {
    const { win, env } = envWith('1', { facts: { ...facts, song: undefined, title: undefined } });
    installProducerBridge(env);
    expect(() => win.__casperakiProducer!.snapshot()).toThrow('no song is open');
  });

  it('settling is true while an edit is pending', () => {
    for (const state of [
      { ...idle, editing: true },
      { ...idle, saveState: 'pending' as const },
      { ...idle, saveState: 'saving' as const },
      { ...idle, applying: true },
      { ...idle, loading: true },
    ]) {
      const { win, env } = envWith('1', { state });
      installProducerBridge(env);
      expect(win.__casperakiProducer!.snapshot().settling).toBe(true);
    }
    const { win, env } = envWith('1', { state: { ...idle, saveState: 'failed' } });
    installProducerBridge(env);
    expect(win.__casperakiProducer!.snapshot().settling).toBe(false);
  });

  it("jobs lists the editor's tasks with their states", () => {
    const tasks = [
      { id: 'a', kind: 'sing', title: 'Night Drive', state: 'running' },
      { id: 'b', kind: 'writeLyrics', title: 'Night Drive', state: 'ready' },
      { id: 'c', kind: 'vocalFx', title: 'Night Drive', state: 'done' },
      { id: 'd', kind: 'adlibs', title: 'Night Drive', state: 'failed' },
    ];
    const { win, env } = envWith('1', { tasks });
    installProducerBridge(env);
    expect(win.__casperakiProducer!.snapshot().jobs).toEqual([
      { id: 'a', label: 'sing: Night Drive', state: 'running' },
      { id: 'b', label: 'writeLyrics: Night Drive', state: 'running' },
      { id: 'c', label: 'vocalFx: Night Drive', state: 'done' },
      { id: 'd', label: 'adlibs: Night Drive', state: 'failed' },
    ]);
  });

  it('a task state it does not know throws, and unloaded tasks throw', () => {
    expect(() => jobsOf([{ id: 'x', kind: 'sing', title: 't', state: 'paused' }])).toThrow('"paused"');
    const { win, env } = envWith('1', { tasks: undefined });
    installProducerBridge(env);
    expect(() => win.__casperakiProducer!.snapshot()).toThrow('tasks');
  });

  it('the audio tap needs somewhere to send the audio', () => {
    const { win, env } = envWith('1');
    installProducerBridge(env);
    expect(() => win.__casperakiProducer!.startAudioTap()).toThrow('__producerAudioChunk');
  });
});
