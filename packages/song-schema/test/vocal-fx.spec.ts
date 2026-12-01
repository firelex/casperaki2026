import { describe, expect, it } from 'vitest';
import {
  AIArtifactSchema,
  OLD_STUTTER_VOCAL_FX,
  VOCAL_FX_EFFECTS,
  VOCAL_FX_MODE,
  VOCAL_FX_SILENCES_BACKINGS,
  isOldStutter,
  isVocalFxPlaying,
  sectionStartSec,
  vocalFxAlternativesOf,
  vocalFxOf,
  vocalFxTakeOf,
  vocalTakeFingerprint,
  type AIArtifact,
  type Song,
} from '../src/index.js';

const TAKE_SHA = 'b'.repeat(64);

function makeSong(): Song {
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: 120,
    songStructure: [
      { name: 'verse', bars: Array.from({ length: 8 }, () => ({ chords: ['C', 'C', 'G', 'G'] })) },
      { name: 'chorus1', bars: [{ chords: ['F', 'F', 'C', 'C'] }] },
    ],
    arrangement: {
      verse: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
      chorus1: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
    },
    patterns: {},
    instrumentDefinitions: [],
    aiArtifacts: [],
  } as unknown as Song;
}

const fxArtifact = (over: Record<string, unknown> = {}) => ({
  id: 'fx1',
  kind: 'vocal-fx',
  modelId: 'vocal-fx',
  modelVersion: '1',
  conditioning: { hashes: [TAKE_SHA] },
  output: { uri: 'fx1.wav', sha256: 'c'.repeat(64) },
  attachedTo: { scope: 'segment', segment: 'chorus1', instrument: 'Vocal' },
  vocalFx: { effect: 'hardTune', mode: 'replace', startSec: 1.5, endSec: 2.5, words: 'love', reason: 'the hook word' },
  ...over,
});

describe('vocal-fx artifact schema', () => {
  it('pins the effect ids and their modes exactly', () => {
    expect([...VOCAL_FX_EFFECTS]).toEqual([
      'hardTune',
      'delayThrow',
      'stutter',
      'telephone',
      'underwater',
      'reverseSwell',
      'tapeStop',
      'wordStutter',
      'echo',
      'reverbThrow',
      'syllableDelay',
      'reverbBloom',
      'pingPongStutter',
      'rhymeStack',
      'lowDouble',
      'beatRepeat',
      'dropout',
    ]);
    expect(VOCAL_FX_MODE).toEqual({
      hardTune: 'replace',
      delayThrow: 'add',
      stutter: 'add',
      telephone: 'replace',
      underwater: 'replace',
      reverseSwell: 'add',
      tapeStop: 'replace',
      wordStutter: 'replace',
      echo: 'add',
      reverbThrow: 'add',
      syllableDelay: 'add',
      reverbBloom: 'add',
      pingPongStutter: 'add',
      rhymeStack: 'add',
      lowDouble: 'add',
      beatRepeat: 'replace',
      dropout: 'band',
    });
  });
  it('the rap effects (rap FX plan, Task R3) silence no backings', () => {
    expect([VOCAL_FX_SILENCES_BACKINGS.rhymeStack, VOCAL_FX_SILENCES_BACKINGS.lowDouble, VOCAL_FX_SILENCES_BACKINGS.beatRepeat]).toEqual([false, false, false]);
  });
  it('the ping-pong stutter (Task P) is an add effect that does not silence the backings', () => {
    expect(VOCAL_FX_SILENCES_BACKINGS.pingPongStutter).toBe(false);
    const v = (mode: string) => ({ effect: 'pingPongStutter', mode, startSec: -0.4, endSec: 0.1, previewStartSec: -0.4, previewEndSec: 0.6, previewWithoutSha256: 'd'.repeat(64), words: 'Here', reason: 'r' });
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('add') })).vocalFx?.effect).toBe('pingPongStutter');
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v('replace') }))).toThrow(/mode must match/);
  });
  it('the two alternatives effects (2026-11-30) are add effects that do not silence the backings', () => {
    expect(VOCAL_FX_SILENCES_BACKINGS.syllableDelay).toBe(false);
    expect(VOCAL_FX_SILENCES_BACKINGS.reverbBloom).toBe(false);
    const v = (effect: string, mode: string) => ({ effect, mode, startSec: 1, endSec: 2, previewStartSec: 1, previewEndSec: 2, words: 'Away', reason: 'r' });
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('syllableDelay', 'add') })).vocalFx?.effect).toBe('syllableDelay');
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('reverbBloom', 'add') })).vocalFx?.effect).toBe('reverbBloom');
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v('syllableDelay', 'replace') }))).toThrow(/mode must match/);
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v('reverbBloom', 'replace') }))).toThrow(/mode must match/);
  });
  it('group: alternatives at one position share a group id; it is optional and never empty', () => {
    const grouped = AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...fxArtifact().vocalFx, group: 'g1' } }));
    expect(grouped.vocalFx?.group).toBe('g1');
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...fxArtifact().vocalFx, group: '' } }))).toThrow();
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...fxArtifact().vocalFx, group: 3 } }))).toThrow();
  });
  it('an effect saved before groups (no group) parses unchanged (Review Focus 1)', () => {
    const old = fxArtifact();
    const parsed = AIArtifactSchema.parse(old);
    expect(parsed).toEqual(old);
    expect('group' in parsed.vocalFx!).toBe(false);
  });
  it('the new effects parse in their modes; a lead-in stutter (add) may start before the section', () => {
    const v = (effect: string, mode: string, startSec: number, extra: object = {}) => ({ effect, mode, startSec, endSec: startSec + 0.5, words: 'w', reason: 'r', ...extra });
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('wordStutter', 'replace', 1) })).vocalFx?.effect).toBe('wordStutter');
    // band stop was dropped before it was ever deployed (owner 2026-11-29): it is not an effect
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v('bandStop', 'replace', 1) }))).toThrow();
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('echo', 'add', 3, { previewStartSec: 2, previewEndSec: 3.5 }) })).vocalFx?.previewStartSec).toBe(2);
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('reverbThrow', 'add', 1, { previewStartSec: 1, previewEndSec: 1.5 }) })).vocalFx?.effect).toBe('reverbThrow');
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v('stutter', 'add', -0.4, { previewStartSec: 0, previewEndSec: 0.6 }) })).vocalFx?.startSec).toBe(-0.4);
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v('echo', 'replace', 1) }))).toThrow(/mode must match/);
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v('wordStutter', 'add', 1) }))).toThrow(/mode must match/);
  });
  it('previewStartSec is only for an add effect, and before previewEndSec', () => {
    const add = { effect: 'echo', mode: 'add', startSec: 3, endSec: 3.5, words: 'w', reason: 'r', previewEndSec: 3.5 };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...add, previewStartSec: 3.5 } }))).toThrow(/previewStartSec must be before previewEndSec/);
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...add, previewEndSec: undefined, previewStartSec: 2 } }))).toThrow(/previewStartSec needs previewEndSec/);
    const replace = { effect: 'telephone', mode: 'replace', startSec: 1, endSec: 2, words: 'w', reason: 'r', previewStartSec: 1 };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: replace }))).toThrow(/previewStartSec is only for an add effect/);
  });
  it('a preview may start before the section (at a swell start, owner 2026-11-29), and then has its own "without" audio', () => {
    const swell = { effect: 'reverseSwell', mode: 'add', startSec: -1.5, endSec: 0.1, previewStartSec: -1.5, previewEndSec: 0.6, words: 'w', reason: 'r' };
    const W = 'd'.repeat(64);
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...swell, previewWithoutSha256: W } })).vocalFx?.previewStartSec).toBe(-1.5);
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: swell }))).toThrow(/previewWithoutSha256/);
    // a preview from 0 on may have one too, and only an add effect has one
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...swell, previewStartSec: 0, previewWithoutSha256: W } })).vocalFx?.previewWithoutSha256).toBe(W);
    const replace = { effect: 'telephone', mode: 'replace', startSec: 1, endSec: 2, words: 'w', reason: 'r', previewWithoutSha256: W };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: replace }))).toThrow(/previewWithoutSha256 is only for an add effect/);
  });
  it('approved: absent is pending, true is approved; an approved effect is never muted', () => {
    expect(AIArtifactSchema.parse(fxArtifact()).vocalFx?.approved).toBeUndefined();
    const approved = { ...fxArtifact().vocalFx, approved: true };
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: approved })).vocalFx?.approved).toBe(true);
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...approved, approved: false } }))).toThrow();
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: approved, muted: true }))).toThrow(/approved vocal effect is never muted/);
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: approved, muted: false })).muted).toBe(false);
  });
  it('an old stutter (made when it replaced the take) still parses, and is known as one', () => {
    const old = { effect: 'stutter', mode: 'replace', startSec: 1.5, endSec: 2, words: 'go', reason: 'r' };
    const parsed = AIArtifactSchema.parse(fxArtifact({ vocalFx: old })).vocalFx!;
    expect(parsed.mode).toBe('replace');
    expect(isOldStutter(parsed)).toBe(true);
    expect(isOldStutter({ ...old, mode: 'add' } as never)).toBe(false);
    expect(isOldStutter({ ...old, effect: 'wordStutter' } as never)).toBe(false);
    expect(OLD_STUTTER_VOCAL_FX).toBe('This stutter was made before stutters changed: run Add vocal FX again.');
  });
  it('a reverseSwell may start before the section (negative startSec)', () => {
    const v = { effect: 'reverseSwell', mode: 'add', startSec: -1.5, endSec: 0.1, previewEndSec: 0.6, words: 'w', reason: 'r' };
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: v })).vocalFx?.startSec).toBe(-1.5);
  });
  it('an add effect made before previewEndSec still parses; previewEndSec is not before endSec; a replace effect has none', () => {
    const add = { effect: 'reverseSwell', mode: 'add', startSec: -1.5, endSec: 0.1, words: 'w', reason: 'r' };
    expect(AIArtifactSchema.parse(fxArtifact({ vocalFx: add })).vocalFx?.previewEndSec).toBeUndefined();
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: { ...add, previewEndSec: 0.05 } }))).toThrow(/previewEndSec must not be before endSec/);
    const replace = { effect: 'hardTune', mode: 'replace', startSec: 1.5, endSec: 2.5, previewEndSec: 3, words: 'w', reason: 'r' };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: replace }))).toThrow(/previewEndSec is only for an add effect/);
  });
  it('a vocal-fx artifact parses', () => {
    expect(AIArtifactSchema.parse(fxArtifact()).vocalFx?.effect).toBe('hardTune');
  });
  it('rejects vocalFx on another kind', () => {
    expect(() => AIArtifactSchema.parse(fxArtifact({ kind: 'soulx-vocal' }))).toThrow(/only they, carry vocalFx/);
  });
  it('rejects a vocal-fx artifact without vocalFx', () => {
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: undefined }))).toThrow(/carry vocalFx/);
  });
  it('rejects mode not matching the effect', () => {
    const v = { effect: 'delayThrow', mode: 'replace', startSec: 1, endSec: 2, words: 'w', reason: 'r' };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v }))).toThrow(/mode must match/);
  });
  it('rejects endSec <= startSec', () => {
    const v = { effect: 'hardTune', mode: 'replace', startSec: 2, endSec: 2, words: 'w', reason: 'r' };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v }))).toThrow(/endSec/);
  });
  it('rejects a vocal-fx artifact not attached to a section Vocal', () => {
    expect(() => AIArtifactSchema.parse(fxArtifact({ attachedTo: { scope: 'song' } }))).toThrow(/Vocal track/);
    expect(() =>
      AIArtifactSchema.parse(fxArtifact({ attachedTo: { scope: 'segment', segment: 'verse', instrument: 'Bass' } })),
    ).toThrow(/Vocal track/);
  });
});

describe('isVocalFxPlaying', () => {
  function setup(): { song: Song; fx: AIArtifact; take: AIArtifact } {
    const song = makeSong();
    const take = {
      id: 'take1',
      kind: 'soulx-vocal',
      modelId: 'm',
      modelVersion: 'v',
      conditioning: { hashes: [vocalTakeFingerprint(song, 'chorus1', 'Vocal')] },
      output: { uri: 'take.wav', sha256: TAKE_SHA },
      attachedTo: { scope: 'segment', segment: 'chorus1', instrument: 'Vocal' },
    } as unknown as AIArtifact;
    const fx = AIArtifactSchema.parse(fxArtifact());
    song.aiArtifacts = [take, fx];
    return { song, fx, take };
  }
  it('lists the vocal-fx artifacts and finds the take', () => {
    const { song, fx, take } = setup();
    expect(vocalFxOf(song)).toEqual([fx]);
    expect(vocalFxTakeOf(song, fx)).toBe(take);
  });
  it('is true for a fresh, unmuted take with a matching sha', () => {
    const { song, fx } = setup();
    expect(isVocalFxPlaying(song, fx)).toBe(true);
  });
  it('is false when the fx is muted', () => {
    const { song, fx } = setup();
    expect(isVocalFxPlaying(song, { ...fx, muted: true })).toBe(false);
  });
  it('is false when the take is muted', () => {
    const { song, fx, take } = setup();
    song.aiArtifacts = [{ ...take, muted: true }, fx];
    expect(isVocalFxPlaying(song, fx)).toBe(false);
  });
  it('is false when no take has that sha (re-sung)', () => {
    const { song, fx, take } = setup();
    song.aiArtifacts = [{ ...take, output: { ...take.output, sha256: 'd'.repeat(64) as never } }, fx];
    expect(isVocalFxPlaying(song, fx)).toBe(false);
  });
  it('is false for an old stutter (made when it replaced the take): it no longer plays', () => {
    const { song, fx } = setup();
    const old = AIArtifactSchema.parse(fxArtifact({ vocalFx: { effect: 'stutter', mode: 'replace', startSec: 1.5, endSec: 2, words: 'go', reason: 'r' } }));
    song.aiArtifacts = [...song.aiArtifacts, old];
    expect(isVocalFxPlaying(song, old)).toBe(false);
    expect(isVocalFxPlaying(song, fx)).toBe(true);
  });
  it('is false when the take is stale', () => {
    const { song, fx } = setup();
    (song.songStructure[1]!.bars[0] as { chords: string[] }).chords[0] = 'D';
    expect(isVocalFxPlaying(song, fx)).toBe(false);
  });
});

describe('vocalFxTakeOf throws', () => {
  it('on a non-segment attachment', () => {
    const fx = AIArtifactSchema.parse(fxArtifact());
    expect(() => vocalFxTakeOf(makeSong(), { ...fx, attachedTo: { scope: 'song' } })).toThrow(/not attached to a segment/);
  });
  it('on a missing conditioning.hashes[0]', () => {
    const fx = AIArtifactSchema.parse(fxArtifact());
    expect(() => vocalFxTakeOf(makeSong(), { ...fx, conditioning: undefined })).toThrow(/hashes\[0\]/);
  });
});

describe('sectionStartSec', () => {
  it('is the summed bars x 4 beats at the song tempo', () => {
    const song = makeSong();
    expect(sectionStartSec(song, 'verse')).toBe(0);
    expect(sectionStartSec(song, 'chorus1')).toBe(16);
  });
  it('throws naming an unknown section', () => {
    expect(() => sectionStartSec(makeSong(), 'bridge')).toThrow(/bridge/);
  });
});

describe('vocalFxAlternativesOf', () => {
  const art = (id: string, segment: string, group?: string): AIArtifact =>
    ({
      id,
      kind: 'vocal-fx',
      attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
      vocalFx: { effect: 'delayThrow', mode: 'add', startSec: 1, endSec: 2, words: 'w', reason: 'r', ...(group !== undefined ? { group } : {}) },
    }) as unknown as AIArtifact;
  const song = { aiArtifacts: [art('a', 'chorus1', 'g'), art('b', 'verse', 'g'), art('c', 'chorus1'), art('d', 'chorus1', 'g')] } as unknown as Song;

  it('is the effect and the others of its section with its group, in song order; an effect without a group alone', () => {
    expect(vocalFxAlternativesOf(song, 'd').map((a) => a.id)).toEqual(['a', 'd']);
    expect(vocalFxAlternativesOf(song, 'b').map((a) => a.id)).toEqual(['b']);
    expect(vocalFxAlternativesOf(song, 'c').map((a) => a.id)).toEqual(['c']);
  });

  it('throws for an id that is not a vocal effect of the song', () => {
    expect(() => vocalFxAlternativesOf(song, 'nope')).toThrow(/"nope"/u);
  });
});
