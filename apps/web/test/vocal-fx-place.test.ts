// Placing vocal effects by hand (owner 2026-11-29): the piano roll's Add vocal effect menu, Approve in every Chorus,
// and approving an effect made by an older version (rendered again). Pure functions of the song.

import { describe, expect, it } from 'vitest';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { linesOf } from '@casperaki/song-schema/vocal-fx-moments';

import { addEffectMenu, approveLabel, approvePlan, everyLabel, notesForMenu, sectionTypeLabel, skippedMessage } from '../src/editor/sequencer/vocalFxPlace';

const n = (start: number, duration: number, word: string, midi = 64) => ({ start, duration, midi, word, phonemes: ['ah'] });
const BPM = 120;

function song(sections: { name: string; bars: number; notes?: ReturnType<typeof n>[]; type?: string }[], artifacts: AIArtifact[] = []): Song {
  const sungMelody: Record<string, unknown> = {};
  for (const s of sections) if (s.notes) sungMelody[s.name] = s.notes;
  return {
    bpm: BPM,
    songStructure: sections.map((s) => ({ name: s.name, bars: Array.from({ length: s.bars }, () => ({})), ...(s.type ? { type: s.type } : {}) })),
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody } } },
    aiArtifacts: artifacts,
  } as unknown as Song;
}

// "Notice me" (a 2-beat gap after it), then "Oh" on beat 8
const chorus = (extra = true) => [n(0.5, 1, 'No-'), n(1.5, 1, 'Tice'), n(2.5, 1, 'Me'), ...(extra ? [n(8, 2, 'Oh')] : [])];
const sections = [
  { name: 'verse1', bars: 4, notes: [n(1, 1, 'Hi')] },
  { name: 'chorus1', bars: 4, notes: chorus() },
  { name: 'chorus2', bars: 4, notes: [n(0.5, 1, 'Hey')] },
  { name: 'chorus3', bars: 4, notes: chorus() },
];

function fx(id: string, segment: string, o: { effect: string; mode: 'add' | 'replace'; words: string; startSec: number; old?: boolean; approved?: boolean }): AIArtifact {
  return {
    id,
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: ['a'.repeat(64)] },
    output: { uri: 'vocal-take:x.ogg', sha256: 'b'.repeat(64), durationSeconds: 1 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    vocalFx: {
      effect: o.effect,
      mode: o.mode,
      startSec: o.startSec,
      endSec: o.startSec + 1,
      words: o.words,
      reason: 'A word left hanging.',
      ...(o.mode === 'add' && !o.old ? { previewStartSec: o.startSec, previewEndSec: o.startSec + 2 } : {}),
      ...(o.approved ? { approved: true } : {}),
    },
  } as unknown as AIArtifact;
}

describe('the Add vocal effect menu', () => {
  const s = song(sections);
  const lines = linesOf(s);

  it('lists every suggested effect on a word, enabled where it fits and greyed with why, with "here and in every Chorus"', () => {
    const menu = addEffectMenu(s, lines, 'chorus1', [2.5]);
    if ('none' in menu) throw new Error(menu.none);
    expect(menu.title).toBe('“Me”');
    const byEffect = new Map(menu.items.map((it) => [it.effect, it]));
    // the retired effects are not offered
    expect(byEffect.has('wordStutter')).toBe(false);
    expect(byEffect.has('hardTune')).toBe(false);
    expect(byEffect.get('delayThrow')).toMatchObject({ label: 'Delay throw', place: { segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'Added by hand.' } });
    // a reverse swell rises into a line's first word: greyed, with the rule's reason
    expect(byEffect.get('reverseSwell')!.place).toBeUndefined();
    expect(byEffect.get('reverseSwell')!.why).toBe('a reverse swell rises into the first word of a line');
    // a line effect covers the line, an echo the line's last words
    expect(byEffect.get('telephone')!.label).toBe('Telephone on “Notice Me”');
    expect(byEffect.get('echo')!.label).toMatch(/^Echo on “/u);
    // in every chorus: chorus3 sings "Me", chorus2 does not
    expect(byEffect.get('delayThrow')!.everywhere).toEqual({
      label: 'Delay throw here and in every Chorus',
      place: [byEffect.get('delayThrow')!.place, expect.objectContaining({ segment: 'chorus3', line: 0, firstNote: 2, lastNote: 2 })],
      skipped: [{ segment: 'chorus2', why: '“Me” is not sung there' }],
    });
  });

  it('greys word effects on notes of several words; refuses notes of two lines or not of the melody', () => {
    const two = addEffectMenu(s, lines, 'chorus1', [0.5, 2.5]);
    if ('none' in two) throw new Error(two.none);
    expect(two.title).toBe('“Notice Me”');
    expect(two.items.find((it) => it.effect === 'delayThrow')!.why).toBe('it goes on one word: choose notes of one word');
    expect(two.items.find((it) => it.effect === 'underwater')!.place).toBeDefined();
    expect(addEffectMenu(s, lines, 'chorus1', [2.5, 8])).toEqual({ none: 'Choose notes of one sung line.' });
    expect(addEffectMenu(s, lines, 'chorus1', [3])).toEqual({ none: 'These notes are not the sung melody (sing the section first).' });
    expect(addEffectMenu(song([...sections, { name: 'outro1', bars: 2 }]), lines, 'outro1', [0])).toEqual({ none: 'Outro 1 has no sung words: write the lyrics and sing it first.' });
  });

  it('a right-click on a selected note means every selected note; elsewhere the clicked one', () => {
    const notes = [{ start: 0 }, { start: 1 }, { start: 2 }, { start: 3 }];
    expect(notesForMenu(notes, 1, { start: 1, end: 3 })).toEqual([1, 2]);
    expect(notesForMenu(notes, 3, { start: 1, end: 3 })).toEqual([3]);
    expect(notesForMenu(notes, 0, undefined)).toEqual([0]);
  });

  it('names a section type for people, and offers "every <type>" only where there are other sections of it', () => {
    expect(sectionTypeLabel(s, 'chorus2')).toBe('Chorus');
    expect(everyLabel(s, 'chorus1')).toBe('every Chorus');
    expect(everyLabel(s, 'verse1')).toBeUndefined();
    const hook = song([...sections, { name: 'Hook', bars: 4, notes: [n(1, 1, 'Me')] }, { name: 'part9', bars: 2 }]);
    expect(everyLabel(hook, 'part9')).toBeUndefined();
    expect(everyLabel(song([...sections.slice(0, 2), { name: 'Hook', bars: 4, notes: [n(1, 1, 'Me')], type: 'chorus' }]), 'chorus1')).toBe('every Chorus');
  });
});

describe('Approve', () => {
  const current = fx('vocal-fx:chorus1:delayThrow:1', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2 });
  const older = fx('vocal-fx:chorus1:delayThrow:2', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, old: true });

  it('approves a current effect as it is; in every Chorus it also places the same effect on the same words there', () => {
    const s = song(sections, [current]);
    expect(approveLabel(current)).toBe('Approve');
    expect(approvePlan(s, linesOf(s), current, false)).toEqual({ approveId: current.id, place: [], skipped: [] });
    const all = approvePlan(s, linesOf(s), current, true);
    expect(all.approveId).toBe(current.id);
    expect(all.place).toEqual([{ segment: 'chorus3', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'Like the one in Chorus 1: A word left hanging.' }]);
    expect(skippedMessage(all.skipped)).toBe('Not in Chorus 2: “Me” is not sung there.');
  });

  it('skips a section that already has the effect on those words', () => {
    const there = fx('vocal-fx:chorus3:delayThrow:3', 'chorus3', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2 });
    const s = song(sections, [current, there]);
    const all = approvePlan(s, linesOf(s), current, true);
    expect(all.place).toEqual([]);
    expect(all.skipped).toContainEqual({ segment: 'chorus3', why: 'it already has this effect on “Me”' });
  });

  it('renders an effect made by an older version again in its place (approved when it arrives)', () => {
    const s = song(sections, [older]);
    expect(approveLabel(older)).toBe('Approve (re-renders it)');
    const plan = approvePlan(s, linesOf(s), older, false);
    expect(plan.approveId).toBeUndefined();
    expect(plan.place).toEqual([{ segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'A word left hanging.', replaces: older.id }]);
    const all = approvePlan(s, linesOf(s), older, true);
    expect(all.place.map((p) => [p.segment, p.replaces])).toEqual([['chorus1', older.id], ['chorus3', undefined]]);
  });

  it('refuses an effect that is approved already', () => {
    const done = fx('vocal-fx:chorus1:delayThrow:4', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, approved: true });
    const s = song(sections, [done]);
    expect(() => approvePlan(s, linesOf(s), done, true)).toThrow(/already approved/u);
  });
});
