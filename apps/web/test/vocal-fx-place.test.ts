// Placing vocal effects by hand (owner 2026-11-29): the piano roll's Add vocal effect menu, Approve in every Chorus,
// and approving an effect made by an older version (rendered again). Pure functions of the song.

import { describe, expect, it } from 'vitest';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { existingMoments, linesOf } from '@casperaki/song-schema/vocal-fx-moments';

import { addEffectMenu, approveEveryMessage, approvePlan, everyLabel, notesForMenu, planMessage, playingTakes, rerenderPlan, sectionTypeLabel, skippedMessage, type PlaceContext } from '../src/editor/sequencer/vocalFxPlace';
import { takeKey } from '../src/editor/singing';

const n = (start: number, duration: number, word: string, midi = 64) => ({ start, duration, midi, word, phonemes: ['ah'] });
const BPM = 120;

const TAKE_SHA = 'a'.repeat(64);

/** The lead take of a section (every vocal-fx artifact below was made from it). */
const take = (segment: string, o: { muted?: boolean } = {}): AIArtifact =>
  ({
    id: `take-${segment}`,
    kind: 'soulx-vocal',
    modelId: 'soulx',
    modelVersion: '1',
    conditioning: { hashes: ['f'.repeat(64)] },
    output: { uri: `vocal-take:${TAKE_SHA}.ogg`, sha256: TAKE_SHA, durationSeconds: 16 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    ...(o.muted ? { muted: true } : {}),
  }) as AIArtifact;

function song(sections: { name: string; bars: number; notes?: ReturnType<typeof n>[]; type?: string }[], artifacts: AIArtifact[] = []): Song {
  const sungMelody: Record<string, unknown> = {};
  for (const s of sections) if (s.notes) sungMelody[s.name] = s.notes;
  if (!artifacts.some((a) => a.kind === 'soulx-vocal')) artifacts = [...sections.filter((s) => s.notes).map((s) => take(s.name)), ...artifacts];
  return {
    bpm: BPM,
    genre: 'brightPop',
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

/** A section's written note starts in order (the piano roll): here the same as the sung ones. */
const written = (segment: string) => (sections.find((x) => x.name === segment)?.notes ?? []).map((x) => x.start);

/** The checks' context, every take playing but the `stale` sections'. */
const ctxOf = (s: Song, stale: string[] = []): PlaceContext => ({ song: s, lines: linesOf(s), playing: playingTakes(s, new Set(stale.map((x) => takeKey('Vocal', x)))) });

function fx(id: string, segment: string, o: { effect: string; mode: 'add' | 'replace'; words: string; startSec: number; old?: boolean; approved?: boolean; off?: boolean }): AIArtifact {
  return {
    id,
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: [TAKE_SHA] },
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
    ...(o.off ? { muted: true } : {}),
  } as unknown as AIArtifact;
}

describe('the Add vocal effect menu', () => {
  const s = song(sections);
  const lines = linesOf(s);

  it('lists every suggested effect on a word, enabled where it fits and greyed with why, with "here and in every Chorus"', () => {
    const menu = addEffectMenu(ctxOf(s), 'chorus1', [2.5], written('chorus1'));
    if ('none' in menu) throw new Error(menu.none);
    expect(menu.title).toBe('“Me”');
    const byEffect = new Map(menu.items.map((it) => [it.effect, it]));
    // the retired word stutter is not offered; hard tune is again (rebuilt on WORLD), on the whole line
    expect(byEffect.has('wordStutter')).toBe(false);
    expect(byEffect.get('hardTune')!.label).toBe('Hard tune on “Notice Me”');
    expect(byEffect.get('delayThrow')).toMatchObject({ label: 'Delay throw', plan: { place: [{ segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'Added by hand.' }], warnings: [] } });
    // a reverse swell rises into a line's first word: greyed, with the rule's reason
    expect(byEffect.get('reverseSwell')!.plan).toBeUndefined();
    expect(byEffect.get('reverseSwell')!.why).toBe('a reverse swell rises into the first word of a line');
    // a line effect covers the line, an echo the line's last words
    expect(byEffect.get('telephone')!.label).toBe('Telephone on “Notice Me”');
    expect(byEffect.get('echo')!.label).toMatch(/^Echo on “/u);
    // in every chorus: chorus3 sings "Me", chorus2 does not
    expect(byEffect.get('delayThrow')!.everywhere).toEqual({
      label: 'Delay throw here and in every Chorus',
      plan: {
        place: [byEffect.get('delayThrow')!.plan!.place[0], expect.objectContaining({ segment: 'chorus3', line: 0, firstNote: 2, lastNote: 2 })],
        warnings: [],
        displaces: [],
        replacesGroups: [],
        skipped: [{ segment: 'chorus2', why: '“Me” is not sung there' }],
      },
    });
    // a rule of taste broken (a lead-in stutter on "Me", sung right after "Notice": no free beat before it) shows as
    // a warning, the placement going ahead
    expect(byEffect.get('stutter')!.plan!.warnings.map((w) => w.why)).toEqual([expect.stringMatching(/^a lead-in stutter needs a beat plus/u)]);
  });

  it('greys word effects on notes of several words; refuses notes of two lines or not of the melody', () => {
    const two = addEffectMenu(ctxOf(s), 'chorus1', [0.5, 2.5], written('chorus1'));
    if ('none' in two) throw new Error(two.none);
    expect(two.title).toBe('“Notice Me”');
    expect(two.items.find((it) => it.effect === 'delayThrow')!.why).toBe('it goes on one word: choose notes of one word');
    expect(two.items.find((it) => it.effect === 'underwater')!.plan).toBeDefined();
    expect(addEffectMenu(ctxOf(s), 'chorus1', [2.5, 8], written('chorus1'))).toEqual({ none: 'Choose notes of one sung line.' });
    // every genre (owner 2026-12-11)
    expect(addEffectMenu(ctxOf({ ...s, genre: 'ballad' } as Song), 'chorus1', [2.5], written('chorus1'))).toEqual(addEffectMenu(ctxOf(s), 'chorus1', [2.5], written('chorus1')));
    expect(addEffectMenu(ctxOf(s), 'chorus1', [3], written('chorus1'))).toEqual({ none: 'These notes are not the sung melody (sing the section first).' });
    expect(addEffectMenu(ctxOf(song([...sections, { name: 'outro1', bars: 2 }])), 'outro1', [0], written('outro1'))).toEqual({ none: 'Outro 1 has no sung words: write the lyrics and sing it first.' });
  });

  it('a right-click on a selected note means every selected note; elsewhere the clicked one', () => {
    const notes = [0, 1, 2, 3].map((start) => ({ start, length: 1 }));
    expect(notesForMenu(notes, 1, { start: 1, end: 3 })).toEqual([1, 2]);
    expect(notesForMenu(notes, 3, { start: 1, end: 3 })).toEqual([3]);
    expect(notesForMenu(notes, 0, undefined)).toEqual([0]);
    // a note the selection only grazes is not taken; one it mostly covers is
    expect(notesForMenu(notes, 1, { start: 0.75, end: 3.25 })).toEqual([1, 2]);
    expect(notesForMenu(notes, 1, { start: 0.25, end: 2.75 })).toEqual([0, 1, 2]);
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

describe('Approve and Re-render', () => {
  const current = fx('vocal-fx:chorus1:delayThrow:1', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2 });
  const older = fx('vocal-fx:chorus1:delayThrow:2', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, old: true });
  const withTakes = (...a: AIArtifact[]) => song(sections, [...sections.map((x) => take(x.name)), ...a]);

  it('approves an effect as it is, an older one too; in every Chorus it also places the same effect on the same words', () => {
    const s = withTakes(current);
    expect(approvePlan(ctxOf(s), current, false)).toEqual({ approveId: current.id, alsoApprove: [], approvedThere: [], place: [], warnings: [], displaces: [], replacesGroups: [], skipped: [] });
    expect(approvePlan(ctxOf(withTakes(older)), older, false).approveId).toBe(older.id);
    const all = approvePlan(ctxOf(s), current, true);
    expect(all.approveId).toBe(current.id);
    expect(all.place).toEqual([{ segment: 'chorus3', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'Like the one in Chorus 1: A word left hanging.' }]);
    expect(skippedMessage(all.skipped)).toBe('Not in Chorus 2: “Me” is not sung there.');
  });

  it('in every Chorus approves the pending copy a section already has (placing nothing there), and says so', () => {
    const there = fx('vocal-fx:chorus3:delayThrow:3', 'chorus3', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, off: true });
    const plan = approvePlan(ctxOf(withTakes(current, there)), current, true);
    expect([plan.approveId, plan.alsoApprove, plan.place]).toEqual([current.id, [there.id], []]);
    expect(plan.skipped).toEqual([{ segment: 'chorus2', why: '“Me” is not sung there' }]);
    expect(approveEveryMessage(plan)).toBe('Made the one already in Chorus 3 active.');
    // one already approved there: nothing to do in that section
    const done = fx('vocal-fx:chorus3:delayThrow:4', 'chorus3', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, approved: true });
    const already = approvePlan(ctxOf(withTakes(current, done)), current, true);
    expect([already.alsoApprove, already.place]).toEqual([[], []]);
    expect(already.skipped).toContainEqual({ segment: 'chorus3', why: 'it is active there already' });
    // a pending copy whose take does not play there (stale): not approved, said why
    const silent = approvePlan(ctxOf(withTakes(current, there), ['chorus3']), current, true);
    expect(silent.alsoApprove).toEqual([]);
    expect(silent.skipped).toContainEqual({ segment: 'chorus3', why: 'its effect there is silent: its take does not play (sing the section, or unmute its take)' });
    // copies to render and ones approved, both named
    expect(approveEveryMessage({ ...plan, place: [plan.approveId as never, plan.approveId as never] })).toBe('Rendering 2 copies (Tasks menu); they arrive active. Made the one already in Chorus 3 active.');
    expect(approveEveryMessage({ ...plan, approvedThere: [] })).toBe('');
  });

  it('in every Chorus skips a section where it was rejected, one whose take does not play', () => {
    const rejected = withTakes(current);
    (rejected.generator!.params as { params: Record<string, unknown> }).params.vocalFxRejected = [{ segment: 'chorus3', effect: 'delayThrow', words: 'Me' }];
    const r = approvePlan(ctxOf(rejected), current, true);
    expect([r.place, r.skipped]).toEqual([[], [{ segment: 'chorus2', why: '“Me” is not sung there' }, { segment: 'chorus3', why: 'you rejected this effect on “Me” there' }]]);
    const stale = approvePlan(ctxOf(withTakes(current), ['chorus3']), current, true);
    expect(stale.skipped).toContainEqual({ segment: 'chorus3', why: 'its lead take does not play (sing the section, or unmute its take)' });
  });

  it('a copy displaces an unticked suggestion in its way and is refused by a ticked one, before any task starts', () => {
    const offTel = fx('vocal-fx:chorus3:telephone:5', 'chorus3', { effect: 'telephone', mode: 'replace', words: 'Notice Me', startSec: 0.2, off: true });
    const d = approvePlan(ctxOf(withTakes(current, offTel)), current, true);
    expect(d.place.map((p) => p.segment)).toEqual(['chorus3']);
    expect(d.displaces).toEqual(['telephone on “Notice Me” in Chorus 3']);
    expect(planMessage(d)).toContain('It takes the place of the unticked telephone on “Notice Me” in Chorus 3.');
    const onTel = fx('vocal-fx:chorus3:telephone:6', 'chorus3', { effect: 'telephone', mode: 'replace', words: 'Notice Me', startSec: 0.2 });
    const r = approvePlan(ctxOf(withTakes(current, onTel)), current, true);
    expect(r.place).toEqual([]);
    expect(r.skipped).toContainEqual({ segment: 'chorus3', why: 'too close to the telephone on "Notice Me", which is already in the song' });
  });

  it('Re-render is offered for an older effect whose moment still fits, not for one that no longer fits, nor a current one', () => {
    expect(rerenderPlan(ctxOf(withTakes(current)), current)).toBeUndefined();
    const ok = rerenderPlan(ctxOf(withTakes(older)), older)!;
    expect(ok.refusal).toBeUndefined();
    expect(ok.place).toEqual([{ segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect: 'delayThrow', reason: 'A word left hanging.', replaces: older.id }]);
    // an approved telephone now on its line: the older delay throw no longer fits (it overlaps it); still approvable as it is
    const tel = fx('vocal-fx:chorus1:telephone:7', 'chorus1', { effect: 'telephone', mode: 'replace', words: 'Notice Me', startSec: 0.2, approved: true });
    const s = withTakes(older, tel);
    const no = rerenderPlan(ctxOf(s), older)!;
    expect(no.refusal).toBe('too close to the telephone on "Notice Me", which is already in the song');
    expect(approvePlan(ctxOf(s), older, false).approveId).toBe(older.id);
  });

  it('Re-render is not offered, with why, for an older effect whose take does not play or whose words are gone', () => {
    // its section's take muted
    const muted = song(sections, [...sections.map((x) => take(x.name, { muted: x.name === 'chorus1' })), older]);
    expect(rerenderPlan(ctxOf(muted), older)!.refusal).toBe('its take does not play (it was sung again, changed or muted)');
    // the words changed since (fixedMoment would throw: no line of the section sings "Me" any more)
    const changed = song([sections[0]!, { name: 'chorus1', bars: 4, notes: [n(0.5, 1, 'Hey'), n(1.5, 1, 'You')] }, sections[2]!, sections[3]!], [...sections.map((x) => take(x.name)), older]);
    expect(rerenderPlan(ctxOf(changed), older)!.refusal).toBe('“Me” is no longer sung there');
  });

  it('refuses an effect that is approved already', () => {
    const done = fx('vocal-fx:chorus1:delayThrow:4', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, approved: true });
    expect(() => approvePlan(ctxOf(withTakes(done)), done, true)).toThrow(/already approved/u);
  });
});

describe('existingMoments', () => {
  it('leaves out the effects whose take does not play (stale, muted or another take) and old stutters', () => {
    const a = fx('vocal-fx:chorus1:delayThrow:1', 'chorus1', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2, off: true });
    const b = fx('vocal-fx:chorus3:delayThrow:2', 'chorus3', { effect: 'delayThrow', mode: 'add', words: 'Me', startSec: 1.2 });
    const oldStutter = fx('vocal-fx:chorus3:stutter:3', 'chorus3', { effect: 'stutter', mode: 'replace', words: 'Notice', startSec: 0.2 });
    const s = song(sections, [take('verse1'), take('chorus1'), take('chorus2'), take('chorus3', { muted: true }), a, b, oldStutter]);
    const ctx = ctxOf(s);
    const lines = ctx.lines.filter((l) => ctx.playing.has(l.segment));
    expect(existingMoments(s, lines, ctx.playing, new Set(), new Set(ctx.playing.keys())).map((e) => [e.id, e.displaceable])).toEqual([[a.id, true]]);
    expect(existingMoments(s, lines, ctx.playing, new Set([a.id]), new Set(ctx.playing.keys()))).toEqual([]);
    const staleCtx = ctxOf(song(sections, [take('chorus1'), take('chorus3'), a, b]), ['chorus1']);
    expect(existingMoments(staleCtx.song, staleCtx.lines.filter((l) => staleCtx.playing.has(l.segment)), staleCtx.playing, new Set(), new Set(staleCtx.playing.keys())).map((e) => e.id)).toEqual([b.id]);
  });
});

describe('the Add vocal effect menu over a written melody (owner 2026-12-06: the piano roll keeps the melody as written)', () => {
  const s = song(sections);
  it('the k-th written note is the k-th sung note, whatever its sung timing', () => {
    // written: "Tice" at 2, sung (phrased) at 1.5
    const menu = addEffectMenu(ctxOf(s), 'chorus1', [2], [0.5, 2, 2.5, 8]);
    if ('none' in menu) throw new Error(menu.none);
    expect(menu.title).toBe('“Notice”');
  });
  it('refuses when the piano roll and the sung melody have different numbers of notes', () => {
    expect(addEffectMenu(ctxOf(s), 'chorus1', [2], [0.5, 2, 8])).toEqual({ none: 'The piano roll and the sung melody of Chorus 1 have different notes: sing it again.' });
  });
});

