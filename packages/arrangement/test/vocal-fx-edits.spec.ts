// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, section 2): patches applied to a song, ticked on
// and off by hand, and left alone when a take is muted.
import { RAP_TRACK, VOCAL_FX_KIND, vocalFxOf, vocalTakeFingerprint, type AIArtifact } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import {
  addedVocalFx,
  applyAceLayer,
  type AceLayerResult,
  applySungVocals,
  applyVocalFx,
  approveVocalFx,
  unapproveVocalFx,
  generatorParams,
  orchestrate,
  rejectVocalFx,
  setTakesMuted,
  setVocalFxOn,
  suggestedVocalFx,
  sungSections,
  type SungTake,
  type VocalFxResult,
  VOCAL_FX_REJECTED_PARAM,
  vocalFxRejectedOf,
} from '../src/index.js';

const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
const [s1, s2] = sungSections(base).map((s) => s.name) as [string, string];
const sha = (c: string) => c.repeat(64);
const take = (segment: string, n: string): SungTake => ({
  segment, track: 'Vocal', kind: 'soulx-vocal', sha256: sha(n), durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1,
});
const sung = applySungVocals(base, { melody: {}, takes: [take(s1, 'a'), take(s2, 'b')] });
const patch = (segment: string, takeN: string, n: string, on: boolean) => ({
  segment, sha256: sha(n), durationSeconds: 1.5, takeSha256: sha(takeN), on,
  fx: { effect: 'hardTune' as const, mode: 'replace' as const, startSec: 1, endSec: 2, words: 'la', reason: 'because' },
});
const result = (...patches: ReturnType<typeof patch>[]): VocalFxResult => ({ patches, dropped: [], kept: [] });

describe('applyVocalFx', () => {
  it('replaces earlier vocal-fx artifacts', () => {
    const once = applyVocalFx(sung, result(patch(s1, 'a', 'c', true)));
    expect(vocalFxOf(once).map((a) => a.id)).toEqual([`vocal-fx:${s1}:hardTune:cccccccc`]);
    const twice = applyVocalFx(once, result(patch(s2, 'b', 'd', true)));
    expect(vocalFxOf(twice).map((a) => a.id)).toEqual([`vocal-fx:${s2}:hardTune:dddddddd`]);
    const a = vocalFxOf(twice)[0]!;
    expect(a).toMatchObject({
      kind: VOCAL_FX_KIND, modelId: 'casperaki-vocal-fx', modelVersion: '1',
      output: { uri: `vocal-take:${sha('d')}.ogg`, sha256: sha('d'), durationSeconds: 1.5 },
      conditioning: { hashes: [sha('b')] },
    });
    expect(a.muted).toBeUndefined();
    expect(twice.aiArtifacts.filter((x) => x.kind !== VOCAL_FX_KIND)).toEqual(sung.aiArtifacts);
  });

  it('keeps the approved artifacts the result names as kept, as they are now, and replaces every other one', () => {
    const made = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const once = approveVocalFx(made, vocalFxOf(made)[0]!.id);
    const [keep, drop] = vocalFxOf(once) as [AIArtifact, AIArtifact];
    const out = applyVocalFx(once, { ...result(patch(s2, 'b', 'e', true)), kept: [keep.id] });
    expect(vocalFxOf(out).map((a) => a.id)).toEqual([keep.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    expect(vocalFxOf(out)[0]).toEqual(keep);
    expect(vocalFxOf(out).some((a) => a.id === drop.id)).toBe(false);
    // a kept effect the person rejected (or a later undo removed) while the task ran is simply not there: their later
    // edit stands
    const gone = applyVocalFx(rejectVocalFx(once, keep.id), { ...result(patch(s2, 'b', 'e', true)), kept: [keep.id] });
    expect(vocalFxOf(gone).map((a) => a.id)).toEqual([`vocal-fx:${s2}:hardTune:eeeeeeee`]);
    // a kept effect the person un-approved while the task ran stays as the person has it: the run left room for it
    const unapproved = applyVocalFx(unapproveVocalFx(once, keep.id), { ...result(patch(s2, 'b', 'e', true)), kept: [keep.id] });
    expect(vocalFxOf(unapproved).map((a) => a.id)).toEqual([keep.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    expect(vocalFxOf(unapproved)[0]!.vocalFx?.approved).toBeUndefined();
    // a result made before approval existed keeps the ticked effects it names (pending): they stay, as they are
    const old = applyVocalFx(made, { ...result(patch(s2, 'b', 'e', true)), kept: [vocalFxOf(made)[0]!.id] });
    expect(vocalFxOf(old).map((a) => a.id)).toEqual([vocalFxOf(made)[0]!.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    expect(vocalFxOf(old)[0]).toEqual(vocalFxOf(made)[0]);
    // a kept id that is not a vocal-fx artifact, or a new patch taking a kept one's id, is an error
    const takeId = sung.aiArtifacts.find((a) => a.kind === 'soulx-vocal')!.id;
    expect(() => applyVocalFx(once, { ...result(patch(s2, 'b', 'e', true)), kept: [takeId] })).toThrow(takeId);
    expect(() => applyVocalFx(once, { ...result(patch(s1, 'a', 'c', true)), kept: [keep.id] })).toThrow(/already/u);
  });

  it('a result that adds (placed moments) keeps every effect as it is and adds its approved patches; replaced ones go', () => {
    const made = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const before = vocalFxOf(made);
    const approved = (p: ReturnType<typeof patch>) => ({ ...p, fx: { ...p.fx, approved: true as const } });
    const added: VocalFxResult = { patches: [approved(patch(s2, 'b', 'e', true))], dropped: [], added: true };
    const out = applyVocalFx(made, added);
    // the pending ones stay, the muted one muted; the new one is approved and plays
    expect(vocalFxOf(out).slice(0, 2)).toEqual(before);
    expect(vocalFxOf(out)[2]).toMatchObject({ id: `vocal-fx:${s2}:hardTune:eeeeeeee`, vocalFx: { approved: true } });
    expect(vocalFxOf(out)[2]!.muted).toBeUndefined();
    // replaces: the older effect rendered again is removed, its new patch in its place
    const newPatch = added.patches[0]!;
    const re = applyVocalFx(made, { ...added, patches: [{ ...newPatch, replaces: before[0]!.id }] });
    expect(vocalFxOf(re).map((a) => a.id)).toEqual([before[1]!.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    // a new patch whose id the song already has is an error, and so are kept with added, and replaces or displaces
    // without it
    expect(() => applyVocalFx(made, { ...added, patches: [approved(patch(s1, 'a', 'c', true))] })).toThrow(/already has/u);
    expect(() => applyVocalFx(made, { ...added, kept: [] })).toThrow(/no kept list/u);
    expect(() => applyVocalFx(made, { ...result({ ...patch(s2, 'b', 'e', true), replaces: before[0]!.id } as ReturnType<typeof patch>) })).toThrow(/only the patches of a result that adds/u);
    // displaces: the unticked suggestion goes, and one the person ticked meanwhile too (the placement wins: two
    // overlapping replace patches could not play), each named
    const off = before[1]!; // made with on:false
    const displacing: VocalFxResult = { ...added, patches: [{ ...newPatch, displaces: [off.id] }] };
    expect(vocalFxOf(applyVocalFx(made, displacing)).map((a) => a.id)).toEqual([before[0]!.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    const ticked = setVocalFxOn(made, [before[0]!.id, off.id]);
    expect(vocalFxOf(applyVocalFx(ticked, displacing)).map((a) => a.id)).toEqual([before[0]!.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    expect(addedVocalFx(ticked, displacing).notes).toEqual([`the hardTune on "la" in ${s2} made way for the new hardTune on "la"`]);
    // approved meanwhile: it stands, and the new patch that would overlap it is left out, said so
    const approvedSince = approveVocalFx(made, off.id);
    const kept = applyVocalFx(approvedSince, displacing);
    expect(vocalFxOf(kept).map((a) => a.id)).toEqual([before[0]!.id, off.id]);
    expect(addedVocalFx(approvedSince, displacing)).toEqual({ removed: [], left: [0], notes: [`the new hardTune on "la" in ${s2} was left out: it overlaps the hardTune on "la" in ${s2}, approved meanwhile`] });
  });

  it('keeps every effect the song has approved (approved while the run went on), and leaves out a new patch on its moment', () => {
    // the run started on a song with two pending suggestions (kept: none); the person approved the first meanwhile
    const made = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const [first, second] = vocalFxOf(made) as [AIArtifact, AIArtifact];
    const approvedSince = approveVocalFx(made, first.id);
    const out = applyVocalFx(approvedSince, result(patch(s2, 'b', 'e', true)));
    expect(vocalFxOf(out).map((a) => a.id)).toEqual([first.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    expect(vocalFxOf(out)[0]).toEqual(vocalFxOf(approvedSince)[0]);
    expect(vocalFxOf(out).some((a) => a.id === second.id)).toBe(false);
    // a new patch on the approved one's moment (same section and take, overlapping time) is left out, said so
    const overlapping = result(patch(s1, 'a', 'f', true), patch(s2, 'b', 'e', true));
    expect(vocalFxOf(applyVocalFx(approvedSince, overlapping)).map((a) => a.id)).toEqual([first.id, `vocal-fx:${s2}:hardTune:eeeeeeee`]);
    expect(suggestedVocalFx(approvedSince, overlapping)).toEqual({
      kept: [first.id],
      left: [0],
      notes: [`the new hardTune on "la" in ${s1} was left out: it overlaps the hardTune on "la" in ${s1}, approved meanwhile`],
    });
    // one made from another take of the section (sung again since) is not in its way: the approved one is silent
    expect(vocalFxOf(applyVocalFx(approvedSince, result(patch(s1, '9', 'f', true)))).map((a) => a.id)).toEqual([first.id, `vocal-fx:${s1}:hardTune:ffffffff`]);
    // nothing approved: a result keeps only what it names, as before
    expect(suggestedVocalFx(made, overlapping)).toEqual({ kept: [], left: [], notes: [] });
  });

  it('mutes patches with on:false', () => {
    const out = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const [x, y] = vocalFxOf(out);
    expect(x!.muted).toBeUndefined();
    expect(y!.muted).toBe(true);
  });
});

describe('setVocalFxOn', () => {
  const fx = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
  const [idA, idB] = vocalFxOf(fx).map((a) => a.id) as [string, string];

  it('ticks exactly the given ids', () => {
    const out = setVocalFxOn(fx, [idB]);
    expect(vocalFxOf(out).map((a) => [a.id, a.muted === true])).toEqual([[idA, true], [idB, false]]);
    expect(vocalFxOf(setVocalFxOn(out, [])).every((a) => a.muted === true)).toBe(true);
  });

  it('throws on an unknown id', () => {
    expect(() => setVocalFxOn(fx, ['vocal-fx:nope'])).toThrow(/vocal-fx:nope/u);
    const takeId = sung.aiArtifacts.find((a) => a.kind === 'soulx-vocal')!.id;
    expect(() => setVocalFxOn(fx, [takeId])).toThrow(takeId);
  });
});

describe('approveVocalFx', () => {
  const fx = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
  const [idA, idB] = vocalFxOf(fx).map((a) => a.id) as [string, string];

  it('marks the effect approved and unmutes it; the others stay as they were', () => {
    const out = approveVocalFx(fx, idB);
    const [a, b] = vocalFxOf(out) as [AIArtifact, AIArtifact];
    expect(b.vocalFx?.approved).toBe(true);
    expect(b.muted).toBeUndefined();
    expect(a).toEqual(vocalFxOf(fx)[0]);
    // approving twice changes nothing
    expect(approveVocalFx(out, idB)).toEqual(out);
  });

  it('un-approving makes it a suggestion again, still playing', () => {
    const out = unapproveVocalFx(approveVocalFx(fx, idB), idB);
    const b = vocalFxOf(out)[1]!;
    expect(b.vocalFx?.approved).toBeUndefined();
    expect(b.muted).toBeUndefined();
    expect(() => unapproveVocalFx(fx, idA)).toThrow(/not approved/u);
  });

  it('throws on an id that is not a vocal-fx artifact of the song', () => {
    expect(() => approveVocalFx(fx, 'vocal-fx:nope')).toThrow(/vocal-fx:nope/u);
    const takeId = sung.aiArtifacts.find((a) => a.kind === 'soulx-vocal')!.id;
    expect(() => approveVocalFx(fx, takeId)).toThrow(takeId);
    expect(() => unapproveVocalFx(fx, takeId)).toThrow(takeId);
  });

  it('setVocalFxOn may not mute an approved effect', () => {
    const out = approveVocalFx(fx, idA);
    expect(() => setVocalFxOn(out, [idB])).toThrow(idA);
    expect(() => setVocalFxOn(out, [idB])).toThrow(/approved/u);
    expect(vocalFxOf(setVocalFxOn(out, [idA])).map((a) => a.muted === true)).toEqual([false, true]);
  });
});

describe('setTakesMuted', () => {
  it('leaves vocal-fx muted flags as they were', () => {
    const fx = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const before = vocalFxOf(fx);
    const muted = setTakesMuted(fx, 'Vocal', s1, true);
    expect(vocalFxOf(muted)).toEqual(before);
    expect(muted.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === s1)!.muted).toBe(true);
    expect(vocalFxOf(setTakesMuted(muted, 'Vocal', s1, false))).toEqual(before);
  });
});

describe('rejectVocalFx', () => {
  const two = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), { ...patch(s2, 'b', 'd', false), fx: { ...patch(s2, 'b', 'd', false).fx, effect: 'telephone', words: 'call me' } }));
  const [idA, idB] = vocalFxOf(two).map((a) => a.id) as [string, string];

  it('removes the artifact and records its section, effect and words in the generator params', () => {
    const out = rejectVocalFx(two, idB);
    expect(vocalFxOf(out).map((a) => a.id)).toEqual([idA]);
    expect(vocalFxRejectedOf(generatorParams(out).params)).toEqual([{ segment: s2, effect: 'telephone', words: 'call me' }]);
    expect((generatorParams(out).params as Record<string, unknown>)[VOCAL_FX_REJECTED_PARAM]).toEqual([{ segment: s2, effect: 'telephone', words: 'call me' }]);
    // everything else of the song stays
    expect(out.aiArtifacts.filter((x) => x.kind !== VOCAL_FX_KIND)).toEqual(two.aiArtifacts.filter((x) => x.kind !== VOCAL_FX_KIND));
    const twice = rejectVocalFx(out, idA);
    expect(vocalFxOf(twice)).toEqual([]);
    expect(vocalFxRejectedOf(generatorParams(twice).params)).toEqual([
      { segment: s2, effect: 'telephone', words: 'call me' },
      { segment: s1, effect: 'hardTune', words: 'la' },
    ]);
  });

  it('records a rejection once, however often the same effect on the same words is rejected', () => {
    const out = rejectVocalFx(two, idB);
    const again = applyVocalFx(out, result({ ...patch(s2, 'b', 'e', true), fx: { ...patch(s2, 'b', 'e', true).fx, effect: 'telephone', words: 'call me' } }));
    const id = vocalFxOf(again).find((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === s2)!.id;
    expect(vocalFxRejectedOf(generatorParams(rejectVocalFx(again, id)).params)).toEqual([{ segment: s2, effect: 'telephone', words: 'call me' }]);
  });

  it('throws on an id that is not a vocal-fx artifact of the song', () => {
    expect(() => rejectVocalFx(two, 'vocal-fx:nope')).toThrow(/vocal-fx:nope/u);
    const takeId = sung.aiArtifacts.find((a) => a.kind === 'soulx-vocal')!.id;
    expect(() => rejectVocalFx(two, takeId)).toThrow(takeId);
  });

  it('on a song with no generator block, says there is nowhere to remember the rejection', () => {
    const { generator: _g, ...rest } = two;
    expect(() => rejectVocalFx(rest as typeof two, idA)).toThrow('rejectVocalFx: this song has no generated parts to remember a rejection in');
  });

  it('a song without rejections has none, and malformed ones are an error naming the param', () => {
    expect(vocalFxRejectedOf(generatorParams(sung).params)).toEqual([]);
    expect(() => vocalFxRejectedOf({ [VOCAL_FX_REJECTED_PARAM]: [{ segment: s1, effect: 'flanger', words: 'x' }] })).toThrow(/vocalFxRejected/u);
  });
});

describe('alternatives groups (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md)', () => {
  // three alternatives at one position of section 1 (group g1), the first on; an effect of section 2 with the same
  // group id (another section: another group); an effect of section 1 without a group (a group of one)
  const alt = (effect: 'delayThrow' | 'reverbThrow' | 'syllableDelay', n: string, on: boolean, segment = s1, takeN = 'a', group: string | undefined = 'g1') => ({
    segment, sha256: sha(n), durationSeconds: 1.5, takeSha256: sha(takeN), on,
    fx: { effect, mode: 'add' as const, startSec: 3, endSec: 4, words: 'away', reason: 'line end', ...(group !== undefined ? { group } : {}) },
  });
  const loose = { ...patch(s1, 'a', 'f', true), fx: { ...patch(s1, 'a', 'f', true).fx, startSec: 0.5, endSec: 0.9 } };
  const made = applyVocalFx(sung, {
    patches: [alt('delayThrow', 'c', true), alt('reverbThrow', 'd', false), alt('syllableDelay', 'e', false), alt('delayThrow', '1', true, s2, 'b'), loose],
    dropped: [],
    kept: [],
  });
  const [dt, rt, sd, other, single] = vocalFxOf(made).map((a) => a.id) as [string, string, string, string, string];
  const onOf = (song: typeof made) => vocalFxOf(song).map((a) => a.muted !== true);

  it('the artifacts carry their group', () => {
    expect(vocalFxOf(made).map((a) => a.vocalFx?.group)).toEqual(['g1', 'g1', 'g1', 'g1', undefined]);
  });

  it('setVocalFxOn switches which alternative plays', () => {
    expect(onOf(setVocalFxOn(made, [rt, other, single]))).toEqual([false, true, false, true, true]);
  });

  it('setVocalFxOn with two of one group (a stale editor tab) throws naming both, and the song is unchanged (Review Focus 2)', () => {
    const before = JSON.stringify(made);
    expect(() => setVocalFxOn(made, [dt, rt])).toThrow(new RegExp(`setVocalFxOn: .*"${dt}".*"${rt}".*one of them`, 'u'));
    expect(JSON.stringify(made)).toBe(before);
    // the same group id in another section is another group; effects without a group never clash
    expect(onOf(setVocalFxOn(made, [dt, other, single]))).toEqual([true, false, false, true, true]);
  });

  it('approving an alternative mutes the others of its group, an approved one among them un-approved (it is no longer the choice)', () => {
    const a = approveVocalFx(made, rt);
    expect(onOf(a)).toEqual([false, true, false, true, true]);
    expect(vocalFxOf(a).map((x) => x.vocalFx?.approved)).toEqual([undefined, true, undefined, undefined, undefined]);
    const b = approveVocalFx(a, sd);
    expect(onOf(b)).toEqual([false, false, true, true, true]);
    expect(vocalFxOf(b).map((x) => x.vocalFx?.approved)).toEqual([undefined, undefined, true, undefined, undefined]);
    // the other section's group and the effect without a group are left alone
    expect(vocalFxOf(b)[3]).toEqual(vocalFxOf(made)[3]);
    expect(vocalFxOf(b)[4]).toEqual(vocalFxOf(made)[4]);
  });

  it('rejecting an alternative removes only it; the rest of its group stays as it was', () => {
    const out = rejectVocalFx(made, dt);
    expect(vocalFxOf(out).map((a) => a.id)).toEqual([rt, sd, other, single]);
    expect(vocalFxOf(out).slice(0, 2)).toEqual(vocalFxOf(made).slice(1, 3));
  });

  it('a new run keeps an approved alternative and drops the unapproved others of its group, even ones it names as kept', () => {
    const approved = approveVocalFx(made, rt);
    const run: VocalFxResult = { patches: [patch(s2, 'b', '2', true)], dropped: [], kept: [rt, dt, sd] };
    expect(vocalFxOf(applyVocalFx(approved, run)).map((a) => a.id)).toEqual([rt, `vocal-fx:${s2}:hardTune:22222222`]);
    expect(suggestedVocalFx(approved, run).kept).toEqual([rt]);
  });

  it('a song saved before groups (no group anywhere) ticks, approves and keeps as before (Review Focus 1)', () => {
    const old = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), { ...patch(s1, 'a', 'd', false), fx: { ...patch(s1, 'a', 'd', false).fx, startSec: 3, endSec: 4 } }));
    const [x, y] = vocalFxOf(old).map((a) => a.id) as [string, string];
    expect(onOf(setVocalFxOn(old, [x, y]))).toEqual([true, true]);
    expect(onOf(approveVocalFx(old, y))).toEqual([true, true]);
    const kept = applyVocalFx(approveVocalFx(old, y), { ...result(), kept: [x, y] });
    expect(vocalFxOf(kept).map((a) => a.id)).toEqual([x, y]);
  });
});

describe("a result's rap words (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1)", () => {
  const rapResult = (n: string): AceLayerResult => ({
    track: RAP_TRACK,
    instrument: 'rap',
    caption: 'rap',
    seed: 3,
    takes: [{ segment: s1, sha256: sha(n), durationSeconds: 8, fingerprint: vocalTakeFingerprint(base, s1, RAP_TRACK) as never }],
    rapLyrics: { [s1]: ['saw you first', 'got weak'] },
  });
  const rapped = applyAceLayer(sung, rapResult('e'));
  const words = [
    { text: 'saw', startSec: 0.2, endSec: 0.3, line: 0 },
    { text: 'weak', startSec: 2.1, endSec: 2.4, line: 1 },
  ];
  const rapTake = (song: typeof sung) => song.aiArtifacts.find((a) => a.kind === 'ace-step-conditioned' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === s1)!;

  it('stores them on the rap take they were aligned to (its audio hash), beside the patches', () => {
    const out = applyVocalFx(rapped, { ...result(patch(s2, 'b', 'd', true)), rapWords: [{ segment: s1, takeSha256: sha('e'), words }] });
    expect(rapTake(out).rapWords).toEqual(words);
    expect(vocalFxOf(out)).toHaveLength(1);
    // a result that adds stores them too
    const added = applyVocalFx(rapped, { patches: [], dropped: [], added: true, rapWords: [{ segment: s1, takeSha256: sha('e'), words }] });
    expect(rapTake(added).rapWords).toEqual(words);
  });

  it('refuses words for a rap take the song no longer has (the rap was made again)', () => {
    const remade = applyAceLayer(rapped, rapResult('f'));
    expect(() => applyVocalFx(remade, { ...result(), rapWords: [{ segment: s1, takeSha256: sha('e'), words }] })).toThrow(new RegExp(`no rap take of ${s1} with the audio ${sha('e')}`, 'u'));
  });

  it('a rap made again is a new artifact, without the old words', () => {
    const aligned = applyVocalFx(rapped, { ...result(), rapWords: [{ segment: s1, takeSha256: sha('e'), words }] });
    expect(rapTake(applyAceLayer(aligned, rapResult('f'))).rapWords).toBeUndefined();
  });
});

describe('rap patches (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2)', () => {
  const rapResult = (n: string): AceLayerResult => ({
    track: RAP_TRACK,
    instrument: 'rap',
    caption: 'rap',
    seed: 3,
    takes: [{ segment: s1, sha256: sha(n), durationSeconds: 8, fingerprint: vocalTakeFingerprint(base, s1, RAP_TRACK) as never }],
    rapLyrics: { [s1]: ['saw you first', 'got weak'] },
  });
  const rapped = applyAceLayer(sung, rapResult('e'));
  const rapPatch = (on: boolean) => ({ ...patch(s1, 'e', 'd', on), instrument: RAP_TRACK, fx: { effect: 'telephone' as const, mode: 'replace' as const, startSec: 1, endSec: 2, words: 'saw you first', reason: 'r' } });

  it('a patch made on the rap take is attached to its section and the Rap track, its take hash the rap take\'s', () => {
    const out = applyVocalFx(rapped, result(rapPatch(true), patch(s2, 'b', 'c', true)));
    const fx = vocalFxOf(out);
    expect(fx.map((a) => [a.attachedTo, a.conditioning?.hashes?.[0]])).toEqual([
      [{ scope: 'segment', segment: s1, instrument: RAP_TRACK }, sha('e')],
      [{ scope: 'segment', segment: s2, instrument: 'Vocal' }, sha('b')],
    ]);
  });

  it('refuses a patch on a track that is neither the lead nor a rap track', () => {
    expect(() => applyVocalFx(rapped, result({ ...rapPatch(true), instrument: 'AI Guitar' }))).toThrow(/Vocal track or a rap track/u);
  });

  it('rejecting a rap effect records its track; rejecting the same effect on the same words of the lead is a record of its own', () => {
    const lead = { ...patch(s1, 'a', 'c', true), fx: { ...rapPatch(true).fx } };
    const both = applyVocalFx(rapped, result(rapPatch(true), lead));
    const [rapId, leadId] = vocalFxOf(both).map((a) => a.id) as [string, string];
    const out = rejectVocalFx(both, rapId);
    expect(vocalFxRejectedOf(generatorParams(out).params)).toEqual([{ segment: s1, effect: 'telephone', words: 'saw you first', track: RAP_TRACK }]);
    expect(vocalFxRejectedOf(generatorParams(rejectVocalFx(out, leadId)).params)).toEqual([
      { segment: s1, effect: 'telephone', words: 'saw you first', track: RAP_TRACK },
      { segment: s1, effect: 'telephone', words: 'saw you first' },
    ]);
  });

  it('the rap made again leaves the old rap patch in the song (its take hash no longer found: out of date)', () => {
    const out = applyVocalFx(rapped, result(rapPatch(true)));
    const remade = applyAceLayer(out, rapResult('f'));
    expect(vocalFxOf(remade)).toHaveLength(1);
  });
});

describe('a dropout (rap FX plan, Task R4): a band patch, no audio of its own', () => {
  const dropout = (segment: string, takeN: string, on: boolean, startSec = 2.506) => ({
    segment, takeSha256: sha(takeN), on,
    fx: { effect: 'dropout' as const, mode: 'band' as const, startSec, endSec: 4, words: 'home', reason: 'the last word before the chorus' },
  });

  it('becomes a vocal-fx artifact with no output, named by its take and start, conditioned on its take', () => {
    const out = applyVocalFx(sung, { patches: [dropout(s1, 'a', true)], dropped: [], kept: [] });
    const [a] = vocalFxOf(out);
    expect(a).toMatchObject({ id: `vocal-fx:${s1}:dropout:aaaaaaaa-2506`, conditioning: { hashes: [sha('a')] }, vocalFx: { effect: 'dropout', mode: 'band' } });
    expect(a!.output).toBeUndefined();
  });

  it('a band patch carries no audio, and every other patch does', () => {
    expect(() => applyVocalFx(sung, { patches: [{ ...dropout(s1, 'a', true), sha256: sha('c'), durationSeconds: 1 }], dropped: [], kept: [] })).toThrow(/band/u);
    const { sha256: _s, durationSeconds: _d, ...silent } = patch(s1, 'a', 'c', true);
    expect(() => applyVocalFx(sung, { patches: [silent as never], dropped: [], kept: [] })).toThrow(/audio/u);
  });

  it('a dropout approved meanwhile leaves out no new vocal patch it overlaps in time (it is on the band), only another dropout on its words', () => {
    const once = applyVocalFx(sung, { patches: [dropout(s1, 'a', true, 1.0)], dropped: [], kept: [] });
    const approved = approveVocalFx(once, vocalFxOf(once)[0]!.id);
    const plan = suggestedVocalFx(approved, { patches: [patch(s1, 'a', 'c', true), dropout(s1, 'a', true, 1.0)], dropped: [], kept: [] });
    expect(plan.left).toEqual([1]);
  });

  it('ticks, approves and rejects as any effect', () => {
    const once = applyVocalFx(sung, { patches: [{ ...dropout(s1, 'a', true), fx: { ...dropout(s1, 'a', true).fx, group: 'g:1' } }, { ...patch(s1, 'a', 'c', false), fx: { ...patch(s1, 'a', 'c', false).fx, group: 'g:1' } }], dropped: [], kept: [] });
    const [d, h] = vocalFxOf(once) as [AIArtifact, AIArtifact];
    const switched = setVocalFxOn(once, [h.id]);
    expect(vocalFxOf(switched).map((a) => a.muted === true)).toEqual([true, false]);
    const approved = approveVocalFx(once, d.id);
    expect(vocalFxOf(approved)[0]!.vocalFx?.approved).toBe(true);
    expect(vocalFxOf(rejectVocalFx(approved, d.id)).map((a) => a.id)).toEqual([h.id]);
  });
});
