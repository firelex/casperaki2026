// The assistant tools for Studio controls the producer clicks (Write melody, Change melody, Tight/Loose, the Vocal FX
// window): each dry run gives exactly the song the Studio control's own edit gives.
import { describe, expect, it } from 'vitest';

import { isSwappableTransition, addPartNote, movePartNote, copyPart, copyPartSummary, freshGenerateParams, setRoll, deletePartNotes, partNotesOf, applySungVocals, applyVocalFx, approveVocalFx, newMelody, orchestrate, rejectVocalFx, segmentType, setVocalFxOn, sungSections, unapproveVocalFx, VOCAL_MELODY_PARAM, writeMelody, type SungTake, type VocalFxResult } from '@casperaki/arrangement';
import { applyCommand, initEditState } from '@casperaki/song-edit';
import { vocalFxOf, withLineParts, type Song } from '@casperaki/song-schema';

import { runTool, ToolError } from '../src/assistant/tools.js';
import { searchSounds } from '../src/sounds/soundCatalog.js';

const ctxOf = (song: Song) => ({ song, title: 't', pro: false });
const sha = (c: string) => c.repeat(64);

/** A Dance song with no melody yet (new songs start with an empty Vocal track). */
const fresh = orchestrate({ genre: 'edm', key: 'Eb', bpm: 128, seed: 'producer-tools', params: { [VOCAL_MELODY_PARAM]: false } });
const hasVocalNotes = (s: Song) =>
  Object.values(s.arrangement).some((p) => (p.overrides?.Vocal?.bars ?? []).some((b) => Object.values(b.notes ?? {}).some((e) => (e ?? []).length > 0)));

/** A sung Bright pop song with two vocal effects: one playing, one switched off. */
function withEffects(): { song: Song; playing: string; off: string } {
  const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
  const [s1, s2] = sungSections(base).map((s) => s.name) as [string, string];
  const take = (segment: string, n: string): SungTake => ({ segment, track: 'Vocal', kind: 'soulx-vocal', sha256: sha(n), durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1 });
  const sung = applySungVocals(base, { melody: {}, takes: [take(s1, 'a'), take(s2, 'b')] });
  const patch = (segment: string, takeN: string, n: string, on: boolean) => ({
    segment, sha256: sha(n), durationSeconds: 1.5, takeSha256: sha(takeN), on,
    fx: { effect: 'hardTune' as const, mode: 'replace' as const, startSec: 1, endSec: 2, words: 'la', reason: 'because' },
  });
  const result: VocalFxResult = { patches: [patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)], dropped: [], kept: [] };
  const song = applyVocalFx(sung, result);
  const [playing, off] = vocalFxOf(song).map((a) => a.id) as [string, string];
  return { song, playing, off };
}

describe('Studio control tools', () => {
  it('write_melody on a song with an empty Vocal track gives what Write melody gives', () => {
    expect(hasVocalNotes(fresh)).toBe(false);
    const r = runTool('write_melody', {}, ctxOf(fresh));
    expect(r).not.toBeInstanceOf(Promise);
    expect((r as { song: Song }).song).toEqual(writeMelody(withLineParts(fresh)));
  });

  it('write_melody refuses a song that shows a melody (the Studio asks which kinds of section first)', () => {
    const melody = writeMelody(fresh);
    expect(() => runTool('write_melody', {}, ctxOf(melody))).toThrow(ToolError);
  });

  it('new_melody on a verse gives what Change melody gives', () => {
    const melody = writeMelody(fresh);
    const verse = melody.songStructure.map((s) => s.name).find((n) => segmentType(n) === 'verse')!;
    const r = runTool('new_melody', { section: verse }, ctxOf(melody)) as { song: Song };
    expect(r.song).toEqual(newMelody(withLineParts(melody), 'verse').song);
    expect(() => runTool('new_melody', { section: 'nowhere' }, ctxOf(melody))).toThrow(/nowhere/u);
  });

  it('set_tightening false gives what the Tight button gives, and refuses where the switch cannot change anything', () => {
    const { song } = withEffects();
    const loose = { ...song, aiArtifacts: song.aiArtifacts.map((a) => (a.kind === 'soulx-vocal' ? { ...a, variants: { dry: a.output, loose: a.output, looseDry: a.output } } : a)) } as Song;
    const r = runTool('set_tightening', { on: false }, ctxOf(loose)) as { song: Song };
    const want = applyCommand(initEditState(loose), { kind: 'replaceSong', song: { ...loose, vocals: { tightening: false } } }).working;
    expect(r.song).toEqual(want);
    // Already tight; takes with no as-sung version; a style whose vocals are not put on the beat.
    expect(() => runTool('set_tightening', { on: true }, ctxOf(loose))).toThrow(/already/u);
    expect(() => runTool('set_tightening', { on: false }, ctxOf(song))).toThrow(/Sing again/u);
    expect(() => runTool('set_tightening', { on: false }, ctxOf({ ...loose, genre: 'ballad' } as Song))).toThrow(ToolError);
  });

  it('set_vocal_fx approve on a switched-off effect gives what Make active gives', () => {
    const { song, off } = withEffects();
    const r = runTool('set_vocal_fx', { id: off, decision: 'approve' }, ctxOf(song)) as { song: Song };
    expect(r.song).toEqual(approveVocalFx(withLineParts(song), off));
  });

  it('set_vocal_fx mute, reject and the decisions the window cannot make alone', () => {
    const { song, playing, off } = withEffects();
    expect((runTool('set_vocal_fx', { id: playing, decision: 'mute' }, ctxOf(song)) as { song: Song }).song).toEqual(setVocalFxOn(withLineParts(song), []));
    expect((runTool('set_vocal_fx', { id: playing, decision: 'reject' }, ctxOf(song)) as { song: Song }).song).toEqual(rejectVocalFx(withLineParts(song), playing));
    // An approved effect made inactive is un-approved first, as Inactive does.
    const approved = approveVocalFx(song, playing);
    expect((runTool('set_vocal_fx', { id: playing, decision: 'mute' }, ctxOf(approved)) as { song: Song }).song).toEqual(
      setVocalFxOn(unapproveVocalFx(withLineParts(approved), playing), []),
    );
    expect(() => runTool('set_vocal_fx', { id: playing, decision: 'approve' }, ctxOf(song))).toThrow(/mute it first/u);
    expect(() => runTool('set_vocal_fx', { id: off, decision: 'mute' }, ctxOf(song))).toThrow(/already/u);
    expect(() => runTool('set_vocal_fx', { id: off, decision: 'unmute' }, ctxOf(song))).toThrow(/approve/u);
    expect(() => runTool('set_vocal_fx', { id: playing, decision: 'unapprove' }, ctxOf(approved))).toThrow(/mute/u);
  });

  it('set_vocal_fx names an effect the song does not have', () => {
    const { song } = withEffects();
    expect(() => runTool('set_vocal_fx', { id: 'vocal-fx:nowhere', decision: 'approve' }, ctxOf(song))).toThrow(/vocal-fx:nowhere/u);
    expect(() => runTool('set_vocal_fx', { id: 'vocal-fx:nowhere', decision: 'approve' }, ctxOf(song))).toThrow(ToolError);
  });

  it('new_song sends an all-digit seed as a number, as the New song dialog does', () => {
    expect(runTool('new_song', { genre: 'edm', key: 'Eb', bpm: 128, seed: '12345' }, ctxOf(fresh)).action).toEqual({ kind: 'newSong', genre: 'edm', key: 'Eb', bpm: 128, seed: 12345 });
  });

  it('new_song passes the seed on to the page', () => {
    expect(runTool('new_song', { genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' }, ctxOf(fresh)).action).toEqual({ kind: 'newSong', genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' });
  });
  it('draw_notes gives what addPartNote gives, note by note in order; delete_notes what deletePartNotes gives (Plan 2 Task 2)', () => {
    const notes = [{ start: 0, duration: 0.5, midi: 74 }, { start: 0.5, duration: 1, midi: 77 }];
    const r = runTool('draw_notes', { track: 'Synths', section: 'verse1', notes }, ctxOf(fresh)) as { song: Song };
    const want = notes.reduce((s, n) => addPartNote(s, { track: 'Synths', section: 'verse1', ...n }), withLineParts(fresh));
    expect(r.song).toEqual(want);
    const d = runTool('delete_notes', { track: 'Synths', section: 'verse1', notes: [{ start: 0.5, midi: 77 }] }, ctxOf(r.song)) as { song: Song };
    expect(d.song).toEqual(deletePartNotes(withLineParts(r.song), { track: 'Synths', section: 'verse1', starts: [0.5], midis: [77] }));
    expect(partNotesOf(d.song, 'Synths', 'verse1')).toContainEqual(notes[0]);
    expect(() => runTool('draw_notes', { track: 'Drums', section: 'verse1', notes }, ctxOf(fresh))).toThrow('Drums take drum hits, not notes');
    expect(() => runTool('draw_notes', { track: 'Drums', section: 'verse1', notes }, ctxOf(fresh))).toThrow(ToolError);
  });
  it('move_note gives what movePartNote gives (pitch and time), and refuses a missing note and a covered target (Plan 2b Task 2)', () => {
    const notes = [{ start: 0, duration: 0.5, midi: 74 }, { start: 2, duration: 1, midi: 77 }];
    const drawn = (runTool('draw_notes', { track: 'Synths', section: 'verse1', notes }, ctxOf(fresh)) as { song: Song }).song;
    const to = { start: 1, duration: 0.75, midi: 76 };
    const r = runTool('move_note', { track: 'Synths', section: 'verse1', from: { start: 0, midi: 74 }, to }, ctxOf(drawn)) as { song: Song; summary: string };
    expect(r.song).toEqual(movePartNote(withLineParts(drawn), { track: 'Synths', section: 'verse1', start: 0, midi: 74, to }));
    const part = partNotesOf(r.song, 'Synths', 'verse1');
    expect(part).toContainEqual(to);
    expect(part).not.toContainEqual(notes[0]);
    expect(r.summary).toContain('verse1');
    // no such note: the refusal names the track, the section, the beat and the pitch
    const missing = () => runTool('move_note', { track: 'Synths', section: 'verse1', from: { start: 3.5, midi: 61 }, to }, ctxOf(drawn));
    expect(missing).toThrow(ToolError);
    expect(missing).toThrow('verse1 has no Synths note at 61 starting at beat 3.5');
    // a target where another note at that pitch lies (from beat 2 to 3), at its start or over it
    const onto = (start: number) => () => runTool('move_note', { track: 'Synths', section: 'verse1', from: { start: 0, midi: 74 }, to: { start, duration: 1, midi: 77 } }, ctxOf(drawn));
    expect(onto(2)).toThrow(ToolError);
    expect(onto(2.5)).toThrow(/note at 77 from beat 2 \(1 beats\) lies where the note would go/u);
    expect(onto(1.5)).toThrow(/lies where the note would go/u);
    expect(() => onto(3)()).not.toThrow();
    expect(() => runTool('move_note', { track: 'Drums', section: 'verse1', from: { start: 0, midi: 36 }, to }, ctxOf(fresh))).toThrow('Drums take drum hits, not notes');
  });
  it('set_roll gives what setRoll gives, and refuses a section without a roll (Plan 2 Task 4)', () => {
    const song = orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'roll-state' }));
    const rolled = song.songStructure.map((s) => s.name).filter((n) => 'edmSnareDrumRoll' in (song.arrangement[n]!.transitions ?? {}));
    const section = rolled[0]!;
    const roll = (song.arrangement[section]!.transitions as Record<string, { lengthInBars: number; stepsPerBar?: number }>)['edmSnareDrumRoll']!;
    const a = { section, lengthInBars: 1, stepsPerBar: 32 as const, pattern: { snareDrum1: 'x0'.repeat(16), snareDrum2: '0x'.repeat(16) }, rise: { fromVelocity: 0.4, semitones: 7, toVelocity: 1 } };
    expect(roll.lengthInBars).toBeGreaterThanOrEqual(1);
    const r = runTool('set_roll', a, ctxOf(song)) as { song: Song; summary: string };
    expect(r.song).toEqual(setRoll(song, a));
    expect(r.summary).toContain(section);
    const plain = song.songStructure.map((s) => s.name).find((n) => !rolled.includes(n))!;
    expect(() => runTool('set_roll', { section: plain, rise: a.rise }, ctxOf(song))).toThrow(ToolError);
    expect(() => runTool('set_roll', { section: plain, rise: a.rise }, ctxOf(song))).toThrow(new RegExp(plain, 'u'));
  });

  it('set_drum_hits with bars changes only those bars, as the drum grid\'s bar choice does (Plan 2 Task 5)', () => {
    const verses = fresh.songStructure.map((s) => s.name).filter((n) => segmentType(n) === 'verse');
    const r = runTool('set_drum_hits', { sections: verses, drum: 'bassDrum1', steps: [24], on: true, bars: [2, 4, 6] }, ctxOf(fresh)) as { song: Song; summary: string };
    expect(r.song).toEqual(applyCommand(initEditState(fresh), { kind: 'setDrumHit', segments: verses, pitch: 36, step: 24, on: true, bars: [2, 4, 6] }).working);
    for (const v of verses) expect(r.song.arrangement[v]!.overrides.Drums!.bars![7]).toEqual(fresh.arrangement[v]!.overrides.Drums!.bars![7]);
    expect(r.summary).toMatch(/bars 2, 4, 6/u);
  });

  it('set_fill_hits sets cells of a section\'s end fill, as the drum window\'s Fill view does (Plan 2 Task 6b)', () => {
    const drop = fresh.songStructure.map((s) => s.name).filter((n) => segmentType(n) === 'bridge' && fresh.arrangement[n]!.instruments.Drums === true).pop()!;
    const hits = [
      { drum: 'clap', step: 30, cell: 'accent' as const },
      { drum: 'bassDrum1', step: 24, cell: 'silent' as const },
    ];
    const r = runTool('set_fill_hits', { section: drop, hits }, ctxOf(fresh)) as { song: Song; summary: string };
    const want = applyCommand(applyCommand(initEditState(fresh), { kind: 'setFillCell', segment: drop, pitch: 39, step: 30, cell: 'accent' }), { kind: 'setFillCell', segment: drop, pitch: 36, step: 24, cell: 'silent' }).working;
    expect(r.song).toEqual(want);
    expect(r.summary).toContain(drop);
    expect(() => runTool('set_fill_hits', { section: drop, hits: [{ drum: 'cowbell', step: 3, cell: 'hit' }] }, ctxOf(fresh))).toThrow(/cowbell/u);
    expect(() => runTool('set_fill_hits', { section: 'nowhere', hits }, ctxOf(fresh))).toThrow(/nowhere/u);
    expect(() => runTool('set_fill_hits', { section: drop, hits: [hits[0], hits[0]] }, ctxOf(fresh))).toThrow(ToolError);
  });

  it('change_sound takes the sound\'s name for the on-screen search, and refuses a name that is not that sound\'s (review of Task 6)', () => {
    const def = fresh.instrumentDefinitions.find((d) => d.name === 'Bass')!;
    const other = searchSounds({ useAs: 'bass', cursor: 0, limit: 50 }).items.find((i) => i.id !== String(def.id))!;
    const plain = runTool('change_sound', { track: 'Bass', soundId: other.id }, ctxOf(fresh)) as { song: Song };
    const named = runTool('change_sound', { track: 'Bass', soundId: other.id, soundName: other.name }, ctxOf(fresh)) as { song: Song };
    expect(named.song).toEqual(plain.song);
    expect(() => runTool('change_sound', { track: 'Bass', soundId: other.id, soundName: 'Not its name' }, ctxOf(fresh))).toThrow(new RegExp(other.name, 'u'));
  });

  it('set_transition with a sound takes the sound\'s name for the on-screen search, and refuses a name that is not that sound\'s (Plan 2 Task 6b)', () => {
    const found = fresh.songStructure
      .flatMap((s) => Object.entries((fresh.arrangement[s.name]!.transitions ?? {}) as Record<string, { type: string; placement: string; soundId?: string }>).map(([key, t]) => ({ section: s.name, key, t })))
      .find((x) => x.key === x.t.type && typeof x.t.soundId === 'string' && isSwappableTransition(x.t.type) && x.t.type === 'fxHighImpact')!;
    const other = searchSounds({ transition: found.t.type, cursor: 0, limit: 50 }).items.find((i) => i.id !== found.t.soundId)!;
    const a = { sections: [found.section], type: found.t.type, placement: found.t.placement, on: true, soundId: other.id };
    const plain = runTool('set_transition', a, ctxOf(fresh)) as { song: Song };
    const named = runTool('set_transition', { ...a, soundName: other.name }, ctxOf(fresh)) as { song: Song };
    expect(named.song).toEqual(plain.song);
    expect(() => runTool('set_transition', { ...a, soundName: 'Not its name' }, ctxOf(fresh))).toThrow(new RegExp(other.name, 'u'));
    const { soundId: _id, ...noSound } = a;
    expect(() => runTool('set_transition', { ...noSound, soundName: other.name }, ctxOf(fresh))).toThrow(ToolError);
  });

  it('copy_part gives what copyPart gives, and says how many bars it copied (Plan 2 Task 3)', () => {
    const [from, to] = fresh.songStructure.filter((x) => fresh.arrangement[x.name]!.instruments.Bass === true).map((x) => x.name) as [string, string];
    const r = runTool('copy_part', { track: 'Bass', from, to: [to], bars: 2 }, ctxOf(fresh)) as { song: Song; summary: string };
    expect(r.song).toEqual(copyPart(withLineParts(fresh), { track: 'Bass', from, to: [to], bars: 2 }));
    expect(r.summary).toBe(copyPartSummary(withLineParts(fresh), { track: 'Bass', from, to: [to], bars: 2 }));
    expect(() => runTool('copy_part', { track: 'Bass', from, to: [from] }, ctxOf(fresh))).toThrow(ToolError);
    expect(() => runTool('copy_part', { track: 'Bass', from: 'nowhere', to: [to] }, ctxOf(fresh))).toThrow(/nowhere/u);
  });
});
