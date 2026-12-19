// Step entry on the lead (MIDI keyboard note entry, Task 7): each key pressed sounds at once on the key piano, goes in
// at the cursor (shown at once, before the brain answers), moves the cursor on a grid step and is sent as its own edit,
// queued behind the one before. The web tests run in node without a DOM, so the step-entry controller is tested on its
// own, with a fake Web MIDI access and a fake piano; the React hook around it only renders what it says.
import { describe, expect, it } from 'vitest';

import { differText, editTargets, keyboardStatusText, LeadEntry, refitMessage, type KeyPiano, type LeadEntryContext } from '../src/editor/sequencer/useLeadEntry';
import type { Note } from '../src/editor/sequencer/noteEntry';

type OnMessage = null | ((e: { data: Uint8Array; timeStamp: number }) => void);

function fakeMidi(name = 'Little Keys') {
  const input = { name, state: 'connected', onmidimessage: null as OnMessage };
  const access = { inputs: new Map([['k1', input]]), onstatechange: null as null | (() => void) };
  return {
    nav: { requestMIDIAccess: () => Promise.resolve(access) },
    on: (pitch: number, velocity = 90) => input.onmidimessage!({ data: new Uint8Array([0x90, pitch, velocity]), timeStamp: 0 }),
    off: (pitch: number) => input.onmidimessage!({ data: new Uint8Array([0x80, pitch, 0]), timeStamp: 0 }),
  };
}

function fakePiano(): KeyPiano & { played: string[] } {
  const played: string[] = [];
  return { needsTap: false, played, noteOn: (p, v) => played.push(`on ${p} ${v}`), noteOff: (p) => played.push(`off ${p}`) };
}

/** An edit the test answers by hand (resolve or refuse), to see the queue wait for it. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(over: Partial<LeadEntryContext> = {}) {
  const sent: { sections: readonly string[]; notes: readonly Note[]; answer: ReturnType<typeof deferred<void>> }[] = [];
  const refits: { sections: readonly string[]; answer: ReturnType<typeof deferred<{ dropped: number; spare: number }>> }[] = [];
  const cursors: number[] = [];
  const piano = fakePiano();
  let renders = 0;
  const entry = new LeadEntry(() => {
    renders += 1;
  });
  const ctx: LeadEntryContext = {
    notes: [],
    sectionBeats: 8,
    grid: 8,
    cursor: 0,
    setCursor: (b) => {
      cursors.push(b);
      ctx.cursor = b;
    },
    scaleKey: undefined,
    playing: false,
    piano,
    sections: ['Chorus 1', 'Chorus 2'],
    refitSections: ['Chorus 1', 'Chorus 2'],
    onSetLeadMelody: (sections, notes) => {
      const answer = deferred<void>();
      sent.push({ sections, notes, answer });
      return answer.promise;
    },
    onRefitLyrics: (sections) => {
      const answer = deferred<{ dropped: number; spare: number }>();
      refits.push({ sections, answer });
      return answer.promise;
    },
    bpm: 120,
    timeSignature: '4/4',
    recorder: undefined,
    ...over,
  };
  entry.setContext(ctx);
  return { entry, ctx, sent, refits, cursors, piano, renders: () => renders };
}

describe('the keyboard status', () => {
  it('names the keyboard, says when none is connected, and says what the browser cannot do', () => {
    expect(keyboardStatusText({ state: 'connected', name: 'Little Keys' })).toBe('Keyboard: Little Keys');
    expect(keyboardStatusText({ state: 'none' })).toBe('No keyboard connected');
    expect(keyboardStatusText({ state: 'unsupported' })).toBe('This browser cannot read a MIDI keyboard: use Chrome or Edge.');
    expect(keyboardStatusText({ state: 'refused', why: 'denied' })).toBe('The browser refused the MIDI keyboard: denied');
  });

  it('follows the keyboard the controller listens to', async () => {
    const { entry } = setup();
    expect(entry.view().status).toEqual({ state: 'asking' });
    await entry.start(fakeMidi('Little Keys').nav);
    expect(entry.view().status).toEqual({ state: 'connected', name: 'Little Keys' });
    const none = setup().entry;
    await none.start({});
    expect(keyboardStatusText(none.view().status)).toBe('This browser cannot read a MIDI keyboard: use Chrome or Edge.');
  });
});

describe('step entry', () => {
  it('a key at cursor 0 (grid 8, no playback) sounds at once, shows at once, is sent for every matching section, cursor 0.5', async () => {
    const t = setup({ notes: [{ start: 2, duration: 1, midi: 64 }] });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60, 100);
    expect(t.piano.played).toEqual(['on 60 100']);
    expect(t.entry.view().shown).toEqual([
      { start: 0, duration: 0.5, midi: 60 },
      { start: 2, duration: 1, midi: 64 },
    ]);
    expect(t.cursors).toEqual([0.5]);
    await tick();
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]!.sections).toEqual(['Chorus 1', 'Chorus 2']);
    expect(t.sent[0]!.notes).toEqual([
      { start: 0, duration: 0.5, midi: 60 },
      { start: 2, duration: 1, midi: 64 },
    ]);
    midi.off(60);
    expect(t.piano.played).toEqual(['on 60 100', 'off 60']);
  });

  it('Backspace takes the note back out, sent only after the edit before it has come back', async () => {
    const t = setup({ notes: [{ start: 2, duration: 1, midi: 64 }] });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    midi.off(60);
    expect(t.entry.backspace()).toBe(true);
    expect(t.entry.view().shown).toEqual([{ start: 2, duration: 1, midi: 64 }]);
    expect(t.cursors).toEqual([0.5, 0]);
    await tick();
    expect(t.sent).toHaveLength(1);
    t.sent[0]!.answer.resolve();
    await tick();
    expect(t.sent).toHaveLength(2);
    expect(t.sent[1]!.notes).toEqual([{ start: 2, duration: 1, midi: 64 }]);
    t.sent[1]!.answer.resolve();
    await tick();
    expect(t.entry.view().pending).toBe(0);
  });

  it('keys pressed together keep the highest', async () => {
    const t = setup();
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    midi.on(67);
    midi.on(64);
    expect(t.entry.view().shown).toEqual([{ start: 0, duration: 0.5, midi: 67 }]);
    expect(t.ctx.cursor).toBe(0.5);
    midi.off(60);
    midi.off(67);
    midi.off(64);
    midi.on(62);
    expect(t.entry.view().shown).toEqual([
      { start: 0, duration: 0.5, midi: 67 },
      { start: 0.5, duration: 0.5, midi: 62 },
    ]);
  });

  it('with the cursor at the end of the section a key does nothing visible and says so', async () => {
    const t = setup({ cursor: 8 });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    expect(() => midi.on(60)).not.toThrow();
    expect(t.entry.view().shown).toBeUndefined();
    expect(t.entry.view().message).toEqual({ text: 'The cursor is at the end of the section', error: true });
    await tick();
    expect(t.sent).toHaveLength(0);
  });

  it('while the preview plays, keys only sound', async () => {
    const t = setup({ playing: true });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    expect(t.piano.played).toEqual(['on 60 90']);
    expect(t.entry.view().shown).toBeUndefined();
    await tick();
    expect(t.sent).toHaveLength(0);
  });

  it('a refused edit shows its message, the notes return to the song\'s, and the edits queued after it are not sent', async () => {
    const t = setup();
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    midi.off(60);
    midi.on(62);
    midi.off(62);
    await tick();
    t.sent[0]!.answer.reject(new Error('Sing is running on this song'));
    await tick();
    await tick();
    expect(t.sent).toHaveLength(1);
    expect(t.entry.view().shown).toBeUndefined();
    expect(t.entry.view().message).toEqual({ text: 'The note could not go in: Sing is running on this song', error: true });
    expect(t.entry.view().pending).toBe(0);
  });

  it('once every edit has come back, the song\'s notes are shown again on the next render', async () => {
    const t = setup();
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    await tick();
    t.sent[0]!.answer.resolve();
    await tick();
    // Until the page renders the new song, the notes as edited stay shown.
    expect(t.entry.view().shown).toEqual([{ start: 0, duration: 0.5, midi: 60 }]);
    t.ctx.notes = [{ start: 0, duration: 0.5, midi: 60 }];
    t.entry.setContext(t.ctx);
    expect(t.entry.view().shown).toBeUndefined();
  });
});

describe('which sections change', () => {
  const sections = [
    { name: 'Chorus 1', type: 'chorus', lead: [{ start: 0, duration: 1, midi: 60 }], beats: 16 },
    { name: 'Verse 1', type: 'verse', lead: [{ start: 0, duration: 1, midi: 60 }], beats: 16 },
    { name: 'Chorus 2', type: 'chorus', lead: [{ start: 0, duration: 1, midi: 60 }], beats: 16 },
    { name: 'Chorus 3', type: 'chorus', lead: [{ start: 0, duration: 1, midi: 62 }], beats: 16 },
  ];

  it('the switch on: the shown section and every matching one; off: only the shown one', () => {
    expect(editTargets(sections, 'Chorus 1', true)).toEqual({ sections: ['Chorus 1', 'Chorus 2'], differ: ['Chorus 3'] });
    expect(editTargets(sections, 'Chorus 1', false)).toEqual({ sections: ['Chorus 1'], differ: ['Chorus 3'] });
  });

  it('names the sections that differ', () => {
    expect(differText(['Chorus 3'])).toBe('Chorus 3 differs and is left as it is');
    expect(differText(['Chorus 3', 'Chorus 4'])).toBe('Chorus 3 and Chorus 4 differ and are left as they are');
    expect(differText(['A', 'B', 'C'])).toBe('A, B and C differ and are left as they are');
    expect(differText([])).toBeUndefined();
  });

  it('with the switch off, a key is sent for the shown section only', async () => {
    const t = setup({ sections: editTargets(sections, 'Chorus 1', false).sections });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    await tick();
    expect(t.sent[0]!.sections).toEqual(['Chorus 1']);
  });
});

describe('Refit lyrics', () => {
  it('sends the matching sections and shows how many syllables were dropped', async () => {
    const t = setup();
    t.entry.refit();
    await tick();
    expect(t.refits.map((r) => r.sections)).toEqual([['Chorus 1', 'Chorus 2']]);
    t.refits[0]!.answer.resolve({ dropped: 3, spare: 0 });
    await tick();
    expect(t.entry.view().message).toEqual({ text: '3 syllables dropped', error: false });
  });

  it('words the result', () => {
    expect(refitMessage({ dropped: 1, spare: 0 })).toBe('1 syllable dropped');
    expect(refitMessage({ dropped: 0, spare: 2 })).toBe('2 notes have no syllable');
    expect(refitMessage({ dropped: 0, spare: 1 })).toBe('1 note has no syllable');
    expect(refitMessage({ dropped: 0, spare: 0 })).toBe('Every syllable has a note');
  });

  it('a refused refit shows why', async () => {
    const t = setup();
    t.entry.refit();
    await tick();
    t.refits[0]!.answer.reject(new Error('Write lyrics first: Chorus 1 has no words to fit onto the notes.'));
    await tick();
    await tick();
    expect(t.entry.view().message).toEqual({ text: 'Refit lyrics failed: Write lyrics first: Chorus 1 has no words to fit onto the notes.', error: true });
  });
});

describe('keys faster than the page renders', () => {
  it('a second key before the moved cursor is rendered goes in after the first', async () => {
    const t = setup();
    // The page's setCursor only takes effect on its next render (the context is not given again here).
    t.ctx.setCursor = (b) => t.cursors.push(b);
    t.entry.setContext({ ...t.ctx });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    midi.off(60);
    midi.on(62);
    midi.off(62);
    expect(t.entry.view().shown).toEqual([
      { start: 0, duration: 0.5, midi: 60 },
      { start: 0.5, duration: 0.5, midi: 62 },
    ]);
    expect(t.cursors).toEqual([0.5, 1]);
  });
});

describe('Backspace that removes nothing, or the last note', () => {
  const sung = [{ start: 0, duration: 1, midi: 60 }, { start: 2, duration: 1, midi: 64 }];

  it('at cursor 0 nothing happens and no edit is sent (an edit would take the words off a sung section)', async () => {
    const t = setup({ notes: sung, cursor: 0 });
    expect(t.entry.backspace()).toBe(false);
    await tick();
    expect(t.sent).toHaveLength(0);
    expect(t.cursors).toEqual([]);
    expect(t.entry.view().shown).toBeUndefined();
  });

  it('over an empty step the cursor steps back and no edit is sent', async () => {
    const t = setup({ notes: sung, cursor: 2 });
    expect(t.entry.backspace()).toBe(true);
    await tick();
    expect(t.sent).toHaveLength(0);
    expect(t.cursors).toEqual([1.5]);
    expect(t.entry.view().shown).toBeUndefined();
    expect(t.entry.view().pending).toBe(0);
  });

  it('the last note is not taken out: the view says why and nothing is sent', async () => {
    const t = setup({ notes: [{ start: 0, duration: 0.5, midi: 60 }], cursor: 0.5 });
    expect(t.entry.backspace()).toBe(true);
    await tick();
    expect(t.sent).toHaveLength(0);
    expect(t.entry.view().shown).toBeUndefined();
    expect(t.entry.view().message).toEqual({ text: "A section's lead needs at least one note", error: true });
  });

  it('a refused removal is worded as a removal', async () => {
    const t = setup({ notes: sung, cursor: 0.5 });
    t.entry.backspace();
    await tick();
    t.sent[0]!.answer.reject(new Error('Sing is running on this song'));
    await tick();
    await tick();
    expect(t.entry.view().message).toEqual({ text: 'The note could not be taken out: Sing is running on this song', error: true });
  });
});

describe('a refused edit puts the cursor back', () => {
  it('to where it was before that edit, so the next key lands there', async () => {
    const t = setup({ cursor: 1 });
    const midi = fakeMidi();
    await t.entry.start(midi.nav);
    midi.on(60);
    midi.off(60);
    midi.on(62);
    midi.off(62);
    expect(t.ctx.cursor).toBe(2);
    await tick();
    t.sent[0]!.answer.reject(new Error('refused'));
    await tick();
    await tick();
    expect(t.ctx.cursor).toBe(1);
    midi.on(64);
    expect(t.entry.view().shown).toEqual([{ start: 1, duration: 0.5, midi: 64 }]);
  });
});

describe('Scale notes only', () => {
  it('on in a C major song: key 61 sounds and is entered as 62; off, 61 stays 61', async () => {
    const on = setup({ scaleKey: 'C' });
    const midiOn = fakeMidi();
    await on.entry.start(midiOn.nav);
    midiOn.on(61, 100);
    expect(on.piano.played).toEqual(['on 62 100']);
    expect(on.entry.view().shown).toEqual([{ start: 0, duration: 0.5, midi: 62 }]);
    midiOn.off(61);
    // The note that sounded is the one released.
    expect(on.piano.played).toEqual(['on 62 100', 'off 62']);

    const off = setup();
    const midiOff = fakeMidi();
    await off.entry.start(midiOff.nav);
    midiOff.on(61, 100);
    expect(off.piano.played).toEqual(['on 61 100']);
    expect(off.entry.view().shown).toEqual([{ start: 0, duration: 0.5, midi: 61 }]);
  });
});
