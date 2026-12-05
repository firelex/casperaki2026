// Add vocal FX's list (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, "What the person sees"): one row per
// effect in song order, Edit turns the ticks into checkboxes, Save sends exactly the ticked ones, Cancel nothing, and a
// row whose take is gone (or changed) has no play buttons.

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AIArtifactSchema, type AIArtifact, type Song } from '@casperaki/song-schema';
import { OLD_STUTTER_VOCAL_FX, OLD_VOCAL_FX_PREVIEW } from '@casperaki/song-schema/vocal-fx';

import { IN_SONG_OFF_HINT, savedNotice, VocalFxRow, VocalFxWindowDescription } from '../src/editor/sequencer/VocalFxWindow';
import { approveOp, editTicks, inSongSec, rejectOp, unapproveOp, vocalFxApproval, VOCAL_FX_STATES_HINT, sameRows, saveOp, toggleTick, VOCAL_FX_LABELS, vocalFxRows, type VocalFxRowData } from '../src/editor/sequencer/vocalFxList';
import { vocalFxMenu } from '../src/editor/singing';
import { vocalFxPreviewUrl } from '../src/api/vocalFx';
import { buildSequencerModel, clipTakes } from '../src/editor/sequencerModel';
import { makeFixtureSong } from './fixture';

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

/** A vocal-fx artifact; an add effect has its previewEndSec unless `old` (made before previews ran to the word's end). */
function fx(id: string, segment: string, takeSha: string, o: { effect: string; mode: 'replace' | 'add'; startSec: number; words: string; reason: string; muted?: boolean; old?: boolean; approved?: boolean }): AIArtifact {
  return {
    id,
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: [takeSha] },
    output: { uri: `vocal-take:${sha('9')}.ogg`, sha256: sha('9'), durationSeconds: 1 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    vocalFx: { effect: o.effect, mode: o.mode, startSec: o.startSec, endSec: o.startSec + 1, words: o.words, reason: o.reason, ...(o.mode === 'add' && !o.old ? { previewEndSec: o.startSec + 2 } : {}), ...(o.approved ? { approved: true } : {}) },
    ...(o.muted ? { muted: true } : {}),
  } as AIArtifact;
}

/** 120 bpm: a bar is 2 s; verse1 is 8 bars (0–16 s), chorus1 starts at 16 s. */
function song(): Song {
  const bars = (n: number) => Array.from({ length: n }, () => ({}));
  return {
    bpm: 120,
    songStructure: [
      { name: 'verse1', bars: bars(8) },
      { name: 'chorus1', bars: bars(8) },
      { name: 'bridge1', bars: bars(8) },
    ],
    aiArtifacts: [
      take('verse1', sha('a')),
      take('chorus1', sha('b')),
      // Listed out of song order on purpose: the list shows song order.
      fx('fx-chorus-throw', 'chorus1', sha('b'), { effect: 'delayThrow', mode: 'add', startSec: 6, words: 'away', reason: 'one-beat gap after the line' }),
      fx('fx-chorus-tune', 'chorus1', sha('b'), { effect: 'hardTune', mode: 'replace', startSec: 2.5, words: 'believe', reason: 'held note, top of the hook' }),
      fx('fx-verse-phone', 'verse1', sha('a'), { effect: 'telephone', mode: 'replace', startSec: 0.5, words: '…on the line', reason: 'the words talk about a phone' }),
      // Its take was sung again: the bridge has no take with this audio.
      fx('fx-bridge-stop', 'bridge1', sha('c'), { effect: 'tapeStop', mode: 'replace', startSec: 4, words: 'falling', reason: 'the word is "falling"', muted: true }),
    ],
  } as unknown as Song;
}

const NO_STALE: ReadonlySet<string> = new Set();

describe('approved and pending vocal effects', () => {
  /** song() with the chorus delay throw approved. */
  function approvedSong(): Song {
    const s = song();
    return {
      ...s,
      aiArtifacts: s.aiArtifacts.map((a) => (a.id === 'fx-chorus-throw' ? { ...a, vocalFx: { ...a.vocalFx!, approved: true } } : a)),
    } as Song;
  }
  const render = (row: VocalFxRowData, editing: boolean, ticked = row.on) =>
    renderToStaticMarkup(createElement(VocalFxRow, { row, editing, ticked, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));

  it('each row is pending or approved, from the artifact (absent marker = pending)', () => {
    const rows = vocalFxRows(approvedSong(), NO_STALE);
    expect(rows.map((r) => [r.id, r.approved])).toEqual([
      ['fx-verse-phone', false],
      ['fx-chorus-tune', false],
      ['fx-chorus-throw', true],
      ['fx-bridge-stop', false],
    ]);
    const throwFx = approvedSong().aiArtifacts.find((a) => a.id === 'fx-chorus-throw')!;
    expect(vocalFxApproval(throwFx)).toBe('approved');
    expect(vocalFxApproval(song().aiArtifacts.find((a) => a.id === 'fx-chorus-throw')!)).toBe('pending');
  });

  it('a pending row says Pending and has Approve and Reject; an approved row says Approved (with a check) and has Unapprove and Reject', () => {
    const rows = vocalFxRows(approvedSong(), NO_STALE);
    const pending = render(rows[1]!, false);
    expect(pending).toContain('>Pending<');
    expect(pending).toContain('>Approve<');
    expect(pending).not.toContain('>Unapprove<');
    expect(pending).toContain('>Reject<');
    expect(pending).toContain('aria-label="Approve the hard tune on “believe”"');
    const approved = render(rows[2]!, false);
    expect(approved).toContain('✓ Approved');
    expect(approved).not.toContain('>Pending<');
    expect(approved).toContain('>Unapprove<');
    expect(approved).not.toContain('>Approve<');
    expect(approved).toContain('>Reject<');
    expect(approved).toContain('aria-label="Unapprove the delay throw on “away”"');
  });

  it('in Edit, Approve and Unapprove are gone (as Reject), and an approved row\'s checkbox is checked and locked with a hint', () => {
    const rows = vocalFxRows(approvedSong(), NO_STALE);
    const approved = render(rows[2]!, true, true);
    expect(approved).not.toContain('>Unapprove<');
    const input = approved.match(/<input[^>]*type="checkbox"[^>]*>/u)![0];
    expect(input).toContain('checked=""');
    expect(input).toContain('disabled=""');
    expect(approved).toContain('approved — unapprove to switch it off');
    const pending = render(rows[1]!, true, true);
    expect(pending).not.toContain('>Approve<');
    expect(pending).not.toMatch(/disabled=""/u);
    expect(pending).not.toContain('approved — unapprove');
  });

  it('an out-of-date pending row cannot be approved (a re-run would not keep it)', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    const html = render(rows[3]!, false);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve<\/button>/u);
  });

  it('Approve and Unapprove send their ops with the row\'s id', () => {
    const rows = vocalFxRows(approvedSong(), NO_STALE);
    expect(approveOp(rows[1]!)).toEqual({ kind: 'approveVocalFx', id: 'fx-chorus-tune' });
    expect(unapproveOp(rows[2]!)).toEqual({ kind: 'unapproveVocalFx', id: 'fx-chorus-throw' });
    expect(() => approveOp(rows[2]!)).toThrow(/already approved/u);
    expect(() => unapproveOp(rows[1]!)).toThrow(/not approved/u);
  });

  it('Edit starts with the approved ones ticked, and Save always sends them on', () => {
    const rows = vocalFxRows(approvedSong(), NO_STALE);
    expect(editTicks(rows).has('fx-chorus-throw')).toBe(true);
    // Untick everything else: the approved one still goes on.
    expect(saveOp(rows, new Set()).onIds).toEqual(['fx-chorus-throw']);
    expect(saveOp(rows, new Set(['fx-verse-phone'])).onIds).toEqual(['fx-verse-phone', 'fx-chorus-throw']);
  });

  it('the window says in one line what the states mean', () => {
    expect(VOCAL_FX_STATES_HINT).toBe('Pending effects are suggestions; Approve keeps one through every new run; Reject removes it for good.');
    const html = renderToStaticMarkup(createElement(VocalFxWindowDescription));
    expect(html).toContain(VOCAL_FX_STATES_HINT);
    expect(html).not.toContain('keeps the ticked ones');
  });
});

describe('the Vocal FX list', () => {
  it('has one row per effect, in song order, with the section, the words, the effect in words and the reason', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    expect(rows.map((r) => [r.section, r.words, r.effect, r.reason, r.on])).toEqual([
      ['Verse 1', '…on the line', 'Telephone', 'the words talk about a phone', true],
      ['Chorus 1', 'believe', 'Hard tune', 'held note, top of the hook', true],
      ['Chorus 1', 'away', 'Delay throw', 'one-beat gap after the line', true],
      ['Bridge 1', 'falling', 'Tape stop', 'the word is "falling"', false],
    ]);
  });

  it('Approve is a plain button without "every <type>"; Re-render shows only when offered (owner 2026-11-29)', () => {
    // (the split menu with "every Chorus" is a Radix dropdown, which this test's server render cannot mount: its
    // label comes from vocalFxPlace.everyLabel, tested in vocal-fx-place.test.ts)
    const row = vocalFxRows(song(), NO_STALE)[1]!;
    const base = { row, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} };
    const plain = renderToStaticMarkup(createElement(VocalFxRow, base));
    expect(plain).toContain('>Approve<');
    expect(plain).not.toContain('▾');
    expect(plain).not.toContain('Re-render');
    const older = renderToStaticMarkup(createElement(VocalFxRow, { ...base, rerender: { note: 'Placed anyway in Chorus 1: a delay throw needs a gap.', onSelect: () => {} } }));
    expect(older).toContain('>Re-render<');
    expect(older).toContain('a delay throw needs a gap');
    const gone = renderToStaticMarkup(createElement(VocalFxRow, { ...base, rerender: { why: '“Me” is no longer sung there' } }));
    expect(gone).not.toContain('>Re-render<');
    expect(gone).toContain('no re-render: “Me” is no longer sung there');
  });

  it('renders a row with its words, effect and reason', () => {
    const row = vocalFxRows(song(), NO_STALE)[1]!;
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain('Chorus 1');
    expect(html).toContain('“believe”');
    expect(html).toContain('Hard tune');
    expect(html).toContain('held note, top of the hook');
    expect(html).toContain('▶ with');
    expect(html).toContain('▶ without');
    expect(html).toContain('▶ in song');
  });

  it('an add effect made before previews ran to the word\'s end parses, and its row shows why in place of the preview buttons', () => {
    const old = fx('fx-old-swell', 'chorus1', sha('b'), { effect: 'reverseSwell', mode: 'add', startSec: -1, words: 'Casper', reason: 'r', old: true });
    expect(AIArtifactSchema.parse(old).vocalFx?.previewEndSec).toBeUndefined();
    const withOld = { ...song(), aiArtifacts: [...song().aiArtifacts, old] } as Song;
    const rows = vocalFxRows(withOld, NO_STALE);
    const row = rows.find((r) => r.id === 'fx-old-swell')!;
    expect([row.state, row.previewNote]).toEqual(['playing', OLD_VOCAL_FX_PREVIEW]);
    // the other rows, a new add effect among them, have their previews
    expect(rows.filter((r) => r.id !== 'fx-old-swell').map((r) => r.previewNote)).toEqual([undefined, undefined, undefined, undefined]);
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain("This effect was made before previews ran to the word&#x27;s end: run Add vocal FX again to hear it here.");
    expect(html).not.toContain('▶ with');
    expect(html).not.toContain('▶ without');
    expect(html).toContain('▶ in song');
  });

  it('names the new effects, and the lead-in stutter apart from the in-word one', () => {
    expect([VOCAL_FX_LABELS.stutter, VOCAL_FX_LABELS.wordStutter, VOCAL_FX_LABELS.echo, VOCAL_FX_LABELS.reverbThrow]).toEqual([
      'Lead-in stutter',
      'Stutter',
      'Echo',
      'Reverb throw',
    ]);
    // band stop was dropped (owner 2026-11-29)
    expect(Object.keys(VOCAL_FX_LABELS)).not.toContain('bandStop');
  });

  it('an old stutter (made when it replaced the take) is out of date, and its row says why', () => {
    const old = fx('fx-old-stutter', 'chorus1', sha('b'), { effect: 'stutter', mode: 'replace', startSec: 3, words: 'go', reason: 'r' });
    expect(AIArtifactSchema.parse(old).vocalFx?.mode).toBe('replace');
    const withOld = { ...song(), aiArtifacts: [...song().aiArtifacts, old] } as Song;
    const row = vocalFxRows(withOld, NO_STALE).find((r) => r.id === 'fx-old-stutter')!;
    expect([row.state, row.outOfDateNote]).toEqual(['outOfDate', OLD_STUTTER_VOCAL_FX]);
    expect(vocalFxRows(song(), NO_STALE).map((r) => r.outOfDateNote)).toEqual([undefined, undefined, undefined, undefined]);
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row, editing: true, ticked: false, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain('This stutter was made before stutters changed: run Add vocal FX again.');
    expect(html).not.toContain('out of date: run Add vocal FX again');
    expect(html).not.toContain('▶');
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*disabled=""/u);
  });

  it('marks a row whose take is gone as out of date, with no play buttons', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    expect(rows.map((r) => r.state)).toEqual(['playing', 'playing', 'playing', 'outOfDate']);
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row: rows[3]!, editing: false, ticked: false, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain('out of date: run Add vocal FX again');
    expect(html).not.toContain('▶');
  });

  it('marks a row whose take is stale (the section changed since it was sung) as out of date', () => {
    const rows = vocalFxRows(song(), new Set([`Vocal\u0000chorus1`]));
    expect(rows.map((r) => r.state)).toEqual(['playing', 'outOfDate', 'outOfDate', 'outOfDate']);
  });

  it('shows a row whose take is muted (under the rap, Mute clip) as silent: its tick, with and without, but not in song', () => {
    const s = song();
    const muted = { ...s, aiArtifacts: s.aiArtifacts.map((a) => (a.id === 'take-chorus1' ? { ...a, muted: true } : a)) } as Song;
    const rows = vocalFxRows(muted, NO_STALE);
    expect(rows.map((r) => r.state)).toEqual(['playing', 'takeMuted', 'takeMuted', 'outOfDate']);
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row: rows[1]!, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain('silent: its take is muted here (for example under the rap)');
    expect(html).not.toContain('out of date');
    expect(html).toContain('✓');
    expect(html).toContain('▶ with');
    expect(html).toContain('▶ without');
    expect(html).not.toContain('▶ in song');
  });

  it('"▶ in song" on an unticked suggestion is disabled, saying how to hear it (the song mutes it; "with" plays it anyway)', () => {
    const s = song();
    const off = { ...s, aiArtifacts: s.aiArtifacts.map((a) => (a.id === 'fx-chorus-tune' ? { ...a, muted: true } : a)) } as Song;
    const rows = vocalFxRows(off, NO_STALE);
    const row = (id: string) => rows.find((r) => r.id === id)!;
    const html = (r: VocalFxRowData) => renderToStaticMarkup(createElement(VocalFxRow, { row: r, editing: false, ticked: r.on, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    const inSong = (h: string) => /<button[^>]*>▶ in song<\/button>/u.exec(h)![0];
    expect(inSong(html(row('fx-chorus-tune')))).toMatch(/disabled=""/u);
    expect(inSong(html(row('fx-chorus-tune')))).toContain(`title="${IN_SONG_OFF_HINT}"`);
    expect(IN_SONG_OFF_HINT).toBe('switched off — tick it or approve it to hear it in the song');
    expect(inSong(html(row('fx-chorus-throw')))).not.toMatch(/disabled=""/u);
  });

  it('a vocal-fx edit saves the song at once, and says so when it saved other edits with it', () => {
    expect(savedNotice({ withOtherEdits: true })).toBe('Saved, including your other changes.');
    expect(savedNotice({ withOtherEdits: false })).toBeUndefined();
  });

  it('in Edit, an out-of-date row has a disabled checkbox', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    const html = (i: number) => renderToStaticMarkup(createElement(VocalFxRow, { row: rows[i]!, editing: true, ticked: false, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html(3)).toMatch(/<input[^>]*type="checkbox"[^>]*disabled=""/u);
    expect(html(0)).not.toMatch(/disabled=""/u);
  });

  it('notices when the rows changed while Edit was open', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    const ids = rows.map((r) => r.id);
    expect(sameRows(ids, rows)).toBe(true);
    expect(sameRows(ids, rows.slice(1))).toBe(false);
    expect(sameRows([...ids.slice(0, 3), 'vocal-fx:new'], rows)).toBe(false);
    // The same rows with other ticks (Save's own result) are still the same rows.
    expect(sameRows(ids, rows.map((r) => ({ ...r, on: !r.on })))).toBe(true);
  });

  it('plays "in song" one bar before the effect, never before the song starts', () => {
    expect(inSongSec(song(), 'chorus1', 2.5)).toBe(16 + 2.5 - 2);
    expect(inSongSec(song(), 'verse1', 0.5)).toBe(0);
  });

  it('Edit, untick one, Save: sends setVocalFxOn with the others', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    const ticks = toggleTick(editTicks(rows), 'fx-chorus-tune');
    expect(saveOp(rows, ticks)).toEqual({ kind: 'setVocalFxOn', onIds: ['fx-verse-phone', 'fx-chorus-throw'] });
  });

  it('Edit can tick one that was off', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    expect(saveOp(rows, toggleTick(editTicks(rows), 'fx-bridge-stop')).onIds).toEqual(['fx-verse-phone', 'fx-chorus-tune', 'fx-chorus-throw', 'fx-bridge-stop']);
  });

  it('Cancel sends nothing: the edit ticks are thrown away and the rows keep their ticks', () => {
    const before: VocalFxRowData[] = vocalFxRows(song(), NO_STALE);
    const ticks = toggleTick(editTicks(before), 'fx-verse-phone');
    expect(ticks.has('fx-verse-phone')).toBe(false);
    // Cancel = drop `ticks`; nothing was sent, and the song's rows are as before.
    expect(vocalFxRows(song(), NO_STALE)).toEqual(before);
    expect(editTicks(before).has('fx-verse-phone')).toBe(true);
  });

  it('each row has a Reject button outside Edit (out-of-date rows too), which sends rejectVocalFx with its id', () => {
    const rows = vocalFxRows(song(), NO_STALE);
    const html = (i: number, editing: boolean) => renderToStaticMarkup(createElement(VocalFxRow, { row: rows[i]!, editing, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html(1, false)).toContain('>Reject<');
    expect(html(1, false)).toContain('aria-label="Reject the hard tune on “believe”"');
    expect(html(3, false)).toContain('>Reject<'); // out of date
    expect(html(1, true)).not.toContain('>Reject<');
    expect(rejectOp(rows[1]!)).toEqual({ kind: 'rejectVocalFx', id: 'fx-chorus-tune' });
  });

  it('serves the previews from the brain', () => {
    expect(vocalFxPreviewUrl('song1', 'vocal-fx:chorus1:hardTune:abcd1234', 'with')).toBe('/api/songs/song1/vocal-fx/vocal-fx%3Achorus1%3AhardTune%3Aabcd1234/with');
    expect(vocalFxPreviewUrl('song1', 'x', 'without')).toBe('/api/songs/song1/vocal-fx/x/without');
  });
});

describe("the Vocal track's menu: Add vocal FX and Vocal FX…", () => {
  it('needs a fresh lead take', () => {
    const m = vocalFxMenu({ genre: 'brightPop', freshLeadTake: false, hasVocalFx: false, task: undefined });
    expect(m.add).toEqual({ disabled: true, hint: 'Sing the lead vocal first' });
    expect(m.list).toEqual({ disabled: true, hint: 'Sing the lead vocal first' });
  });
  it('starts in the background, and shows the list', () => {
    const m = vocalFxMenu({ genre: 'brightPop', freshLeadTake: true, hasVocalFx: false, task: undefined });
    expect(m.add).toEqual({ disabled: false, hint: 'in the background' });
    expect(m.list.disabled).toBe(false);
  });
  it('keeps the list open to see out-of-date effects when no take is fresh', () => {
    expect(vocalFxMenu({ genre: 'brightPop', freshLeadTake: false, hasVocalFx: true, task: undefined }).list.disabled).toBe(false);
  });
  it('is for Dance, Bright Pop and Latin songs (and the styles made from them) only', () => {
    for (const genre of ['edm', 'brightPop', 'latin', 'casperakiPop', 'casperakiTechno']) {
      expect(vocalFxMenu({ genre, freshLeadTake: true, hasVocalFx: false, task: undefined }).add.disabled).toBe(false);
    }
    for (const genre of ['ballad', 'rock', 'organicVibes', 'schlager', 'urban', undefined]) {
      expect(vocalFxMenu({ genre, freshLeadTake: true, hasVocalFx: false, task: undefined }).add).toEqual({ disabled: true, hint: 'Dance, Bright Pop and Latin only' });
    }
  });
  it('runs one at a time', () => {
    const running = { id: 't', kind: 'vocalFx', songId: 's', title: 'x', state: 'running', startedAt: '' } as const;
    expect(vocalFxMenu({ genre: 'brightPop', freshLeadTake: true, hasVocalFx: false, task: running }).add).toEqual({ disabled: true, hint: 'already adding' });
    expect(vocalFxMenu({ genre: 'brightPop', freshLeadTake: true, hasVocalFx: false, task: { ...running, state: 'ready' } }).add).toEqual({ disabled: true, hint: 'ready · goes in when you stop' });
  });
});

describe('Add vocal FX as a background task', () => {
  it('puts its result into unsaved edits with the applyVocalFx edit', async () => {
    const { mergeOp } = await import('../src/state/tasks');
    const result = { patches: [], dropped: [] };
    expect(mergeOp('vocalFx', result, song())).toEqual({ kind: 'applyVocalFx', result });
  });
  it('tells the editor once that it just went into a song', async () => {
    const { announceApplied, takeJustApplied } = await import('../src/state/tasks');
    announceApplied({ taskId: 't1', kind: 'vocalFx', songId: 'new' });
    expect(takeJustApplied('vocalFx', 'other')).toBe(false);
    expect(takeJustApplied('vocalFx', 'new')).toBe(true);
    expect(takeJustApplied('vocalFx', 'new')).toBe(false);
  });
});

describe('a muted take with ticked vocal effects (the timeline clip and its Mute clip menu)', () => {
  it('counts only the takes: the clip shows muted, and Mute clip / Unmute clip sees the take alone', () => {
    const { song } = makeFixtureSong();
    const segment = song.songStructure[0]!.name;
    const muted = { ...take(segment, sha('a')), muted: true } as AIArtifact;
    const ticked = fx('vocal-fx:1', segment, sha('a'), { effect: 'hardTune', mode: 'replace', startSec: 1, words: 'w', reason: 'r' });
    const withFx = { ...song, aiArtifacts: [muted, ticked] } as Song;
    expect(clipTakes(withFx, 'Vocal', segment)).toEqual([muted]);
    const vocal = buildSequencerModel(withFx).tracks.find((t) => t.name === 'Vocal')!;
    expect(vocal.clips.find((c) => c.section === 0)!.muted).toBe(true);
  });
});

describe('a telephone or underwater row says the backing vocals are silent under it', () => {
  it('only those rows carry the note, and it shows on the row', () => {
    const under = fx('fx-chorus-under', 'chorus1', sha('b'), { effect: 'underwater', mode: 'replace', startSec: 10, words: 'deep', reason: 'r' });
    const rows = vocalFxRows({ ...song(), aiArtifacts: [...song().aiArtifacts, under] } as Song, NO_STALE);
    expect(rows.map((r) => [r.effect, r.backingsNote])).toEqual([
      ['Telephone', 'Backing vocals are silent under it'],
      ['Hard tune', undefined],
      ['Delay throw', undefined],
      ['Underwater', 'Backing vocals are silent under it'],
      ['Tape stop', undefined],
    ]);
    const render = (row: VocalFxRowData) => renderToStaticMarkup(createElement(VocalFxRow, { row, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(render(rows[0]!)).toContain('Backing vocals are silent under it');
    expect(render(rows[1]!)).not.toContain('Backing vocals');
  });
});
