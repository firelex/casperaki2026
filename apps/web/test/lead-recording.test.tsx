// Live recording on the lead (MIDI keyboard note entry, Task 8): Record counts one bar in with the click, then plays
// from the cursor (or loops the selection) while the keys are played in time; Stop turns the take into notes that
// replace the old ones in the recorded stretch (Overdub: the old ones around the new are kept), sent as one edit. The
// web tests run in node without a DOM: the controller is driven with a fake player clock, a fake transport and a fake
// piano.
import { describe, expect, it } from 'vitest';

import { spaceAction } from '../src/editor/sequencer/ClipDetail';
import { countInClicks } from '../src/editor/sequencer/metronome';
import type { Note } from '../src/editor/sequencer/noteEntry';
import { beatOfMidiTime, LeadEntry, NO_OUTPUT_CLOCK, type KeyPiano, type LeadEntryContext, type LeadRecorder } from '../src/editor/sequencer/useLeadEntry';

const LATENCY = 0.05;

/** An audio clock: context time `t` is rendered at performance time 1000 + (t - 10) * 1000 ms and heard LATENCY later
 *  (the output timestamp says which context time the speakers play now). */
function fakeAudio() {
  const audio = {
    currentTime: 10,
    outputLatency: LATENCY,
    getOutputTimestamp: () => ({ contextTime: audio.currentTime - LATENCY, performanceTime: perfOf(audio.currentTime) }),
  };
  return audio;
}
const perfOf = (ctxTime: number) => 1000 + (ctxTime - 10) * 1000;

function fakePiano(): KeyPiano & { played: string[] } {
  const played: string[] = [];
  return { needsTap: false, played, noteOn: (p, v) => played.push(`on ${p} ${v}`), noteOff: (p) => played.push(`off ${p}`) };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(over: Partial<LeadEntryContext> = {}) {
  const audio = fakeAudio();
  const log: string[] = [];
  const clicks: { at: number; accent: boolean }[] = [];
  /** Where the engine renders the take's first beat (context time), once it plays. */
  let start: { ctxTime: number; beat: number } | undefined;
  let armed: number | undefined;
  const recorder: LeadRecorder = {
    audioContext: () => audio as unknown as AudioContext,
    ready: () => {
      log.push('ready');
      return Promise.resolve();
    },
    click: (at, accent) => {
      clicks.push({ at, accent });
      return () => log.push(`click at ${at} taken back`);
    },
    wait: (ms) => {
      audio.currentTime += ms / 1000;
      return Promise.resolve();
    },
    // Building the engine takes 200 ms (the gap that once came between the count-in and the music).
    arm: (from, to) => {
      log.push(`arm ${from}-${to}`);
      audio.currentTime += 0.2;
      armed = from;
      return Promise.resolve();
    },
    startAt: (at) => {
      if (armed === undefined) throw new Error('startAt before arm');
      if (!(at > audio.currentTime)) throw new Error('startAt in the past');
      log.push('start');
      start = { ctxTime: at, beat: armed };
      return at;
    },
    pause: () => log.push('pause'),
    muteLead: (on) => log.push(on ? 'mute lead' : 'unmute lead'),
    now: () => perfOf(audio.currentTime),
  };
  const sent: { sections: readonly string[]; notes: readonly Note[] }[] = [];
  const piano = fakePiano();
  const entry = new LeadEntry(() => undefined);
  const ctx: LeadEntryContext = {
    notes: [],
    sectionBeats: 16,
    grid: 8,
    cursor: 4,
    setCursor: (b) => {
      ctx.cursor = b;
    },
    scaleKey: undefined,
    playing: false,
    piano,
    sections: ['Verse 1', 'Verse 2'],
    refitSections: [],
    onSetLeadMelody: (sections, notes) => {
      sent.push({ sections, notes });
      return Promise.resolve();
    },
    onRefitLyrics: () => Promise.reject(new Error('not in these tests')),
    bpm: 120,
    timeSignature: '4/4',
    recorder,
    ...over,
  };
  entry.setContext(ctx);
  /** The context time at which beat `beat` of the take is rendered (the player plays at 120 bpm). */
  const renderOf = (beat: number) => {
    if (!start) throw new Error('the take has not started');
    return start.ctxTime + (beat - start.beat) * 0.5;
  };
  /** The MIDI time of a key heard with beat `beat` (pressed as the speakers play it). */
  const heard = (beat: number) => perfOf(renderOf(beat) + LATENCY);
  const key = (pitch: number, on: boolean, beat: number) => entry.key({ pitch, velocity: 90, on, timeStamp: heard(beat) });
  /** The clock moves on to where beat `beat` is heard. */
  const at = (beat: number) => {
    audio.currentTime = renderOf(beat) + LATENCY;
  };
  /** The MIDI time of a key heard with context time `ctxTime` (e.g. a click). */
  const keyHeardAt = (ctxTime: number) => perfOf(ctxTime + LATENCY);
  return { entry, ctx, audio, log, clicks, sent, piano, key, at, keyHeardAt, startOf: () => start };
}

describe('beatOfMidiTime', () => {
  it('maps a key pressed 0.55 s after the start (heard 0.5 s in, output latency 0.05 s, 120 bpm) to beat 1', () => {
    const audio = fakeAudio();
    // The engine renders beat 0 at context time 10 (performance time 1000 ms).
    expect(beatOfMidiTime(1550, { ctx: audio as unknown as AudioContext, startCtxTime: 10, startBeat: 0, bpm: 120 })).toBeCloseTo(1, 9);
    // Later, from a later output timestamp: the same answer.
    audio.currentTime = 13;
    expect(beatOfMidiTime(1550, { ctx: audio as unknown as AudioContext, startCtxTime: 10, startBeat: 0, bpm: 120 })).toBeCloseTo(1, 9);
    // From another start beat and tempo (a practice tempo: beats are counted at the tempo that plays).
    expect(beatOfMidiTime(1550, { ctx: audio as unknown as AudioContext, startCtxTime: 10, startBeat: 4, bpm: 60 })).toBeCloseTo(4.5, 9);
  });

  it('says so when the browser cannot tell when the audio is heard', () => {
    const clock = { startCtxTime: 10, startBeat: 0, bpm: 120 };
    expect(() => beatOfMidiTime(1550, { ...clock, ctx: { currentTime: 10 } as unknown as AudioContext })).toThrow(NO_OUTPUT_CLOCK);
    const stopped = { currentTime: 0, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) };
    expect(() => beatOfMidiTime(1550, { ...clock, ctx: stopped as unknown as AudioContext })).toThrow(NO_OUTPUT_CLOCK);
    expect(NO_OUTPUT_CLOCK).toBe('This browser cannot line recorded notes up with the beat');
  });
});

describe('the count-in', () => {
  it('is one bar of clicks, the first accented', () => {
    expect(countInClicks(2, 0.5, '4/4', 1)).toEqual([
      { at: 2, accent: true },
      { at: 2.5, accent: false },
      { at: 3, accent: false },
      { at: 3.5, accent: false },
    ]);
  });
});

describe('Record', () => {
  it('with the cursor at 4: one bar of clicks, then playback from beat 4; keys at 4, 5, 6 and Stop at 7 replace 4–7', async () => {
    const old: Note[] = [
      { start: 0, duration: 1, midi: 60 },
      { start: 3, duration: 2, midi: 62 },
      { start: 4.5, duration: 1, midi: 64 },
      { start: 6.5, duration: 1, midi: 65 },
      { start: 8, duration: 2, midi: 67 },
    ];
    const t = setup({ notes: old });
    const recording = t.entry.record({ start: 4, end: 16 }, false);
    expect(t.entry.view().recording).toBe('countIn');
    await recording;
    expect(t.entry.view().recording).toBe('take');
    expect(t.clicks).toHaveLength(4);
    expect(t.clicks.map((c) => c.accent)).toEqual([true, false, false, false]);
    expect(t.clicks[1]!.at - t.clicks[0]!.at).toBeCloseTo(0.5, 9);
    expect(t.log).toEqual(['mute lead', 'ready', 'arm 4-16', 'start']);
    // The music begins exactly where the count-in bar ends: the clicks are timed from its start (one clock).
    expect(t.clicks[3]!.at + 0.5).toBeCloseTo(t.startOf()!.ctxTime, 9);
    for (const [pitch, beat] of [
      [72, 4],
      [74, 5],
      [76, 6],
    ] as const) {
      t.key(pitch, true, beat + 0.02);
      t.key(pitch, false, beat + 0.47);
    }
    // The keys sound on the key piano and go in only on Stop.
    expect(t.piano.played).toEqual(['on 72 90', 'off 72', 'on 74 90', 'off 74', 'on 76 90', 'off 76']);
    expect(t.entry.view().shown).toBeUndefined();
    t.at(7);
    t.entry.stopRecording();
    expect(t.entry.view().recording).toBeUndefined();
    expect(t.log).toEqual(['mute lead', 'ready', 'arm 4-16', 'start', 'pause', 'unmute lead']);
    await tick();
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]!.sections).toEqual(['Verse 1', 'Verse 2']);
    expect(t.sent[0]!.notes).toEqual([
      { start: 0, duration: 1, midi: 60 },
      // Sounding into the take: cut where it starts.
      { start: 3, duration: 1, midi: 62 },
      { start: 4, duration: 0.5, midi: 72 },
      { start: 5, duration: 0.5, midi: 74 },
      { start: 6, duration: 0.5, midi: 76 },
      { start: 8, duration: 2, midi: 67 },
    ]);
    // The cursor stays where it was.
    expect(t.ctx.cursor).toBe(4);
  });

  it('with Overdub keeps the old notes between the new ones, and the lead preview stays on', async () => {
    const old: Note[] = [
      { start: 4.5, duration: 0.5, midi: 64 },
      { start: 5.5, duration: 0.5, midi: 65 },
    ];
    const t = setup({ notes: old });
    await t.entry.record({ start: 4, end: 16 }, true);
    for (const [pitch, beat] of [
      [72, 4],
      [74, 5],
      [76, 6],
    ] as const) {
      t.key(pitch, true, beat);
      t.key(pitch, false, beat + 0.5);
    }
    t.at(7);
    t.entry.stopRecording();
    expect(t.log).toEqual(['ready', 'arm 4-16', 'start', 'pause']);
    await tick();
    expect(t.sent[0]!.notes).toEqual([
      { start: 4, duration: 0.5, midi: 72 },
      { start: 4.5, duration: 0.5, midi: 64 },
      { start: 5, duration: 0.5, midi: 74 },
      { start: 5.5, duration: 0.5, midi: 65 },
      { start: 6, duration: 0.5, midi: 76 },
    ]);
  });

  it('a looped selection 0–8 played twice keeps the second pass', async () => {
    const t = setup({ notes: [{ start: 0, duration: 8, midi: 60 }], cursor: undefined });
    await t.entry.record({ start: 0, end: 8 }, false);
    expect(t.log).toEqual(['mute lead', 'ready', 'arm 0-8', 'start']);
    // First pass.
    t.key(70, true, 0);
    t.key(70, false, 1);
    t.key(71, true, 2);
    t.key(71, false, 3);
    // Second pass (beats keep counting past the loop's end).
    t.key(72, true, 8 + 1);
    t.key(72, false, 8 + 2);
    t.key(74, true, 8 + 4);
    t.key(74, false, 8 + 5);
    t.at(16);
    t.entry.stopRecording();
    await tick();
    expect(t.sent[0]!.notes).toEqual([
      { start: 1, duration: 1, midi: 72 },
      { start: 4, duration: 1, midi: 74 },
    ]);
  });

  it('with a player that takes 200 ms to build, a key on the downbeat the clicks imply lands on the take\'s start', async () => {
    const t = setup();
    await t.entry.record({ start: 4, end: 16 }, false);
    const downbeat = t.clicks[3]!.at + 0.5;
    t.entry.key({ pitch: 67, velocity: 90, on: true, timeStamp: t.keyHeardAt(downbeat) });
    t.entry.key({ pitch: 67, velocity: 0, on: false, timeStamp: t.keyHeardAt(downbeat + 0.25) });
    t.at(6);
    t.entry.stopRecording();
    await tick();
    expect(t.sent[0]!.notes).toEqual([{ start: 4, duration: 0.5, midi: 67 }]);
  });

  it('Stop after the clicks are scheduled but before the music begins takes the clicks back and sends nothing', async () => {
    const t = setup();
    await t.entry.record({ start: 4, end: 16 }, false);
    expect(t.entry.view().recording).toBe('take');
    // The view shows the take a moment early; the music has not begun.
    expect(t.audio.currentTime).toBeLessThan(t.startOf()!.ctxTime);
    t.entry.stopRecording();
    await tick();
    expect(t.log.filter((l) => l.endsWith('taken back'))).toHaveLength(4);
    expect(t.log.slice(-2)).toEqual(['pause', 'unmute lead']);
    expect(t.sent).toHaveLength(0);
    expect(t.entry.view().message).toBeUndefined();
  });

  it('a looped take keeps a key pressed a hair before the kept pass\'s downbeat, and a key held across the loop end ends there', async () => {
    const t = setup({ notes: [], cursor: undefined });
    await t.entry.record({ start: 0, end: 8 }, false);
    t.key(70, true, -0.02); // the count-in's last moment: pass 1's first note
    t.key(70, false, 1);
    t.key(72, true, 7.98); // meant for pass 2's downbeat
    t.key(72, false, 9);
    t.key(74, true, 14);
    t.key(74, false, 17); // held across the loop end
    t.at(17.5);
    t.entry.stopRecording();
    await tick();
    expect(t.sent[0]!.notes).toEqual([
      { start: 0, duration: 1, midi: 72 },
      { start: 6, duration: 2, midi: 74 },
    ]);
  });

  it('a key held when Stop is pressed ends at the stop beat; a key pressed just before the downbeat goes in on it', async () => {
    const t = setup();
    await t.entry.record({ start: 4, end: 16 }, false);
    t.key(60, true, 3.9);
    t.key(60, false, 4.5);
    t.key(62, true, 5);
    t.at(6);
    t.entry.stopRecording();
    await tick();
    expect(t.sent[0]!.notes).toEqual([
      { start: 4, duration: 0.5, midi: 60 },
      { start: 5, duration: 1, midi: 62 },
    ]);
  });

  it('a take with no keys played sends no edit and says so', async () => {
    const t = setup({ notes: [{ start: 4, duration: 1, midi: 60 }] });
    await t.entry.record({ start: 4, end: 16 }, false);
    t.at(7);
    t.entry.stopRecording();
    await tick();
    expect(t.sent).toHaveLength(0);
    expect(t.entry.view().message).toEqual({ text: 'Nothing was played: the melody is unchanged.', error: false });
  });

  it('step-entry keys put no note in while recording (count-in included)', async () => {
    const t = setup();
    const recording = t.entry.record({ start: 4, end: 16 }, false);
    t.entry.key({ pitch: 60, velocity: 90, on: true, timeStamp: perfOf(t.audio.currentTime) });
    t.entry.key({ pitch: 60, velocity: 0, on: false, timeStamp: perfOf(t.audio.currentTime) });
    expect(t.entry.view().shown).toBeUndefined();
    expect(t.ctx.cursor).toBe(4);
    expect(t.entry.backspace()).toBe(false);
    await recording;
    t.entry.stopRecording();
    await tick();
    expect(t.sent).toHaveLength(0);
  });

  it('Stop during the count-in starts nothing and sends nothing', async () => {
    const t = setup();
    let release!: () => void;
    t.ctx.recorder = {
      ...t.ctx.recorder!,
      ready: () => new Promise<void>((r) => (release = r)),
    };
    const recording = t.entry.record({ start: 4, end: 16 }, false);
    await tick();
    t.entry.stopRecording();
    expect(t.entry.view().recording).toBeUndefined();
    release();
    await recording;
    expect(t.log).not.toContain('arm 4-16');
    expect(t.log).toContain('unmute lead');
    expect(t.sent).toHaveLength(0);
  });

  it('Stop while the engine is still being built: once built, it is stopped, and nothing starts', async () => {
    const t = setup();
    let built!: () => void;
    t.ctx.recorder = {
      ...t.ctx.recorder!,
      arm: (from, to) => {
        t.log.push(`arm ${from}-${to}`);
        return new Promise<void>((r) => (built = r));
      },
    };
    const recording = t.entry.record({ start: 4, end: 16 }, false);
    await tick();
    t.entry.stopRecording();
    expect(t.log).toEqual(['mute lead', 'ready', 'arm 4-16', 'pause', 'unmute lead']);
    built();
    await recording;
    expect(t.log).toEqual(['mute lead', 'ready', 'arm 4-16', 'pause', 'unmute lead', 'pause']);
    expect(t.clicks).toHaveLength(0);
    expect(t.entry.view().recording).toBeUndefined();
  });

  it('a browser without an output clock is told so when the take starts, and nothing plays on', async () => {
    const t = setup();
    t.ctx.recorder = { ...t.ctx.recorder!, audioContext: () => ({ currentTime: 10 }) as unknown as AudioContext };
    await t.entry.record({ start: 4, end: 16 }, false);
    expect(t.entry.view().recording).toBeUndefined();
    expect(t.entry.view().message).toEqual({ text: `Recording could not start: ${NO_OUTPUT_CLOCK}`, error: true });
    expect(t.log.slice(-2)).toEqual(['pause', 'unmute lead']);
  });
});

describe('Space in the detail view', () => {
  it('stops a recording; otherwise pauses, resumes (Learn) or plays', () => {
    expect(spaceAction({ recording: true, playing: true, learn: false })).toBe('stopRecording');
    expect(spaceAction({ recording: true, playing: false, learn: false })).toBe('stopRecording');
    expect(spaceAction({ recording: false, playing: true, learn: false })).toBe('pause');
    expect(spaceAction({ recording: false, playing: false, learn: true })).toBe('resume');
    expect(spaceAction({ recording: false, playing: false, learn: false })).toBe('play');
  });
});
