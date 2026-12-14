// The Studio's producer bridge (docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md): installed only with
// the session flag; reads the editor's song facts, whether an edit is settling and the Tasks menu's jobs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@casperaki/song-schema/schemas';

import { busSettingOf, installProducerBridge, stopAudioTap, clearPianoRollAim, setPianoRollAim, jobsOf, tasksOnSong, type ProducerEditState, type ProducerEnv, type ProducerInputs, type SongFacts } from './bridge';

const song = { title: 'Night Drive', bpm: 120 } as unknown as Song;
const facts: SongFacts = { songId: 's1', song, title: 'Night Drive', pro: true, mix: undefined, levels: undefined, parts: undefined, problems: { mix: undefined, levels: undefined } };
const idle: ProducerEditState = { playing: false, ended: false, editing: false, saveState: 'saved', applying: false, loading: false, unsaved: false, muted: [], soloed: [] };

function envWith(flag: string | null, inputs: Partial<ProducerInputs> = {}) {
  const win = {} as Window;
  const env: ProducerEnv = {
    window: win,
    storage: { getItem: (k: string) => (k === 'casperakiProducer' ? flag : null) },
    now: () => 0,
    tapOutput: () => {
      throw new Error('not used');
    },
    closeTap: () => {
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

  it('pianoRollPoints asks the open piano roll where its places are, and throws when none is open (Plan 2 Task 2)', () => {
    const { win, env } = envWith('1');
    installProducerBridge(env);
    expect(() => win.__casperakiProducer!.pianoRollPoints([{ beat: 0, midi: 60 }])).toThrow(/no piano roll is open/u);
    const aim = (points: readonly { beat: number; midi: number }[]) => points.map((p) => ({ x: p.beat * 10, y: 127 - p.midi }));
    setPianoRollAim(aim);
    try {
      expect(win.__casperakiProducer!.pianoRollPoints([{ beat: 1.5, midi: 60 }, { beat: 2, midi: 62 }])).toEqual([{ x: 15, y: 67 }, { x: 20, y: 65 }]);
    } finally {
      clearPianoRollAim(aim);
    }
    expect(() => win.__casperakiProducer!.pianoRollPoints([{ beat: 0, midi: 60 }])).toThrow(/no piano roll/u);
  });

  it('a roll leaving the page takes away only its own aim, not that of a roll opened since', () => {
    const { win, env } = envWith('1');
    installProducerBridge(env);
    const first = () => [{ x: 1, y: 1 }];
    const second = () => [{ x: 2, y: 2 }];
    setPianoRollAim(first);
    setPianoRollAim(second);
    clearPianoRollAim(first);
    expect(win.__casperakiProducer!.pianoRollPoints([{ beat: 0, midi: 60 }])).toEqual([{ x: 2, y: 2 }]);
    clearPianoRollAim(second);
    expect(() => win.__casperakiProducer!.pianoRollPoints([{ beat: 0, midi: 60 }])).toThrow(/no piano roll/u);
  });

  it('is taken off again when the page lets go of it', () => {
    const { win, env } = envWith('1');
    installProducerBridge(env)!();
    expect(win.__casperakiProducer).toBeUndefined();
  });

  it('snapshot reports a song that played to its end', () => {
    const { win, env } = envWith('1', { state: { ...idle, ended: true } });
    installProducerBridge(env);
    expect(win.__casperakiProducer!.snapshot()).toMatchObject({ playing: false, ended: true });
  });

  it("snapshot returns the editor's song, title and pro flag", () => {
    const { win, env } = envWith('1', { state: { ...idle, playing: true } });
    installProducerBridge(env);
    const s = win.__casperakiProducer!.snapshot();
    expect(s).toMatchObject({ songId: 's1', song, title: 'Night Drive', pro: true, playing: true, ended: false, settling: false, jobs: [], problems: {} });
    expect('mix' in s).toBe(false);
  });

  it("snapshot carries the mixer's muted and soloed tracks and whether the song has unsaved edits", () => {
    const { win, env } = envWith('1', { state: { ...idle, muted: ['Bass'], soloed: ['Keys', 'Pad'], unsaved: true } });
    installProducerBridge(env);
    const s = win.__casperakiProducer!.snapshot();
    expect(s.mixer).toEqual({ muted: ['Bass'], soloed: ['Keys', 'Pad'] });
    expect(s.unsaved).toBe(true);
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

describe('tasks on the open song', () => {
  it('keeps only the tasks of the open song, by the saver\'s version ids', () => {
    const tasks = [
      { id: 'a', kind: 'sing', title: 't', state: 'running', songId: 'v1' },
      { id: 'b', kind: 'sing', title: 't', state: 'running', songId: 'other' },
      { id: 'c', kind: 'addSinger', title: 't', state: 'done', songId: null },
      { id: 'd', kind: 'sing', title: 't', state: 'done', songId: 'v0' },
    ];
    const versionOf = (id: string) => (id === 'v0' ? 'v1' : id);
    expect(tasksOnSong(tasks, 'v1', versionOf).map((t) => t.id)).toEqual(['a', 'd']);
  });
});

class FakeRecorder {
  static last: FakeRecorder;
  static supported = true;
  static isTypeSupported = () => FakeRecorder.supported;
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  timeslice: number | undefined;
  constructor(readonly stream: unknown, readonly opts: { mimeType: string }) {
    FakeRecorder.last = this;
  }
  start(ms: number) {
    this.timeslice = ms;
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
  }
  chunk(text: string) {
    this.ondataavailable!({ data: new Blob([text]) });
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the audio tap', () => {
  afterEach(() => {
    // The tap belongs to the page, not to one bridge: each test ends it.
    stopAudioTap();
    vi.unstubAllGlobals();
  });

  function tapped(send: (b: string, at: number, tapId: string) => void) {
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    FakeRecorder.supported = true;
    let clock = 1000;
    const { win, env } = envWith('1');
    win.__producerAudioChunk = send;
    const stream = {} as MediaStream;
    const closeTap = vi.fn(() => {
      // The tap's context closes only after the recorder has stopped using its stream.
      expect(FakeRecorder.last.state).toBe('inactive');
    });
    const uninstall = installProducerBridge({ ...env, now: () => clock, tapOutput: () => stream, closeTap })!;
    return { win, stream, closeTap, uninstall, advance: (ms: number) => (clock += ms) };
  }

  it("closes the tap's audio context when the tap stops (stopped, or the recorder fails), not when the bridge is taken off", () => {
    const off = tapped(() => undefined);
    off.win.__casperakiProducer!.startAudioTap();
    off.uninstall();
    expect(off.closeTap).not.toHaveBeenCalled();
    stopAudioTap();
    expect(off.closeTap).toHaveBeenCalledOnce();

    const failing = tapped(() => undefined);
    failing.win.__casperakiProducer!.startAudioTap();
    FakeRecorder.last.onerror!({ error: 'device lost' });
    expect(failing.closeTap).toHaveBeenCalledOnce();
    stopAudioTap();
    expect(failing.closeTap).toHaveBeenCalledOnce();
  });

  it('goes on when the editor is left and opened again (New song): the next bridge sees it running and its chunks keep coming', async () => {
    const sent: [string, number, string][] = [];
    const first = tapped((b, at, id) => sent.push([b, at, id]));
    first.win.__casperakiProducer!.startAudioTap();
    const rec = FakeRecorder.last;
    // The editor unmounts (← Songs): its bridge is taken off.
    first.uninstall();
    expect(rec.state).toBe('recording');
    expect(first.closeTap).not.toHaveBeenCalled();
    rec.chunk('between pages');
    // The new song's editor installs a new bridge on the same page.
    const again = installProducerBridge({ ...envWith('1').env, window: first.win, tapOutput: () => ({}) as MediaStream, closeTap: () => undefined })!;
    expect(first.win.__casperakiProducer!.audioTapRunning()).toBe(true);
    expect(() => first.win.__casperakiProducer!.startAudioTap()).toThrow('already running');
    rec.chunk('on the new song');
    await flush();
    expect(sent.map(([b]) => b)).toEqual([btoa('between pages'), btoa('on the new song')]);
    // every chunk names its tap (one MediaRecorder: one WebM stream)
    expect(new Set(sent.map(([, , id]) => id)).size).toBe(1);
    expect(sent[0]![2]).toMatch(/^tap-/);
    again();
  });

  it('says whether it is running', () => {
    const t = tapped(() => undefined);
    expect(t.win.__casperakiProducer!.audioTapRunning()).toBe(false);
    t.win.__casperakiProducer!.startAudioTap();
    expect(t.win.__casperakiProducer!.audioTapRunning()).toBe(true);
  });

  it('records the player output as 1 s WebM/Opus chunks and sends them in order, base64, from the page clock', async () => {
    const sent: [string, number][] = [];
    const { win, stream, advance } = tapped((b, at) => void sent.push([b, at]));
    win.__casperakiProducer!.startAudioTap();
    const rec = FakeRecorder.last;
    expect(rec.stream).toBe(stream);
    expect(rec.opts.mimeType).toBe('audio/webm;codecs=opus');
    expect(rec.timeslice).toBe(1000);
    advance(1003);
    rec.chunk('one');
    advance(997);
    rec.chunk('two');
    await flush();
    expect(sent.map(([b, at]) => [b, at])).toEqual([
      [btoa('one'), 1000],
      [btoa('two'), 2003],
    ]);
  });

  it('a recorder error makes the bridge throw it from then on', async () => {
    const { win } = tapped(() => undefined);
    win.__casperakiProducer!.startAudioTap();
    FakeRecorder.last.onerror!({ error: 'device lost' });
    expect(FakeRecorder.last.state).toBe('inactive');
    expect(() => win.__casperakiProducer!.snapshot()).toThrow('device lost');
    expect(() => win.__casperakiProducer!.startAudioTap()).toThrow('device lost');
  });

  it('a failed send stops the later chunks and the bridge throws why', async () => {
    const sent: string[] = [];
    const { win } = tapped((b) => {
      if (sent.length === 1) throw new Error('page callback broke');
      sent.push(b);
    });
    win.__casperakiProducer!.startAudioTap();
    const rec = FakeRecorder.last;
    rec.chunk('a');
    rec.chunk('b');
    rec.chunk('c');
    await flush();
    expect(sent).toEqual([btoa('a')]);
    expect(() => win.__casperakiProducer!.snapshot()).toThrow('page callback broke');
  });

  it('refuses a second start and an unsupported recording type', () => {
    const { win } = tapped(() => undefined);
    win.__casperakiProducer!.startAudioTap();
    expect(() => win.__casperakiProducer!.startAudioTap()).toThrow('already running');
    stopAudioTap();
    const other = tapped(() => undefined);
    FakeRecorder.supported = false;
    expect(() => other.win.__casperakiProducer!.startAudioTap()).toThrow('cannot record');
  });
});

describe('busSettingOf', () => {
  const mix = {
    tracks: [],
    buses: [{ bus: 'leadSynths', kind: 'group' as const, plugins: [{ slot: 1, name: 'Logical4', role: 'Glue.', params: [{ index: 0, name: 'Threshold', value: 0.42, shown: '-12 dB', standard: 0.3 }] }] }],
  };
  it('reads a bus plugin setting from the snapshot mix', () => {
    expect(busSettingOf(mix, 'leadSynths', 1, 0)).toEqual({ name: 'Threshold', value: 0.42, standard: 0.3 });
  });
  it('names the bus, slot or setting the mix does not have', () => {
    expect(() => busSettingOf(mix, 'drums', 1, 0)).toThrow(/no bus "drums"/u);
    expect(() => busSettingOf(mix, 'leadSynths', 2, 0)).toThrow(/no plugin in slot 2/u);
    expect(() => busSettingOf(mix, 'leadSynths', 1, 5)).toThrow(/no setting 5/u);
  });
});
