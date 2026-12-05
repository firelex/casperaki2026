// Alternatives at one position (Task X3 of docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md): the Vocal FX
// list shows one row per position (the effects of a section sharing `vocalFx.group`), with each alternative a
// radio-style choice that has its own Play with and without; choosing another one switches which plays (one edit);
// Approve and Reject act on the chosen one; the timeline shows only the playing member; and a right-click placement
// over a group names the suggestions it replaces.

import { describe, expect, it } from 'vitest';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { linesOf } from '@casperaki/song-schema/vocal-fx-moments';

import { VocalFxGroupRow, VocalFxRow } from '../src/editor/sequencer/VocalFxWindow';
import { chooseOp, groupTicked, saveOp, selectedOf, toggleGroupTick, vocalFxGroups, vocalFxRows, type VocalFxGroupData } from '../src/editor/sequencer/vocalFxList';
import { vocalFxBlocks } from '../src/editor/sequencer/vocalFxTimeline';
import { addEffectMenu, approvePlan, planMessage, playingTakes, rerenderPlan, type PlaceContext } from '../src/editor/sequencer/vocalFxPlace';
import { takeKey } from '../src/editor/singing';

const sha = (c: string) => c.repeat(64);

function take(segment: string, audio: string): AIArtifact {
  return {
    id: `take-${segment}`,
    kind: 'soulx-vocal',
    modelId: 'soulx',
    modelVersion: '1',
    conditioning: { hashes: [sha('f')] },
    output: { uri: `vocal-take:${audio}.ogg`, sha256: audio, durationSeconds: 16 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
  } as AIArtifact;
}

function fx(id: string, segment: string, takeSha: string, o: { effect: string; mode: 'replace' | 'add'; startSec: number; words: string; group?: string; muted?: boolean; approved?: boolean }): AIArtifact {
  return {
    id,
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: [takeSha] },
    output: { uri: `vocal-take:${sha('9')}.ogg`, sha256: sha('9'), durationSeconds: 2 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    vocalFx: {
      effect: o.effect,
      mode: o.mode,
      startSec: o.startSec,
      endSec: o.startSec + 1,
      words: o.words,
      reason: `why ${id}`,
      ...(o.mode === 'add' ? { previewEndSec: o.startSec + 2 } : {}),
      ...(o.group !== undefined ? { group: o.group } : {}),
      ...(o.approved ? { approved: true } : {}),
    },
    ...(o.muted ? { muted: true } : {}),
  } as AIArtifact;
}

/** 120 bpm: a bar is 2 s; verse1 0–16 s, chorus1 16–32 s. In chorus1 a group "g:1" of three alternatives on "away"
 *  (the delay throw plays), a hard tune on its own, and in verse1 a group of one. */
function song(o: { groupMuted?: boolean; approveBloom?: boolean } = {}): Song {
  const bars = (n: number) => Array.from({ length: n }, () => ({}));
  return {
    bpm: 120,
    songStructure: [
      { name: 'verse1', bars: bars(8) },
      { name: 'chorus1', bars: bars(8) },
    ],
    aiArtifacts: [
      take('verse1', sha('a')),
      take('chorus1', sha('b')),
      fx('fx-throw', 'chorus1', sha('b'), { effect: 'delayThrow', mode: 'add', startSec: 6, words: 'away', group: 'g:1', muted: o.groupMuted === true || o.approveBloom === true }),
      fx('fx-syl', 'chorus1', sha('b'), { effect: 'syllableDelay', mode: 'add', startSec: 6.2, words: 'away', group: 'g:1', muted: true }),
      fx('fx-bloom', 'chorus1', sha('b'), { effect: 'reverbBloom', mode: 'add', startSec: 5.5, words: 'away', group: 'g:1', muted: o.approveBloom !== true, approved: o.approveBloom === true }),
      fx('fx-tune', 'chorus1', sha('b'), { effect: 'hardTune', mode: 'replace', startSec: 2.5, words: 'believe' }),
      fx('fx-phone', 'verse1', sha('a'), { effect: 'telephone', mode: 'replace', startSec: 0.5, words: 'on the line', group: 'g:2' }),
    ],
  } as unknown as Song;
}

const NO_STALE: ReadonlySet<string> = new Set();
const noop = () => {};
const groupOf = (s: Song, id: string): VocalFxGroupData => vocalFxGroups(s, vocalFxRows(s, NO_STALE)).find((g) => g.members.some((m) => m.id === id))!;
const renderGroup = (group: VocalFxGroupData, o: { editing?: boolean; ticked?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(VocalFxGroupRow, {
      group,
      editing: o.editing ?? false,
      ticked: o.ticked ?? group.selectedId !== undefined,
      onTick: noop,
      onPlay: noop,
      onChoose: noop,
      onInSong: noop,
      onReject: noop,
      onApprove: noop,
      onUnapprove: noop,
    }),
  );

describe('one row per position', () => {
  it('groups the effects of a section that share a group, in song order; an effect without a group is a row of its own', () => {
    const groups = vocalFxGroups(song(), vocalFxRows(song(), NO_STALE));
    expect(groups.map((g) => [g.section, g.words, g.members.map((m) => m.id), g.selectedId])).toEqual([
      ['Verse 1', 'on the line', ['fx-phone'], 'fx-phone'],
      ['Chorus 1', 'believe', ['fx-tune'], 'fx-tune'],
      // the members in the song's order (the brain stores the top-ranked first); the position at its earliest start
      ['Chorus 1', 'away', ['fx-throw', 'fx-syl', 'fx-bloom'], 'fx-throw'],
    ]);
    // the time of the position: the earliest member, from the song start (16 s + 5.5 s)
    expect(groups[2]!.time).toBe('0:21');
  });

  it('a group whose members are all off has none selected', () => {
    const g = groupOf(song({ groupMuted: true }), 'fx-throw');
    expect(g.selectedId).toBeUndefined();
    expect(selectedOf(g)).toBeUndefined();
  });

  it('two playing members of one group is an error naming both', () => {
    const s = song();
    const broken = { ...s, aiArtifacts: s.aiArtifacts.map((a) => (a.id === 'fx-syl' ? { ...a, muted: undefined } : a)) } as Song;
    expect(() => vocalFxGroups(broken, vocalFxRows(broken, NO_STALE))).toThrow(/fx-throw.*fx-syl|fx-syl.*fx-throw/u);
  });

  it('the same group name in two sections is two positions', () => {
    const s = song();
    const other = fx('fx-verse-g1', 'verse1', sha('a'), { effect: 'echo', mode: 'add', startSec: 9, words: 'far', group: 'g:1' });
    const withOther = { ...s, aiArtifacts: [...s.aiArtifacts, other] } as Song;
    const groups = vocalFxGroups(withOther, vocalFxRows(withOther, NO_STALE));
    expect(groups.map((g) => g.members.map((m) => m.id))).toEqual([['fx-phone'], ['fx-verse-g1'], ['fx-tune'], ['fx-throw', 'fx-syl', 'fx-bloom']]);
  });
});

describe('a group row', () => {
  it('shows the position once, then each alternative by name with its own Play with and without, the playing one selected', () => {
    const html = renderGroup(groupOf(song(), 'fx-throw'));
    expect(html.match(/Chorus 1/gu)!.length).toBeGreaterThanOrEqual(1);
    expect(html).toContain('“away”');
    expect(html).toContain('0:21');
    expect(html).toContain('role="radiogroup"');
    for (const name of ['Delay throw', 'Delay (last syllable)', 'Reverb bloom']) expect(html).toContain(name);
    expect(html.match(/▶ with</gu)!.length).toBe(3);
    expect(html.match(/▶ without</gu)!.length).toBe(3);
    const radios = [...html.matchAll(/<button[^>]*role="radio"[^>]*>/gu)].map((m) => m[0]);
    expect(radios.length).toBe(3);
    expect(radios.map((r) => /aria-checked="true"/u.test(r))).toEqual([true, false, false]);
    // each alternative is findable by its id (the timeline's click scrolls to it)
    for (const id of ['fx-throw', 'fx-syl', 'fx-bloom']) expect(html).toContain(`data-fx-id="${id}"`);
  });

  it('none selected when all are off; Approve and Reject wait for a choice', () => {
    const html = renderGroup(groupOf(song({ groupMuted: true }), 'fx-throw'));
    expect(html).not.toContain('aria-checked="true"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve<\/button>/u);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Reject<\/button>/u);
  });

  it('Approve and Reject name the selected alternative', () => {
    const html = renderGroup(groupOf(song(), 'fx-throw'));
    expect(html).toContain('aria-label="Approve the delay throw on “away”"');
    expect(html).toContain('aria-label="Reject the delay throw on “away”"');
    const approved = renderGroup(groupOf(song({ approveBloom: true }), 'fx-throw'));
    expect(approved).toContain('✓ Approved');
    expect(approved).toContain('aria-label="Unapprove the reverb bloom on “away”"');
  });

  it('in Edit the choice waits (Save sends the ticks), as Approve and Reject do', () => {
    const html = renderGroup(groupOf(song(), 'fx-throw'), { editing: true });
    const radios = [...html.matchAll(/<button[^>]*role="radio"[^>]*>/gu)].map((m) => m[0]);
    expect(radios.every((r) => /disabled=""/u.test(r))).toBe(true);
    expect(html).not.toContain('>Reject<');
  });

  it('a group of one looks exactly like the row of an effect without a group', () => {
    const g = groupOf(song(), 'fx-phone');
    const row = vocalFxRows(song(), NO_STALE).find((r) => r.id === 'fx-phone')!;
    const single = renderToStaticMarkup(
      createElement(VocalFxRow, { row, editing: false, ticked: true, onTick: noop, onPlay: noop, onInSong: noop, onReject: noop, onApprove: noop, onUnapprove: noop }),
    );
    expect(renderGroup(g)).toBe(single);
  });
});

/** The elements of a rendered tree (function components are not run: their props are what the row wired). */
function elementsOf(node: ReactNode): { type: unknown; props: Record<string, unknown> }[] {
  if (Array.isArray(node)) return node.flatMap(elementsOf);
  if (!isValidElement(node)) return [];
  const props = node.props as Record<string, unknown>;
  return [{ type: node.type, props }, ...elementsOf(props.children as ReactNode)];
}

describe('choosing another alternative', () => {
  it("a click on an alternative's radio calls onChoose with that member; on the selected one it does not", () => {
    const chosen: string[] = [];
    const tree = VocalFxGroupRow({
      group: groupOf(song(), 'fx-throw'),
      editing: false,
      ticked: true,
      onTick: noop,
      onPlay: noop,
      onChoose: (id) => chosen.push(id),
      onInSong: noop,
      onReject: noop,
      onApprove: noop,
      onUnapprove: noop,
    });
    const radios = elementsOf(tree).filter((e) => e.props.role === 'radio');
    expect(radios.length).toBe(3);
    for (const r of radios) (r.props.onClick as () => void)();
    expect(chosen).toEqual(['fx-syl', 'fx-bloom']);
  });


  it('sends one setVocalFxOn: the chosen one on, the rest of its group off, every other row unchanged', () => {
    const s = song();
    const rows = vocalFxRows(s, NO_STALE);
    expect(chooseOp(rows, groupOf(s, 'fx-throw'), 'fx-bloom')).toEqual({ kind: 'setVocalFxOn', onIds: ['fx-phone', 'fx-tune', 'fx-bloom'] });
    // from none selected
    const off = song({ groupMuted: true });
    expect(chooseOp(vocalFxRows(off, NO_STALE), groupOf(off, 'fx-throw'), 'fx-syl')).toEqual({ kind: 'setVocalFxOn', onIds: ['fx-phone', 'fx-tune', 'fx-syl'] });
  });

  it('in a group with an approved member, the chosen one is approved instead (the position stays approved)', () => {
    const s = song({ approveBloom: true });
    expect(chooseOp(vocalFxRows(s, NO_STALE), groupOf(s, 'fx-throw'), 'fx-throw')).toEqual({ kind: 'approveVocalFx', id: 'fx-throw' });
  });

  it('refuses the one already playing, or one not of the group', () => {
    const s = song();
    const rows = vocalFxRows(s, NO_STALE);
    expect(() => chooseOp(rows, groupOf(s, 'fx-throw'), 'fx-throw')).toThrow(/already/u);
    expect(() => chooseOp(rows, groupOf(s, 'fx-throw'), 'fx-tune')).toThrow(/fx-tune/u);
  });
});

describe('Edit with groups', () => {
  it("a group's tick turns its selected member on, or its first when none is", () => {
    const s = song({ groupMuted: true });
    const g = groupOf(s, 'fx-throw');
    expect(groupTicked(new Set(), g)).toBe(false);
    const on = toggleGroupTick(new Set(['fx-tune']), g);
    expect([...on]).toEqual(['fx-tune', 'fx-throw']);
    expect(groupTicked(on, g)).toBe(true);
    expect([...toggleGroupTick(on, g)]).toEqual(['fx-tune']);
    const playing = groupOf(song(), 'fx-throw');
    expect([...toggleGroupTick(toggleGroupTick(new Set(['fx-throw']), playing), playing)]).toEqual(['fx-throw']);
  });

  it('Save refuses two ticked alternatives of one position, naming them', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    expect(() => saveOp(rows, new Set(['fx-throw', 'fx-syl']))).toThrow(/fx-throw.*fx-syl/u);
  });
});

describe('the timeline with groups', () => {
  it('shows only the playing member of a group, and says it has alternatives', () => {
    const blocks = vocalFxBlocks(song(), NO_STALE);
    expect(blocks.map((b) => b.id)).toEqual(['fx-phone', 'fx-tune', 'fx-throw']);
    expect(blocks.find((b) => b.id === 'fx-throw')!.title).toBe('Delay throw on “away” (Chorus 1): on, one of 3 alternatives. Click to see it in Vocal FX.');
    expect(blocks.find((b) => b.id === 'fx-phone')!.title).toBe('Telephone on “on the line” (Verse 1): on. Click to see it in Vocal FX.');
  });

  it('a group with none playing shows its first member, unticked', () => {
    const blocks = vocalFxBlocks(song({ groupMuted: true }), NO_STALE);
    expect(blocks.map((b) => [b.id, b.look])).toEqual([
      ['fx-phone', 'solid'],
      ['fx-tune', 'solid'],
      ['fx-throw', 'outline'],
    ]);
  });
});

// The place tests' fixture: chorus lines sung from notes (a note's word, "-" joining syllables).
const n = (start: number, duration: number, word: string, midi = 64) => ({ start, duration, midi, word, phonemes: ['ah'] });
const TAKE_SHA = sha('a');
function placeSong(notes: ReturnType<typeof n>[], artifacts: AIArtifact[]): Song {
  return {
    bpm: 120,
    genre: 'brightPop',
    songStructure: [{ name: 'chorus1', bars: [{}, {}, {}, {}] }, { name: 'chorus3', bars: [{}, {}, {}, {}] }],
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: 120, params: { sungMelody: { chorus1: notes, chorus3: notes } } } },
    aiArtifacts: [take('chorus1', TAKE_SHA), { ...take('chorus3', TAKE_SHA), id: 'take-chorus3' } as AIArtifact, ...artifacts],
  } as unknown as Song;
}
const ctxOf = (s: Song): PlaceContext => ({ song: s, lines: linesOf(s), playing: playingTakes(s, new Set<string>([takeKey('Vocal', 'none')])) });

describe('placing by hand with groups', () => {
  // "Notice Me" then a long gap, then "Oh"
  const chorus = [n(0.5, 1, 'No-'), n(1.5, 1, 'Tice'), n(2.5, 1, 'Me'), n(8, 2, 'Oh')];

  it('a placement over a group of unticked suggestions says it replaces the suggestions at their words', () => {
    const delay = fx('vocal-fx:chorus1:delayThrow:1', 'chorus1', TAKE_SHA, { effect: 'delayThrow', mode: 'add', startSec: 1.2, words: 'Me' });
    const tel = (id: string, effect: string) => fx(id, 'chorus3', TAKE_SHA, { effect, mode: 'replace', startSec: 0.2, words: 'Notice Me', group: 'g:9', muted: true });
    const s = placeSong(chorus, [delay, tel('vocal-fx:chorus3:telephone:1', 'telephone'), tel('vocal-fx:chorus3:underwater:1', 'underwater')]);
    const plan = approvePlan(ctxOf(s), delay, true);
    expect(plan.place.map((p) => p.segment)).toEqual(['chorus3']);
    expect(plan.displaces).toEqual([]);
    expect(plan.replacesGroups).toEqual(['“Notice Me” in Chorus 3']);
    expect(planMessage(plan)).toBe('It replaces the suggestions at “Notice Me” in Chorus 3.');
  });

  it('names each removed member when a placement removes only some of a group', () => {
    const delay = fx('vocal-fx:chorus1:delayThrow:1', 'chorus1', TAKE_SHA, { effect: 'delayThrow', mode: 'add', startSec: 1.2, words: 'Me' });
    const member = (id: string, effect: string) => fx(id, 'chorus3', TAKE_SHA, { effect, mode: 'replace', startSec: 0.2, words: 'Notice Me', group: 'g:9', muted: true });
    // a third member on "Oh", the next line: out of the copy's way, so it stays
    const oh = fx('vocal-fx:chorus3:tapeStop:1', 'chorus3', TAKE_SHA, { effect: 'tapeStop', mode: 'replace', startSec: 4, words: 'Oh', group: 'g:9', muted: true });
    const s = placeSong(chorus, [delay, member('vocal-fx:chorus3:telephone:1', 'telephone'), member('vocal-fx:chorus3:underwater:1', 'underwater'), oh]);
    const plan = approvePlan(ctxOf(s), delay, true);
    expect(plan.replacesGroups).toEqual([]);
    expect(plan.displaces).toEqual(['telephone on “Notice Me” in Chorus 3', 'underwater on “Notice Me” in Chorus 3']);
  });

  it("Re-render never removes the effect's own alternatives", () => {
    // an older delay throw (its preview the old kind) with an unticked telephone as its alternative, on its line
    const older = { ...fx('vocal-fx:chorus1:delayThrow:2', 'chorus1', TAKE_SHA, { effect: 'delayThrow', mode: 'add', startSec: 1.2, words: 'Me', group: 'g:4' }) } as AIArtifact;
    delete (older.vocalFx as { previewEndSec?: number }).previewEndSec;
    const sibling = fx('vocal-fx:chorus1:telephone:2', 'chorus1', TAKE_SHA, { effect: 'telephone', mode: 'replace', startSec: 0.2, words: 'Notice Me', group: 'g:4', muted: true });
    const plan = rerenderPlan(ctxOf(placeSong(chorus, [older, sibling])), older)!;
    expect(plan.refusal).toBeUndefined();
    expect(plan.place).toEqual([expect.objectContaining({ segment: 'chorus1', effect: 'delayThrow', replaces: older.id })]);
    expect([plan.displaces, plan.replacesGroups]).toEqual([[], []]);
  });

  it('offers a syllable delay on the last note of the line\'s last word, and a reverb bloom on the words chosen', () => {
    // "Hold Lover": the last word has two notes
    const notes = [n(0.5, 1, 'Hold'), n(1.5, 1, 'Lo-'), n(2.5, 1, 'ver'), n(8, 2, 'Oh')];
    const s = placeSong(notes, []);
    const menu = addEffectMenu(ctxOf(s), 'chorus1', [0.5]);
    if ('none' in menu) throw new Error(menu.none);
    const syl = menu.items.find((it) => it.effect === 'syllableDelay')!;
    expect(syl.label).toBe('Delay (last syllable) on “Lover”');
    expect(syl.plan!.place).toEqual([expect.objectContaining({ segment: 'chorus1', line: 0, firstNote: 2, lastNote: 2, effect: 'syllableDelay' })]);
    const two = addEffectMenu(ctxOf(s), 'chorus1', [0.5, 1.5]);
    if ('none' in two) throw new Error(two.none);
    const bloom = two.items.find((it) => it.effect === 'reverbBloom')!;
    expect(bloom.label).toBe('Reverb bloom on “Hold Lover”');
    expect(bloom.plan!.place).toEqual([expect.objectContaining({ firstNote: 0, lastNote: 2, effect: 'reverbBloom' })]);
  });
});
