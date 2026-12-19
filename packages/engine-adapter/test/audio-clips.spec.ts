import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ADLIBS_TRACK, dryVocals, lyricSlots, SONG_SECTION_TYPES, SongSchema, sectionStartSec, vocalTakeFingerprint, type Sha256, type Song, type VocalBarsLike } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyVocalFx, SECTION_TYPES } from '@casperaki/arrangement';
import { DRY_SENDS, WET_SENDS } from '../src/audio-clips.js';
import { toEngineFixture } from '../src/index.js';

const GOLDEN = resolve(dirname(fileURLToPath(import.meta.url)), '../../arrangement/test/fixtures/golden/orchestrate/brightPop/brightPop-vertical-slice.song.json');
const base = (): Song => SongSchema.parse(JSON.parse(readFileSync(GOLDEN, 'utf8')));
const SONG = base();
type Kind = 'yue2-vocal' | 'soulx-vocal' | 'ace-step-conditioned';
const fpOf = (segment: string, track = 'Vocal') => vocalTakeFingerprint(SONG, segment, track);
const take = (segment: string, instrument = 'Vocal', kind: Kind = 'yue2-vocal', fp = fpOf(segment, instrument)) => ({
  id: `vocal-${segment}-${instrument}-${kind}`, kind, modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
  conditioning: { hashes: [fp as Sha256] }, output: { uri: `vocal-take:${fp}.ogg`, sha256: fp, lufs: -24, durationSeconds: 9.6 },
  attachedTo: { scope: 'segment' as const, segment, instrument },
});
const clip = (segment: string, track = 'Vocal', dir = '/t') => ({ segment, key: `take-${fpOf(segment, track)}.ogg`, sourcePath: `${dir}/${fpOf(segment, track)}.ogg`, durationSec: 9.6 });
const lower = (song: Song, vocalTakesDir?: string) =>
  toEngineFixture(song, { brainHash: 'x', generatorParams: {}, ...(vocalTakesDir ? { vocalTakesDir } : {}) });
const clipsInsts = (f: ReturnType<typeof lower>) => f.instruments.map((i) => i.json as Record<string, any>).filter((j) => j.type === 'audioClips');
const clipsInst = (f: ReturnType<typeof lower>) => clipsInsts(f).find((j) => j.name === 'Vocal');

describe('sung vocal takes lowered to an audioClips instrument', () => {
  it('no takes: no audioClips instrument (Vocal stays silent)', () => {
    expect(clipsInst(lower(base()))).toBeUndefined();
  });

  it('takes play whether or not Play sings missing sections (the switch only controls singing)', () => {
    const off = { ...base(), vocals: { enabled: false, voice: 'en_prompt', takeNumbers: {} }, aiArtifacts: [take('verse1')] } as Song;
    expect(clipsInst(lower(off, '/takes'))!.clips).toHaveLength(1);
  });

  it('vocals on: one clip per section take, keyed by the take, from the takes directory', () => {
    const on = { ...base(), vocals: { enabled: true, voice: 'en_prompt', takeNumbers: {} }, aiArtifacts: [take('verse1'), take('chorus1')] } as Song;
    const inst = clipsInst(lower(on, '/data/takes'))!;
    expect(inst).toMatchObject({ name: 'Vocal', type: 'audioClips', lowLevelType: 'vocalsLaSinger' });
    expect(typeof inst.id).toBe('number');
    expect(inst.clips).toEqual([clip('verse1', 'Vocal', '/data/takes'), clip('chorus1', 'Vocal', '/data/takes')]);
  });

  it('each vocal track with takes gets its own lane (backing vocals separately from the lead)', () => {
    const on = { ...base(), aiArtifacts: [take('verse1'), take('chorus1', 'Backing vocals 1')] } as Song;
    const insts = clipsInsts(lower(on, '/t'));
    expect(insts.map((j) => j.name)).toEqual(['Vocal', 'Backing vocals 1']);
    expect(new Set(insts.map((j) => j.id)).size).toBe(2);
    expect(insts[1]!.clips).toEqual([clip('chorus1', 'Backing vocals 1')]);
  });

  it('vocals on with takes but no takes directory: an error naming the setting', () => {
    const on = { ...base(), vocals: { enabled: true, voice: 'en_prompt', takeNumbers: {} }, aiArtifacts: [take('verse1')] } as Song;
    expect(() => lower(on)).toThrow(/CASPERAKI_VOCAL_TAKES_DIR/);
  });

  it("the ad-libs' wet lane gets 3 dB more reverb than the lead (owner 2026-12-13: 'a tad more reverb on the ad-libs')", () => {
    const on = { ...base(), aiArtifacts: [take('verse1', 'Vocal', 'soulx-vocal'), take('verse1', ADLIBS_TRACK, 'soulx-vocal')] } as Song;
    const insts = clipsInsts(lower(on, '/t'));
    expect(insts.find((j) => j.name === 'Vocal wet')!.fxSends).toEqual(WET_SENDS);
    expect(insts.find((j) => j.name === `${ADLIBS_TRACK} wet`)!.fxSends).toEqual({ ...WET_SENDS, reverb: WET_SENDS.reverb + 3 });
  });

  it('yue2 takes go on the dry lane, soulx takes on the wet lane with their own sends; stale takes are left out', () => {
    const on = { ...base(), aiArtifacts: [take('chorus1', 'Vocal', 'yue2-vocal'), take('verse1', 'Vocal', 'soulx-vocal')] } as Song;
    const insts = clipsInsts(lower(on, '/t'));
    expect(insts.map((j) => j.name)).toEqual(['Vocal', 'Vocal wet']);
    expect(insts[0]).toMatchObject({ fxSends: DRY_SENDS, clips: [clip('chorus1')] });
    expect(insts[1]).toMatchObject({ fxSends: WET_SENDS, clips: [clip('verse1')] });
    expect(WET_SENDS).toEqual({ reverb: -14, delay: -24, chorus: -100 });
    expect(DRY_SENDS).toEqual({ reverb: -14, delay: -24, chorus: -100 });
  });

  it('a muted take plays nothing; its track keeps its other clips', () => {
    const song = { ...base(), aiArtifacts: [{ ...take('verse1'), muted: true }, take('chorus1')] } as Song;
    expect(clipsInst(lower(song, '/t'))!.clips).toEqual([clip('chorus1')]);
    const all = { ...base(), aiArtifacts: [{ ...take('verse1'), muted: true }] } as Song;
    expect(clipsInst(lower(all, '/t'))).toBeUndefined();
  });

  it('a take whose fingerprint no longer matches plays nothing', () => {
    const stale = { ...base(), aiArtifacts: [take('verse1', 'Vocal', 'soulx-vocal', 'e'.repeat(64))] } as Song;
    expect(clipsInsts(lower(stale, '/t'))).toEqual([]);
  });

  it('an Ad-libs yue2 take has its own dry lane', () => {
    const on = { ...base(), aiArtifacts: [take('chorus1', 'Ad-libs', 'yue2-vocal')] } as Song;
    const insts = clipsInsts(lower(on, '/t'));
    expect(insts.map((j) => j.name)).toEqual(['Ad-libs']);
    expect(insts[0]).toMatchObject({ fxSends: DRY_SENDS });
  });
});

describe('ACE layers lowered to an audioClips instrument', () => {
  it('an ACE layer is one lane mixed as its instrument (its type, no own sends); a stale section is left out', () => {
    const on = { ...base(), aiArtifacts: [take('chorus1', 'ACE Guitar', 'ace-step-conditioned'), take('verse1', 'ACE Guitar', 'ace-step-conditioned', 'f'.repeat(64))] } as Song;
    const insts = clipsInsts(lower(on, '/t'));
    expect(insts.map((j) => j.name)).toEqual(['ACE Guitar']);
    expect(insts[0]).toMatchObject({ lowLevelType: 'acousticGuitarsSteelStereo', clips: [clip('chorus1', 'ACE Guitar')] });
    expect(insts[0]!.fxSends).toBeUndefined();
  });

  it('an electric guitar layer is routed to the electric guitars group, an acoustic one to the acoustic guitars group', () => {
    const on = { ...base(), aiArtifacts: [take('chorus1', 'AI Electric Guitar', 'ace-step-conditioned'), take('chorus1', 'AI Acoustic Guitar', 'ace-step-conditioned')] } as Song;
    const insts = clipsInsts(lower(on, '/t'));
    expect(Object.fromEntries(insts.map((j) => [j.name, j.lowLevelType]))).toEqual({ 'AI Electric Guitar': 'electricGuitarsStratDriveStereo', 'AI Acoustic Guitar': 'acousticGuitarsSteelStereo' });
  });

  it('ACE clips on a track that is not named as an ACE layer: an error', () => {
    const on = { ...base(), aiArtifacts: [take('chorus1', 'Guitar layer', 'ace-step-conditioned')] } as Song;
    expect(() => lower(on, '/t')).toThrow(/not an ACE layer track name/u);
  });
});

describe('uploaded tracks lowered to audioClips lanes', () => {
  const SHA = 'b'.repeat(64);
  const upload = (over: Record<string, unknown> = {}) => ({
    id: `user-audio:Guitar take:${SHA.slice(0, 8)}`,
    kind: 'user-audio' as const,
    modelId: 'user',
    modelVersion: 'upload',
    output: { uri: `vocal-take:${SHA}.ogg`, sha256: SHA as Sha256, durationSeconds: 30, lufs: -24 },
    attachedTo: { scope: 'track' as const, instrument: 'Guitar take', group: 'electricGuitars' as const, startSec: -0.25, bpm: SONG.bpm },
    ...over,
  });
  const withUpload = (...a: unknown[]) => SongSchema.parse({ ...base(), aiArtifacts: a });

  it("user audio becomes one lane on its group's type", () => {
    const insts = clipsInsts(lower(withUpload(upload()), '/t'));
    expect(insts).toHaveLength(1);
    expect(insts[0]).toMatchObject({ name: 'Guitar take', type: 'audioClips', lowLevelType: 'electricGuitarsStratDriveStereo' });
    expect(insts[0]!.fxSends).toBeUndefined();
    expect(insts[0]!.clips).toEqual([{ startSec: -0.25, key: `take-${SHA}.ogg`, sourcePath: `/t/${SHA}.ogg`, durationSec: 30 }]);
  });

  it('a trimmed, faded upload plays its window of the file', () => {
    const at = { scope: 'track' as const, instrument: 'Guitar take', group: 'electricGuitars' as const, startSec: 3, bpm: SONG.bpm, offsetSec: 1.5, lengthSec: 10, fadeInSec: 0.5, fadeOutSec: 2 };
    const [inst] = clipsInsts(lower(withUpload(upload({ attachedTo: at })), '/t'));
    expect(inst!.clips).toEqual([{ startSec: 3, offsetSec: 1.5, fadeInSec: 0.5, fadeOutSec: 2, key: `take-${SHA}.ogg`, sourcePath: `/t/${SHA}.ogg`, durationSec: 10 }]);
  });

  it('a stale user track is left out (the tempo changed)', () => {
    const song = { ...withUpload(upload()), bpm: SONG.bpm + 1 };
    expect(clipsInsts(lower(song, '/t'))).toEqual([]);
  });

  it('a muted user track is left out', () => {
    expect(clipsInsts(lower(withUpload(upload({ muted: true })), '/t'))).toEqual([]);
  });

  // Owner 2026-12-13: a sung section turned into vocal chops: its singing is silent while the chops play.
  it('vocal chops of a section silence its sung takes (lead and backings); muted chops bring them back', () => {
    const seg = SONG.songStructure[1]!.name;
    const other = SONG.songStructure[2]!.name;
    const chops = (over: Record<string, unknown> = {}) =>
      upload({ id: `user-audio:Chops ${seg}:${SHA.slice(0, 8)}`, attachedTo: { scope: 'track' as const, instrument: `Chops ${seg}`, group: 'vocals' as const, startSec: 0, bpm: SONG.bpm, chopsOf: seg }, ...over });
    const sung = [take(seg), take(seg, 'Backing Vocals'), take(other)];
    const lanes = (song: Song) => Object.fromEntries(clipsInsts(lower(song, '/t')).map((j) => [j.name, (j.clips as { segment?: string }[]).map((c) => c.segment ?? 'track')]));
    expect(lanes(withUpload(...sung, chops()))).toEqual({ Vocal: [other], 'Backing Vocals': [], [`Chops ${seg}`]: ['track'] });
    expect(lanes(withUpload(...sung, chops({ muted: true })))).toEqual({ Vocal: [seg, other], 'Backing Vocals': [seg] });
    // chops under the singing (Add vocal chops): the singing plays too
    const under = chops({ attachedTo: { scope: 'track' as const, instrument: `Chops ${seg}`, group: 'vocals' as const, startSec: 0, bpm: SONG.bpm, chopsOf: seg, chopsWithSinging: true } });
    expect(lanes(withUpload(...sung, under))).toEqual({ Vocal: [seg, other], 'Backing Vocals': [seg], [`Chops ${seg}`]: ['track'] });
    // owner 2026-12-13: chops under the singing "still too loud ... route them through the backing vocals": at the
    // backings' level (their takes are stored 9 dB under the lead's -16.8 LUFS), from the chops' own measured loudness
    // (-24 LUFS here)
    const gainOf = (song: Song) => (clipsInsts(lower(song, '/t')).find((j) => j.name === `Chops ${seg}`)!.clips as { gainDb?: number }[])[0]!.gainDb;
    expect(gainOf(withUpload(...sung, under))).toBeCloseTo(-16.8 - 9 - -24, 6);
    expect(gainOf(withUpload(...sung, chops()))).toBeUndefined();
    // only in the gaps: they never play under the singing, so at their own level
    const gaps = chops({ attachedTo: { scope: 'track' as const, instrument: `Chops ${seg}`, group: 'vocals' as const, startSec: 0, bpm: SONG.bpm, chopsOf: seg, chopsWithSinging: true, chopsOptions: { pick: [0], variation: 0, stutter: false, blips: 'none', lowpassHz: null, delay: null, gapsOnly: true } } });
    expect(gainOf(withUpload(...sung, gaps))).toBeUndefined();
  });

  it('user audio with no takes dir throws', () => {
    expect(() => lower(withUpload(upload()))).toThrow(/CASPERAKI_VOCAL_TAKES_DIR/u);
  });

  it('sung takes and uploads together: each gets its lane, ids distinct', () => {
    const insts = clipsInsts(lower(withUpload(take('verse1'), upload()), '/t'));
    expect(insts.map((j) => j.name)).toEqual(['Vocal', 'Guitar take']);
    expect(new Set(insts.map((j) => j.id)).size).toBe(2);
  });
});

describe('vocal fx patches', () => {
  const X = 0.01;
  const sha = (c: string) => c.repeat(64) as Sha256;
  const seg = SONG.songStructure[1]!.name;
  const first = SONG.songStructure[0]!.name;
  const S = (name: string) => sectionStartSec(SONG, name);
  const soulx = (segment: string, extra: object = {}) => ({ ...take(segment, 'Vocal', 'soulx-vocal'), ...extra });
  const fx = (segment: string, effect: 'hardTune' | 'wordStutter' | 'delayThrow' | 'reverseSwell', startSec: number, endSec: number, on = true, patchSha = sha('a'), takeSha = fpOf(segment)) => ({
    segment, sha256: patchSha, durationSeconds: effect === 'reverseSwell' ? 1.5 : endSec - startSec, takeSha256: takeSha as Sha256, on,
    fx: { effect, mode: effect === 'delayThrow' || effect === 'reverseSwell' ? ('add' as const) : ('replace' as const), startSec, endSec, words: 'w', reason: 'r', ...(effect === 'delayThrow' || effect === 'reverseSwell' ? { previewEndSec: endSec + 0.5 } : {}) },
  });
  const withFx = (patches: ReturnType<typeof fx>[], takes: object[] = [soulx(seg)]) =>
    applyVocalFx({ ...base(), aiArtifacts: takes } as Song, { patches, dropped: [] });
  const wet = (song: Song) => clipsInsts(lower(song, '/t')).find((j) => j.name === 'Vocal wet')!.clips as Record<string, any>[];
  const whole = { segment: seg, key: `take-${fpOf(seg)}.ogg`, sourcePath: `/t/${fpOf(seg)}.ogg`, durationSec: 9.6 };
  const close = (got: Record<string, any>, want: Record<string, any>) => {
    expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort());
    for (const k of Object.keys(want)) typeof want[k] === 'number' ? expect(got[k]).toBeCloseTo(want[k], 9) : expect(got[k]).toEqual(want[k]);
  };

  it('no playing patch: the take is one segment clip, as before', () => {
    expect(wet({ ...base(), aiArtifacts: [soulx(seg)] } as Song)).toEqual([whole]);
    expect(wet(withFx([fx(seg, 'hardTune', 2, 3, false)]))).toEqual([whole]);
  });

  it('one replace patch: take before, patch with handles, take after', () => {
    const c = wet(withFx([fx(seg, 'hardTune', 2, 3)]));
    expect(c).toHaveLength(3);
    close(c[0]!, { startSec: S(seg), durationSec: 2, fadeOutSec: X, key: whole.key, sourcePath: whole.sourcePath });
    close(c[1]!, { startSec: S(seg) + 2 - X, durationSec: 1 + 2 * X, fadeInSec: X, fadeOutSec: X, key: `take-${sha('a')}.ogg`, sourcePath: `/t/${sha('a')}.ogg` });
    close(c[2]!, { startSec: S(seg) + 3, offsetSec: 3, durationSec: 9.6 - 3, fadeInSec: X, key: whole.key, sourcePath: whole.sourcePath });
  });

  it('one add patch: the take stays whole, the patch plays on top', () => {
    const c = wet(withFx([fx(seg, 'delayThrow', 4, 5)]));
    expect(c[0]).toEqual(whole);
    close(c[1]!, { startSec: S(seg) + 4, durationSec: 1, key: `take-${sha('a')}.ogg`, sourcePath: `/t/${sha('a')}.ogg` });
    expect(c).toHaveLength(2);
  });

  it('a reverse swell may start before the section (negative startSec): no split, clip start S + s', () => {
    const song = applyVocalFx({ ...base(), aiArtifacts: [soulx(first)] } as Song, { patches: [fx(first, 'reverseSwell', -1.5, 0)], dropped: [] });
    const c = wet(song);
    expect(c[0]).toEqual({ segment: first, key: `take-${fpOf(first)}.ogg`, sourcePath: `/t/${fpOf(first)}.ogg`, durationSec: 9.6 });
    expect(c[1]).toMatchObject({ startSec: S(first) - 1.5, durationSec: 1.5 });
    expect(c[1]!.startSec).toBeLessThan(0);
    expect(c).toHaveLength(2);
  });

  it('two replace patches: five clips with the right offsets', () => {
    const c = wet(withFx([fx(seg, 'wordStutter', 5, 6, true, sha('b')), fx(seg, 'hardTune', 2, 3, true, sha('a'))]));
    expect(c).toHaveLength(5);
    close(c[0]!, { startSec: S(seg), durationSec: 2, fadeOutSec: X, key: whole.key, sourcePath: whole.sourcePath });
    close(c[1]!, { startSec: S(seg) + 2 - X, durationSec: 1 + 2 * X, fadeInSec: X, fadeOutSec: X, key: `take-${sha('a')}.ogg`, sourcePath: `/t/${sha('a')}.ogg` });
    close(c[2]!, { startSec: S(seg) + 3, offsetSec: 3, durationSec: 2, fadeInSec: X, fadeOutSec: X, key: whole.key, sourcePath: whole.sourcePath });
    close(c[3]!, { startSec: S(seg) + 5 - X, durationSec: 1 + 2 * X, fadeInSec: X, fadeOutSec: X, key: `take-${sha('b')}.ogg`, sourcePath: `/t/${sha('b')}.ogg` });
    close(c[4]!, { startSec: S(seg) + 6, offsetSec: 6, durationSec: 9.6 - 6, fadeInSec: X, key: whole.key, sourcePath: whole.sourcePath });
  });

  it('overlapping replace patches throw', () => {
    const song = withFx([fx(seg, 'wordStutter', 2, 4, true, sha('b')), fx(seg, 'hardTune', 3, 5, true, sha('a'))]);
    expect(() => wet(song)).toThrow(`engine-adapter: vocal FX patches overlap in ${seg}`);
  });

  it('replace patches closer than 2 x the crossfade throw, touching or just under', () => {
    const touching = withFx([fx(seg, 'wordStutter', 3, 4, true, sha('b')), fx(seg, 'hardTune', 2, 3, true, sha('a'))]);
    expect(() => wet(touching)).toThrow(new RegExp(`vocal FX patches in ${seg} are too close \\(vocal-fx:${seg}:hardTune:\\w+, vocal-fx:${seg}:wordStutter:\\w+\\): they need at least 0.02 s`));
    const under = withFx([fx(seg, 'wordStutter', 3.019, 4, true, sha('b')), fx(seg, 'hardTune', 2, 3, true, sha('a'))]);
    expect(() => wet(under)).toThrow(/are too close/);
    const ok = withFx([fx(seg, 'wordStutter', 3.021, 4, true, sha('b')), fx(seg, 'hardTune', 2, 3, true, sha('a'))]);
    expect(wet(ok)).toHaveLength(5);
  });

  it('a replace patch without room for its handles throws, naming the section and patch', () => {
    expect(() => wet(withFx([fx(seg, 'hardTune', 0.005, 1)]))).toThrow(new RegExp(`vocal-fx:${seg}:hardTune.*in ${seg}`));
    expect(() => wet(withFx([fx(seg, 'hardTune', 8, 9.6)]))).toThrow(new RegExp(`vocal-fx:${seg}:hardTune.*in ${seg}`));
  });

  it('a muted patch plays nothing', () => {
    expect(wet(withFx([fx(seg, 'hardTune', 2, 3, false)]))).toEqual([whole]);
  });

  it('a re-sung take (sha mismatch): its old patches do not play and do not throw', () => {
    const song = withFx([fx(seg, 'hardTune', 2, 3, true, sha('a'), sha('9'))]);
    expect(wet(song)).toEqual([whole]);
  });

  it('an old stutter (made when it replaced the take) parses but does not play: the take stays whole', () => {
    const old = { ...fx(seg, 'hardTune', 2, 3), fx: { effect: 'stutter' as const, mode: 'replace' as const, startSec: 2, endSec: 3, words: 'go', reason: 'r' } };
    const song = applyVocalFx({ ...base(), aiArtifacts: [soulx(seg)] } as Song, { patches: [old], dropped: [] });
    expect(song.aiArtifacts.find((a) => a.kind === 'vocal-fx')?.vocalFx?.mode).toBe('replace');
    expect(wet(song)).toEqual([whole]);
  });

  // docs/superpowers/specs/2026-12-05-vocal-render-design.md: the Tightening and Dry switches.
  const out = (c: string) => ({ uri: `vocal-take:${sha(c)}.ogg`, sha256: sha(c), durationSeconds: 9.7 });
  const versions = { variants: { dry: out('b'), loose: out('c'), looseDry: out('d') } };
  const clipOf = (c: string) => ({ segment: seg, key: `take-${sha(c)}.ogg`, sourcePath: `/t/${sha(c)}.ogg`, durationSec: 9.7 });

  it('tightening off plays the as-sung take; patches made from the take put on the beat do not play over it', () => {
    const song = { ...withFx([fx(seg, 'hardTune', 2, 3)], [soulx(seg, versions)]), vocals: { tightening: false } } as Song;
    expect(wet(song)).toEqual([clipOf('c')]);
  });

  // Owner 2026-12-05: "When I set the vocals to loose, from tight, the vocal fx (like underwater) disappear".
  it('tightening off plays a patch\'s loose version, at its place in the as-sung take', () => {
    const p = fx(seg, 'hardTune', 2, 3);
    const looseFx = { ...p, fx: { ...p.fx, loose: { sha256: sha('e'), durationSeconds: 1.25, startSec: 2.1, endSec: 3.15 } } };
    const song = { ...withFx([looseFx], [soulx(seg, versions)]), vocals: { tightening: false } } as Song;
    const S0 = sectionStartSec(SONG, seg);
    const clips = wet(song);
    expect(clips.map((c) => c.key)).toEqual([`take-${sha('c')}.ogg`, `take-${sha('e')}.ogg`, `take-${sha('c')}.ogg`]);
    close(clips[1]!, { startSec: S0 + 2.1 - 0.01, durationSec: 3.15 - 2.1 + 0.02, fadeInSec: 0.01, fadeOutSec: 0.01, key: `take-${sha('e')}.ogg`, sourcePath: `/t/${sha('e')}.ogg` });
    close(clips[2]!, { startSec: S0 + 3.15, offsetSec: 3.15, durationSec: 9.7 - 3.15, fadeInSec: 0.01, key: `take-${sha('c')}.ogg`, sourcePath: `/t/${sha('c')}.ogg` });
    // tight: the patch itself, as before
    expect(wet({ ...song, vocals: { tightening: true } } as Song).map((c) => c.key)).toContain(`take-${sha('a')}.ogg`);
  });

  it('tightening off: a telephone patch with a loose version silences the loose backings at its loose place', () => {
    const backing = { ...take(seg, 'Backing vocals 1', 'soulx-vocal'), ...versions, id: 'b1' };
    const p = fx(seg, 'hardTune', 2, 3);
    const tel = { ...p, fx: { ...p.fx, effect: 'telephone' as never, loose: { sha256: sha('e'), durationSeconds: 1.25, startSec: 2.1, endSec: 3.15 } } };
    const song = { ...withFx([tel], [soulx(seg, versions), backing]), vocals: { tightening: false } } as Song;
    const bv = clipsInsts(lower(song, '/t')).find((j) => j.name.startsWith('Backing vocals 1'))!.clips as Record<string, any>[];
    expect(bv).toHaveLength(2);
    expect(bv[0]!.durationSec).toBeCloseTo(2.1, 9);
    expect(bv[1]!.offsetSec).toBeCloseTo(3.15, 9);
  });

  it('dry plays the dry take and no FX patches', () => {
    const song = withFx([fx(seg, 'hardTune', 2, 3), fx(seg, 'delayThrow', 5, 6)], [soulx(seg, versions)]);
    expect(wet(song)).toHaveLength(4);
    expect(wet(dryVocals(song))).toEqual([clipOf('b')]);
    expect(wet(dryVocals({ ...song, vocals: { tightening: false } } as Song))).toEqual([clipOf('d')]);
  });

  it('dry with a telephone patch leaves the backings whole', () => {
    const backing = { ...take(seg, 'Backing vocals 1', 'soulx-vocal'), ...versions, id: 'b1' };
    const tel = { ...fx(seg, 'hardTune', 2, 3), fx: { ...fx(seg, 'hardTune', 2, 3).fx, effect: 'telephone' as never } };
    const song = withFx([tel], [soulx(seg, versions), backing]);
    const bv = (s: Song) => clipsInsts(lower(s, '/t')).find((j) => j.name.startsWith('Backing vocals 1'))!.clips as unknown[];
    expect(bv(song).length).toBeGreaterThan(1);
    expect(bv(dryVocals(song))).toEqual([clipOf('b')]);
  });

  it('a take without versions plays its stored file with tightening off and dry', () => {
    const song = { ...base(), aiArtifacts: [soulx(seg)], vocals: { tightening: false } } as Song;
    expect(wet(song)).toEqual([whole]);
    expect(wet(dryVocals(song))).toEqual([whole]);
  });

  it('a muted take (rap): patches stop playing, nothing plays on the lane', () => {
    const song = withFx([fx(seg, 'hardTune', 2, 3)], [soulx(seg, { muted: true })]);
    expect(clipsInsts(lower(song, '/t'))).toEqual([]);
  });
});

describe('the wetter chorus is off: every sung take plays on the plain wet lane', () => {
  const soulx = (segment: string, track = 'Vocal') => take(segment, track, 'soulx-vocal');
  const lanes = (song: Song) => clipsInsts(lower(song, '/t'));
  const sends = (reverb: number, delay: number) => ({ reverb: WET_SENDS.reverb + reverb, delay: WET_SENDS.delay + delay, chorus: WET_SENDS.chorus });

  it('the section types match the generator\'s', () => {
    expect([...SONG_SECTION_TYPES]).toEqual([...SECTION_TYPES]);
  });

  it('Bright Pop: every take (verse, pre-chorus, chorus) plays on the plain wet lane, no lift (turned off by the owner 2026-11-29)', () => {
    const song = { ...base(), aiArtifacts: [soulx('verse1'), soulx('preChorus1'), soulx('chorus1'), soulx('chorus2')] } as Song;
    const insts = lanes(song);
    expect(insts.map((j) => j.name)).toEqual(['Vocal wet']);
    expect(insts[0]).toMatchObject({ fxSends: WET_SENDS, lowLevelType: 'vocalsLaSinger', clips: [clip('verse1'), clip('preChorus1'), clip('chorus1'), clip('chorus2')] });
    expect(insts[0]!.fxSendsLift).toBeUndefined();
  });

  it('a Casperaki Pop song\'s chorus take lowers onto plain "Vocal wet" with WET_SENDS; so does any other genre\'s', () => {
    const takes = [soulx('preChorus1'), soulx('chorus1')];
    for (const genre of ['casperakiPop', 'rock']) {
      const insts = lanes({ ...base(), genre, aiArtifacts: takes } as Song);
      expect(insts.map((j) => [j.name, j.fxSends, j.fxSendsLift])).toEqual([['Vocal wet', WET_SENDS, undefined]]);
    }
  });

  it('backings play on their plain wet lanes; YuE2 (dry) takes and ACE layers are as before', () => {
    const song = {
      ...base(),
      aiArtifacts: [soulx('chorus1', 'Backing vocals 1'), take('chorus1', 'Vocal', 'yue2-vocal'), take('chorus1', 'ACE Guitar', 'ace-step-conditioned')],
    } as Song;
    const insts = lanes(song);
    expect(insts.map((j) => [j.name, j.fxSends])).toEqual([
      ['Vocal', DRY_SENDS],
      ['Backing vocals 1 wet', WET_SENDS],
      ['ACE Guitar', undefined],
    ]);
  });

  it('a renamed sung section ("Hook", "part1") plays on the wet lane like every other', () => {
    const renamed = (from: string, to: string, song: Song): Song => ({
      ...song,
      songStructure: song.songStructure.map((s) => (s.name === from ? { ...s, name: to } : s)),
      arrangement: Object.fromEntries(Object.entries(song.arrangement).map(([k, v]) => [k === from ? to : k, v])),
    });
    // Takes are made for the renamed song (the fingerprint covers the section's chords and words, not its name).
    let song = renamed('chorus1', 'Hook', renamed('chorus2', 'part1', renamed('chorus3', 'Chorus 3', base())));
    const t = (segment: string) => ({ ...take(segment, 'Vocal', 'soulx-vocal', vocalTakeFingerprint(song, segment, 'Vocal')) });
    song = { ...song, aiArtifacts: [t('Hook'), t('part1'), t('Chorus 3')] } as Song;
    const insts = lanes(song);
    expect(insts.map((j) => [j.name, j.fxSends, j.clips.map((c: { segment: string }) => c.segment)])).toEqual([
      ['Vocal wet', WET_SENDS, ['Hook', 'part1', 'Chorus 3']],
    ]);
  });

  it('a song with no genre plays on the wet lane', () => {
    const { genre: _g, ...noGenre } = base();
    const insts = lanes({ ...noGenre, aiArtifacts: [soulx('chorus1')] } as Song);
    expect(insts.map((j) => [j.name, j.fxSends])).toEqual([['Vocal wet', WET_SENDS]]);
  });

  it('a song of an unknown genre with sung takes throws', () => {
    expect(() => lower({ ...base(), genre: 'polka', aiArtifacts: [soulx('verse1')] } as Song, '/t')).toThrow(/polka/u);
  });

  it('a vocal FX patch plays on its take\'s lane: a chorus take\'s patches on the wet lane', () => {
    const sha = 'c'.repeat(64) as Sha256;
    const patch = (segment: string) => ({
      segment, sha256: sha, durationSeconds: 1, takeSha256: fpOf(segment) as Sha256, on: true,
      fx: { effect: 'delayThrow' as const, mode: 'add' as const, startSec: 4, endSec: 5, previewEndSec: 5.5, words: 'w', reason: 'r' },
    });
    const song = applyVocalFx({ ...base(), aiArtifacts: [soulx('verse1'), soulx('chorus1')] } as Song, { patches: [patch('chorus1')], dropped: [] });
    const insts = lanes(song);
    expect(insts.map((j) => j.name)).toEqual(['Vocal wet']);
    expect(insts[0]!.clips).toEqual([clip('verse1'), clip('chorus1'), { startSec: sectionStartSec(SONG, 'chorus1') + 4, durationSec: 1, key: `take-${sha}.ogg`, sourcePath: `/t/${sha}.ogg` }]);
  });
});

describe('a telephone or underwater line silences the section\'s backing vocals (owner 2026-11-29)', () => {
  const X = 0.01;
  const pSha = 'd'.repeat(64) as Sha256;
  type Effect = 'telephone' | 'underwater' | 'hardTune' | 'delayThrow';
  const lead = (segment: string, extra: object = {}) => ({ ...take(segment, 'Vocal', 'soulx-vocal'), ...extra });
  const back = (segment: string, n: 1 | 2) => take(segment, `Backing vocals ${n}`, 'soulx-vocal');
  const fx = (segment: string, effect: Effect, startSec: number, endSec: number, on = true, patchSha = pSha) => {
    const add = effect === 'delayThrow';
    return {
      segment, sha256: patchSha, durationSeconds: endSec - startSec, takeSha256: fpOf(segment) as Sha256, on,
      fx: { effect, mode: add ? ('add' as const) : ('replace' as const), startSec, endSec, words: 'w', reason: 'r', ...(add ? { previewEndSec: endSec + 0.5 } : {}) },
    };
  };
  const song = (patches: ReturnType<typeof fx>[], takes: object[]) => applyVocalFx({ ...base(), aiArtifacts: takes } as Song, { patches, dropped: [] });
  const laneClips = (s: Song, name: string) => {
    const l = clipsInsts(lower(s, '/t')).find((j) => j.name === name);
    if (!l) throw new Error(`no lane ${name}`);
    return l.clips as Record<string, any>[];
  };
  const close = (got: Record<string, any>, want: Record<string, any>) => {
    expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort());
    for (const k of Object.keys(want)) typeof want[k] === 'number' ? expect(got[k]).toBeCloseTo(want[k], 9) : expect(got[k]).toEqual(want[k]);
  };
  const src = (segment: string, track: string) => ({ key: `take-${fpOf(segment, track)}.ogg`, sourcePath: `/t/${fpOf(segment, track)}.ogg` });
  /** The take cut around [s, e] (seconds from the section start): fades out into s, silent, fades in from e. */
  const cut = (got: Record<string, any>[], segment: string, track: string, spans: [number, number][]) => {
    const S = sectionStartSec(SONG, segment);
    const want: Record<string, any>[] = [];
    let from = 0;
    for (const [s, e] of spans) {
      want.push({ startSec: S + from, ...(from > 0 ? { offsetSec: from, fadeInSec: X } : {}), durationSec: s - from, fadeOutSec: X, ...src(segment, track) });
      from = e;
    }
    want.push({ startSec: S + from, offsetSec: from, durationSec: 9.6 - from, fadeInSec: X, ...src(segment, track) });
    expect(got).toHaveLength(want.length);
    want.forEach((w, i) => close(got[i]!, w));
  };
  const seg = SONG.songStructure[1]!.name;
  const other = SONG.songStructure[2]!.name;

  it('telephone: each backing take of the section is cut around the span with no patch in the gap; other sections untouched', () => {
    const s = song([fx(seg, 'telephone', 2, 3)], [lead(seg), back(seg, 1), back(seg, 2), back(other, 1)]);
    // The lead still plays its patch as before.
    expect(laneClips(s, 'Vocal wet')).toHaveLength(3);
    const b1 = laneClips(s, 'Backing vocals 1 wet');
    cut(b1.filter((c) => c.segment !== other), seg, 'Backing vocals 1', [[2, 3]]);
    expect(b1.filter((c) => c.segment === other)).toEqual([clip(other, 'Backing vocals 1')]);
    cut(laneClips(s, 'Backing vocals 2 wet'), seg, 'Backing vocals 2', [[2, 3]]);
    expect([...laneClips(s, 'Backing vocals 1 wet'), ...laneClips(s, 'Backing vocals 2 wet')].some((c) => c.key === `take-${pSha}.ogg`)).toBe(false);
  });

  it('underwater too, and two line patches cut the backings twice', () => {
    const s = song([fx(seg, 'underwater', 5, 6.5, true, 'e'.repeat(64) as Sha256), fx(seg, 'telephone', 2, 3)], [lead(seg), back(seg, 1)]);
    cut(laneClips(s, 'Backing vocals 1 wet'), seg, 'Backing vocals 1', [[2, 3], [5, 6.5]]);
  });

  it('only the line effects: a hard tune (replace) or a delay throw (add) leaves the backings whole', () => {
    for (const e of ['hardTune', 'delayThrow'] as const) {
      const s = song([fx(seg, e, 2, 3)], [lead(seg), back(seg, 1)]);
      expect(laneClips(s, 'Backing vocals 1 wet')).toEqual([clip(seg, 'Backing vocals 1')]);
    }
  });

  it('a hard tune next to a telephone: the backings are cut only under the telephone', () => {
    const s = song([fx(seg, 'hardTune', 5, 6, true, 'e'.repeat(64) as Sha256), fx(seg, 'telephone', 2, 3)], [lead(seg), back(seg, 1)]);
    cut(laneClips(s, 'Backing vocals 1 wet'), seg, 'Backing vocals 1', [[2, 3]]);
  });

  it('an unticked patch, or one whose lead take is muted, leaves the backings whole', () => {
    const off = song([fx(seg, 'telephone', 2, 3, false)], [lead(seg), back(seg, 1)]);
    expect(laneClips(off, 'Backing vocals 1 wet')).toEqual([clip(seg, 'Backing vocals 1')]);
    const mutedLead = song([fx(seg, 'telephone', 2, 3)], [lead(seg, { muted: true }), back(seg, 1)]);
    expect(laneClips(mutedLead, 'Backing vocals 1 wet')).toEqual([clip(seg, 'Backing vocals 1')]);
  });

  it('a chorus: the backings on their wet lanes are cut too', () => {
    const s = song([fx('chorus1', 'telephone', 2, 3)], [lead('chorus1'), back('chorus1', 1), back('chorus1', 2)]);
    expect(clipsInsts(lower(s, '/t')).map((j) => j.name)).toEqual(['Vocal wet', 'Backing vocals 1 wet', 'Backing vocals 2 wet']);
    cut(laneClips(s, 'Backing vocals 1 wet'), 'chorus1', 'Backing vocals 1', [[2, 3]]);
    cut(laneClips(s, 'Backing vocals 2 wet'), 'chorus1', 'Backing vocals 2', [[2, 3]]);
  });

  it('a backing take that ends inside the span stops there, and one that ends before it plays whole', () => {
    const short = (dur: number) => ({ ...back(seg, 1), output: { ...back(seg, 1).output, durationSeconds: dur } });
    const S = sectionStartSec(SONG, seg);
    const inside = laneClips(song([fx(seg, 'telephone', 2, 3)], [lead(seg), short(2.5)]), 'Backing vocals 1 wet');
    expect(inside).toHaveLength(1);
    close(inside[0]!, { startSec: S, durationSec: 2, fadeOutSec: X, ...src(seg, 'Backing vocals 1') });
    const before = laneClips(song([fx(seg, 'telephone', 2, 3)], [lead(seg), short(1.5)]), 'Backing vocals 1 wet');
    expect(before).toEqual([{ ...clip(seg, 'Backing vocals 1'), durationSec: 1.5 }]);
  });
});

describe('a sung note made quieter (owner 2026-12-13: right-click a note, lower its volume)', () => {
  const X = 0.01;
  const seg = SONG.songStructure[1]!.name;
  const note = lyricSlots(SONG.arrangement[seg]!.overrides.Vocal!.bars! as VocalBarsLike, '4/4')[2]!;
  const beat = 60 / SONG.bpm;
  const a = note.start * beat;
  const b = (note.start + note.duration) * beat;
  const S = sectionStartSec(SONG, seg);
  const withLevel = (takes: object[]): Song => {
    const s = base();
    const g = s.generator!.params as Record<string, unknown> & { params?: Record<string, unknown> };
    return SongSchema.parse({ ...s, aiArtifacts: takes, generator: { ...s.generator, params: { ...g, params: { ...(g.params ?? {}), noteLevels: { [seg]: [{ start: note.start, gainDb: -6 }] } } } } });
  };
  const lanes = (s: Song) => clipsInsts(lower(s, '/t'));
  const lead = take(seg, 'Vocal', 'soulx-vocal');
  const back = take(seg, 'Backing vocals 1', 'soulx-vocal');

  it('the lead and its backings play the note quieter, crossfaded in and out; the rest of the take as it was', () => {
    for (const name of ['Vocal wet', 'Backing vocals 1 wet']) {
      const clips = lanes(withLevel([lead, back])).find((j) => j.name === name)!.clips as Record<string, any>[];
      expect(clips, name).toHaveLength(3);
      const [before, quiet, after] = clips as [Record<string, any>, Record<string, any>, Record<string, any>];
      expect(before.startSec).toBeCloseTo(S, 9);
      expect(before.durationSec).toBeCloseTo(a + X / 2, 9);
      expect(before.fadeOutSec).toBe(X);
      expect(before.gainDb).toBeUndefined();
      expect(quiet.gainDb).toBe(-6);
      expect(quiet.startSec).toBeCloseTo(S + a - X / 2, 9);
      expect(quiet.offsetSec).toBeCloseTo(a - X / 2, 9);
      expect(quiet.durationSec).toBeCloseTo(b - a + X, 9);
      expect([quiet.fadeInSec, quiet.fadeOutSec]).toEqual([X, X]);
      expect(after.startSec).toBeCloseTo(S + b - X / 2, 9);
      expect(after.durationSec).toBeCloseTo(9.6 - b + X / 2, 9);
      expect(after.fadeInSec).toBe(X);
    }
  });

  it('no marks: the takes play whole', () => {
    const s = { ...base(), aiArtifacts: [lead] } as Song;
    expect(lanes(s).find((j) => j.name === 'Vocal wet')!.clips).toEqual([clip(seg)]);
  });
});

describe('a take sung with a lead-in (a pickup, owner 2026-12-13)', () => {
  it('starts a bar before its section; a section without one still plays from the section start', () => {
    const song = { ...base(), aiArtifacts: [{ ...take('chorus1', 'Vocal', 'soulx-vocal'), leadInBeats: 4 }, take('verse1', 'Vocal', 'soulx-vocal')] } as Song;
    const clips = clipsInsts(lower(song, '/t')).find((j) => j.name === 'Vocal wet')!.clips;
    const S = sectionStartSec(song, 'chorus1');
    expect(clips).toContainEqual({ startSec: S - (4 * 60) / song.bpm, key: `take-${fpOf('chorus1')}.ogg`, sourcePath: `/t/${fpOf('chorus1')}.ogg`, durationSec: 9.6 });
    expect(clips).toContainEqual(clip('verse1'));
  });
});
