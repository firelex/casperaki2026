// The dropout (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R4): the whole band drops out under the last word
// before a chorus. A vocal-fx artifact of mode `band`, with no audio of its own (no output, no previews); its rules,
// its span, the vocal lanes it leaves playing.
import { describe, expect, it } from 'vitest';

import {
  AIArtifactSchema,
  artifactOutput,
  isVocalLane,
  RAP_TRACK,
  VOCAL_FX_MODE,
  VOCAL_FX_SILENCES_BACKINGS,
  type AIArtifact,
  type RapWord,
  type Song,
} from '../src/index.js';
import type { SungNote } from '../src/sung-melody.js';
import {
  clashWith,
  DROPOUT_FADE_SEC,
  DROPOUT_GAP_BEATS,
  ENGINE_BLOCK_SEC,
  dropoutSpanSec,
  extent,
  fixedMoment,
  leadAndRapLinesOf,
  melodyRules,
  RAP_EFFECTS,
  SUGGESTED_EFFECTS,
  VocalFxPlaceSchema,
  type Candidate,
} from '../src/vocal-fx-moments.js';

const BPM = 120; // a beat is 0.5 s
const TAKE_SHA = 'b'.repeat(64);
const RAP_SHA = 'a'.repeat(64);

const n = (start: number, duration: number, word: string, midi = 64): SungNote => ({ start, duration, midi, word, phonemes: ['ah'] }) as SungNote;

const blank = { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} };

// verse1 (2 bars, 8 beats): line 0 "Hold on" (beats 0-2), line 1 "come home" (4-6; "home" sung on to beat 7: its
// coda, a beat before the chorus); then `next` (a chorus unless said), its "Oh" on beat 0.
function song(o: { home?: number; next?: string; rapWords?: RapWord[] } = {}): Song {
  const next = o.next ?? 'chorus1';
  const rap: AIArtifact[] =
    o.rapWords === undefined
      ? []
      : [
          {
            id: `ace-step-conditioned:verse1:${RAP_TRACK}:aaaaaaaa`,
            kind: 'ace-step-conditioned',
            modelId: 'ace-step',
            modelVersion: 'repaint',
            conditioning: { hashes: ['f'.repeat(64)] },
            output: { uri: `vocal-take:${RAP_SHA}.ogg`, sha256: RAP_SHA, durationSeconds: 5.5 },
            attachedTo: { scope: 'segment', segment: 'verse1', instrument: RAP_TRACK },
            rapWords: o.rapWords,
          } as unknown as AIArtifact,
        ];
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: BPM,
    songStructure: [
      { name: 'verse1', bars: [{ chords: ['C'] }, { chords: ['F'] }] },
      { name: next, bars: [{ chords: ['G'] }] },
    ],
    arrangement: { verse1: blank, [next]: blank },
    patterns: {},
    instrumentDefinitions: [],
    generator: {
      seed: 1,
      params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody: { verse1: [n(0, 1, 'Hold'), n(1, 1, 'on'), n(4, 1, 'come'), n(5, o.home ?? 1, 'home')], [next]: [n(0, 1, 'Oh')] } } },
    },
    aiArtifacts: rap,
  } as unknown as Song;
}

const PLAYS = (a: AIArtifact) => a.muted !== true;
const cand = (over: Partial<Candidate> & Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'lastNote'>): Candidate => ({ reason: 'test', source: 'melody', strength: 1, effect: 'dropout', ...over });
const linesOf = (s: Song) => leadAndRapLinesOf(s, PLAYS);

const bandFx = (over: Record<string, unknown> = {}) => ({
  id: 'vocal-fx:verse1:dropout:bbbbbbbb-2506',
  kind: 'vocal-fx',
  modelId: 'casperaki-vocal-fx',
  modelVersion: '1',
  conditioning: { hashes: [TAKE_SHA] },
  attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' },
  vocalFx: { effect: 'dropout', mode: 'band', startSec: 2.506, endSec: 4, words: 'home', reason: 'the last word before the chorus' },
  ...over,
});

describe('the dropout artifact', () => {
  it('is the band mode, silences no backings, is offered on sung and rap lines and may be placed', () => {
    expect(VOCAL_FX_MODE.dropout).toBe('band');
    expect(VOCAL_FX_SILENCES_BACKINGS.dropout).toBe(false);
    expect(RAP_EFFECTS).toContain('dropout');
    expect(SUGGESTED_EFFECTS).toContain('dropout');
    expect(VocalFxPlaceSchema.parse({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1, effect: 'dropout', reason: 'r' }).effect).toBe('dropout');
  });

  it('parses with no output: it has no audio of its own', () => {
    expect(AIArtifactSchema.safeParse(bandFx()).success).toBe(true);
  });

  it('is refused with an output, or with any preview', () => {
    expect(AIArtifactSchema.safeParse(bandFx({ output: { uri: 'vocal-take:x.ogg', sha256: 'c'.repeat(64) } })).success).toBe(false);
    for (const extra of [{ previewSha256: 'c'.repeat(64) }, { previewEndSec: 4 }, { previewStartSec: 2, previewEndSec: 4 }, { previewWithoutSha256: 'c'.repeat(64) }]) {
      const v = { ...bandFx().vocalFx, ...extra };
      expect(AIArtifactSchema.safeParse(bandFx({ vocalFx: v })).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('only a band effect may lack its output: a patch or a take without one is refused', () => {
    const patch = bandFx({ vocalFx: { effect: 'delayThrow', mode: 'add', startSec: 1, endSec: 2, words: 'home', reason: 'r' } });
    expect(AIArtifactSchema.safeParse(patch).success).toBe(false);
    expect(AIArtifactSchema.safeParse({ ...patch, output: { uri: 'vocal-take:x.ogg', sha256: 'c'.repeat(64) } }).success).toBe(true);
    const take = { id: 't', kind: 'soulx-vocal', modelId: 'soulx', modelVersion: '1', attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' } };
    expect(AIArtifactSchema.safeParse(take).success).toBe(false);
  });

  it('the mode must match: a dropout is never replace or add, and no other effect is band', () => {
    expect(AIArtifactSchema.safeParse(bandFx({ vocalFx: { ...bandFx().vocalFx, mode: 'add' }, output: { uri: 'vocal-take:x.ogg', sha256: 'c'.repeat(64) } })).success).toBe(false);
    expect(AIArtifactSchema.safeParse(bandFx({ vocalFx: { ...bandFx().vocalFx, effect: 'echo' } })).success).toBe(false);
  });

  it('artifactOutput gives an artifact its audio, and throws naming one with none', () => {
    const withAudio = AIArtifactSchema.parse({ ...bandFx({ vocalFx: { effect: 'echo', mode: 'add', startSec: 1, endSec: 2, words: 'home', reason: 'r' } }), output: { uri: 'vocal-take:x.ogg', sha256: 'c'.repeat(64) } });
    expect(artifactOutput(withAudio).sha256).toBe('c'.repeat(64));
    expect(() => artifactOutput(AIArtifactSchema.parse(bandFx()))).toThrow(/vocal-fx:verse1:dropout:bbbbbbbb-2506.*no audio/u);
  });
});

describe('the vocal lanes a dropout leaves playing (isVocalLane)', () => {
  const userTrack = (name: string, group: string) =>
    ({ id: `u-${name}`, kind: 'user-audio', modelId: 'upload', modelVersion: '1', output: { uri: 'vocal-take:x.ogg', sha256: 'c'.repeat(64) }, attachedTo: { scope: 'track', instrument: name, group, startSec: 0, bpm: BPM } }) as unknown as AIArtifact;
  const s = { aiArtifacts: [userTrack('My vox', 'vocals'), userTrack('My keys', 'keys')] };
  it('the lead, its wet lanes, the backings, the rap, the AI vocal layers and uploaded vocals are vocal', () => {
    for (const lane of ['Vocal', 'Vocal wet', 'Vocal wet+chorus', 'Backing vocals 1', 'Backing vocals 2 wet', 'Rap', 'ACE Rap', 'AI Backing Vocals', 'AI Ad-libs 2', 'ACE Backing Vocals', 'My vox']) {
      expect(isVocalLane(s, lane), lane).toBe(true);
    }
  });
  it('the band is not: drums, tonal lanes, AI instrument layers, uploaded instruments, transitions', () => {
    for (const lane of ['Drums', 'Bass', 'Keys', 'Synths 2', 'AI Guitar', 'ACE Strings', 'My keys', 'Sample Transitions FX', 'fxLowImpact']) {
      expect(isVocalLane(s, lane), lane).toBe(false);
    }
  });
});

describe('dropout rules', () => {
  it(`fits the last word of the section's last line, ending at least ${DROPOUT_GAP_BEATS} beat before the chorus`, () => {
    expect(DROPOUT_GAP_BEATS).toBe(0.5);
    const lines = linesOf(song());
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1 }), lines, BPM)).toEqual([]);
    // exactly half a beat: "home" written to beat 7, sung on to 7.5
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1 }), linesOf(song({ home: 2 })), BPM)).toEqual([]);
  });

  it('a word ending under half a beat before the chorus is a rule of taste', () => {
    const lines = linesOf(song({ home: 2.6 }));
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1 }), lines, BPM)).toEqual([{ hard: false, why: expect.stringMatching(/half a beat before .*0\.4 beats/u) }]);
  });

  it('another word than the last before the next section is a rule of taste, naming the last word', () => {
    const lines = linesOf(song());
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0 }), lines, BPM)).toEqual([{ hard: false, why: expect.stringMatching(/last word before the next section \("home"\)/u) }]);
    expect(melodyRules(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1 }), lines, BPM)[0]).toEqual({ hard: false, why: expect.stringMatching(/"home"/u) });
  });

  it('before a section that is not a chorus is a rule of taste', () => {
    const lines = linesOf(song({ next: 'bridge1' }));
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1 }), lines, BPM)).toEqual([{ hard: false, why: expect.stringMatching(/before a chorus/u) }]);
  });

  it('is refused in the song\'s last section (it runs to the next section\'s start) and off a whole word', () => {
    const lines = linesOf(song());
    expect(melodyRules(cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0 }), lines, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/last section/u) }]);
  });

  it('on the rap: the rap line ending later is the last; a rap word past the section end is refused', () => {
    // the rap's "night" (3.3-3.5 s, beats 6.6-7, its end padded to 7.3) ends after the lead's "home" (sung to beat 7)
    const words: RapWord[] = [
      { text: 'Got', startSec: 2.02, endSec: 2.1, line: 0 },
      { text: 'night', startSec: 3.3, endSec: 3.5, line: 0 },
    ];
    const lines = linesOf(song({ rapWords: words }));
    expect(melodyRules(cand({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, rap: true }), lines, BPM)).toEqual([]);
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1 }), lines, BPM)).toEqual([{ hard: false, why: expect.stringMatching(/\("night"\)/u) }]);
    const late = linesOf(song({ rapWords: [...words, { text: 'gone', startSec: 4.1, endSec: 4.3, line: 1 }] }));
    expect(melodyRules(cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0, rap: true }), late, BPM)).toEqual([{ hard: true, why: expect.stringMatching(/starts after its section ends/u) }]);
  });
});

describe('a dropout too short for its fade back in', () => {
  it(`is refused (hard) when its span is under the ${DROPOUT_FADE_SEC} s fade plus one engine block (128 frames at 44.1 kHz)`, () => {
    expect(ENGINE_BLOCK_SEC).toBeCloseTo(128 / 44100, 12);
    // a rapped word starting 5 ms before the chorus: inside its section, but no room to fade back in
    const lines = linesOf(song({ rapWords: [{ text: 'go', startSec: 3.995, endSec: 4.2, line: 0 }] }));
    expect(melodyRules(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, rap: true }), lines, BPM)).toEqual([
      { hard: true, why: expect.stringMatching(/at least 0\.013 s.*0\.005 s/u) },
    ]);
    // 12.9 ms is enough
    const ok = linesOf(song({ rapWords: [{ text: 'go', startSec: 4 - DROPOUT_FADE_SEC - ENGINE_BLOCK_SEC, endSec: 4.2, line: 0 }] }));
    expect(melodyRules(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, rap: true }), ok, BPM).filter((r) => r.hard)).toEqual([]);
  });
});

describe('dropout span, extent and clashes', () => {
  const lines = linesOf(song());
  const drop = cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1 });

  it(`runs from the word's sung onset (the take's delay in) to the next section's start; fades ${DROPOUT_FADE_SEC} s`, () => {
    expect(DROPOUT_FADE_SEC).toBe(0.01);
    const [a, b] = dropoutSpanSec(drop, lines, BPM);
    expect(a).toBeCloseTo(2.5 + 0.006, 9);
    expect(b).toBeCloseTo(4, 9);
    expect(extent(drop, lines, BPM)).toEqual([5, 8]);
  });

  it('a rap word starts on its aligned start (no take delay)', () => {
    const rl = linesOf(song({ rapWords: [{ text: 'night', startSec: 3.0, endSec: 3.2, line: 0 }] }));
    expect(dropoutSpanSec(cand({ segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, rap: true }), rl, BPM)[0]).toBeCloseTo(3.0, 9);
  });

  it('never clashes with a vocal effect (it is on the band), but two dropouts that overlap do', () => {
    const swell = cand({ segment: 'chorus1', line: 0, firstNote: 0, lastNote: 0, effect: 'reverseSwell' });
    const throwOn = cand({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1, effect: 'delayThrow' });
    expect(clashWith(drop, [swell, throwOn], lines, BPM)).toBeUndefined();
    expect(clashWith(swell, [drop], lines, BPM)).toBeUndefined();
    const earlier = cand({ segment: 'verse1', line: 1, firstNote: 0, lastNote: 0 });
    expect(clashWith(earlier, [drop], lines, BPM)).toBe(drop);
  });

  it('is found again on its word from its startSec', () => {
    const m = fixedMoment({ id: 'x', segment: 'verse1', rap: false, effect: 'dropout', words: 'home', startSec: 2.506 }, lines, BPM);
    expect(m).toMatchObject({ id: 'x', line: 1, firstNote: 1, lastNote: 1, effect: 'dropout' });
  });
});
