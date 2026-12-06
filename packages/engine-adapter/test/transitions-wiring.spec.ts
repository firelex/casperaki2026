// docs/54p hardening — pin the end-to-end `toEngineFixture` behaviour
// around fills pass-through + TransitionSample lowering. The unit-level
// behaviour of resolveTransitionRow / computeTransitionTiming /
// buildTransitionAssets lives in transitions.spec.ts; this file pins
// the integration: brain → adapter → emitted envelope + inst files.

import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { loadValidatedCatalog } from '@casperaki/arrangement';

import { toEngineFixture } from '../src/index.js';

const PARAMS = Object.freeze({
  genre: 'brightPop',
  key: 'C',
  bpm: 120,
  seed: 'brightPop-vertical-slice',
});
const HASH = 'cafef00d'.repeat(8);

// Four-bar segment template. Just enough chords to keep the engine
// envelope's structure schema happy.
const FOUR_BAR_CHORDS: string[][] = [
  ['C', 'C', 'C', 'C'],
  ['Dm', 'Dm', 'Dm', 'Dm'],
  ['A#9', 'A#9', 'A#9', 'A#9'],
  ['C', 'C', 'C', 'C'],
];

// Drum-active bar (kick + snare). Mirrors makeBrainSong() in
// to-engine-fixture.spec.ts so the engine treats Drums as active for
// the segment — which is what enables the fills.Drums lowering path.
const DRUM_BAR = {
  notes: {
    '0.0': [{ type: 'note', note: 36, duration: 0.25 }],
    '1.0': [{ type: 'note', note: 38, duration: 0.25 }],
    '2.0': [{ type: 'note', note: 36, duration: 0.25 }],
    '3.0': [{ type: 'note', note: 38, duration: 0.25 }],
  },
};

function makeSongWithFills(): Song {
  return {
    schemaVersion: '1.0.0',
    key: 'C', bpm: 120, genre: 'brightPop',
    songStructure: [
      { name: 'chorus1', bars: FOUR_BAR_CHORDS.map((chords) => ({ chords })) },
    ],
    arrangement: {
      chorus1: {
        instruments: { Drums: true },
        overrides: { Drums: { bars: [DRUM_BAR] } },
        fills: {
          Drums: {
            reset: false,
            patterns: {
              patternEndOfSegment: {
                clap: '00000000 00000000 00000000 x0x0x0x0',
              },
            },
          },
        },
        mutes: {},
        signalProcessors: {},
        transitions: {},
      },
    },
    instrumentDefinitions: [],
    aiArtifacts: [],
  } as unknown as Song;
}

function makeSongWithRepeatedTransitionTag(): Song {
  // Same `fxTonalReverse` tag emitted on TWO segments. The pre-54p / pre-
  // unique-naming adapter would have produced two insts with the same
  // `name` field, triggering the engine routing collision documented in
  // docs/54p §"Engine routing collision".
  return {
    schemaVersion: '1.0.0',
    key: 'C', bpm: 120, genre: 'brightPop',
    songStructure: [
      { name: 'intro',  bars: FOUR_BAR_CHORDS.map((chords) => ({ chords })) },
      { name: 'verse1', bars: FOUR_BAR_CHORDS.map((chords) => ({ chords })) },
    ],
    arrangement: {
      intro: {
        instruments: { Drums: true },
        overrides: { Drums: { bars: [DRUM_BAR] } },
        fills: {}, mutes: {}, signalProcessors: {},
        transitions: {
          fxTonalReverse: { type: 'fxTonalReverse', placement: 'endOfSegment' },
        },
      },
      verse1: {
        instruments: { Drums: true },
        overrides: { Drums: { bars: [DRUM_BAR] } },
        fills: {}, mutes: {}, signalProcessors: {},
        transitions: {
          fxTonalReverse: { type: 'fxTonalReverse', placement: 'endOfSegment' },
          cymbalsCrashHit: { type: 'cymbalsCrashHit', placement: 'beginningOfSegment' },
        },
      },
    },
    instrumentDefinitions: [],
    aiArtifacts: [],
  } as unknown as Song;
}

interface EmittedEnvelope {
  arrangement: Record<string, {
    instruments: Record<string, boolean>;
    fills: Record<string, unknown>;
    transitions: Record<string, unknown>;
  }>;
}
interface EmittedInst {
  filename: string;
  json: {
    id: number;
    name: string;
    type: string;
    lowLevelType?: string;
    details?: { duration?: number; climax?: number; bpm?: number };
  };
}

describe('toEngineFixture — fills pass-through (docs/54o + 54p hardening)', () => {
  it('passes the brain `fills.Drums` block through verbatim', () => {
    const fixture = toEngineFixture(makeSongWithFills(), {
      brainHash: HASH,
      generatorParams: PARAMS,
    });
    const env = fixture.songJson as EmittedEnvelope;
    const fills = env.arrangement.chorus1.fills as Record<string, unknown>;
    expect(Object.keys(fills)).toEqual(['Drums']);
    const drums = fills.Drums as {
      reset: boolean;
      patterns: { patternEndOfSegment: { clap: string } };
    };
    expect(drums.reset).toBe(false);
    expect(drums.patterns.patternEndOfSegment.clap).toBe(
      '00000000 00000000 00000000 x0x0x0x0',
    );
  });

  it('emits empty `fills: {}` when brain has no fills', () => {
    // Use the existing one-segment Drums-only template (no fills set).
    const song = makeSongWithFills();
    (song.arrangement as Record<string, { fills: Record<string, unknown> }>).chorus1.fills = {};
    const fixture = toEngineFixture(song, { brainHash: HASH, generatorParams: PARAMS });
    const env = fixture.songJson as EmittedEnvelope;
    expect(env.arrangement.chorus1.fills).toEqual({});
  });
});

describe('toEngineFixture — transitions wiring (docs/54p)', () => {
  const catalog = loadValidatedCatalog();
  // Every sample 2.5 s long, with no climax in the library (the legacy default applies).
  const probe = () => ({ durationSeconds: 2.5, climaxSeconds: null });

  it('emits NO transition inst-N.json when transitionCatalog is omitted', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      // intentionally NOT passing transitionCatalog
    });
    const transitionInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionSample');
    expect(transitionInsts).toEqual([]);
    const env = fixture.songJson as EmittedEnvelope;
    expect(env.arrangement.intro.transitions).toEqual({});
    expect(env.arrangement.verse1.transitions).toEqual({});
  });

  it('emits NO transition inst-N.json when getTransitionSampleDetails is omitted', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      // intentionally NOT passing getTransitionSampleDetails
    });
    const transitionInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionSample');
    expect(transitionInsts).toEqual([]);
  });

  it('emits a transition diagnostic with action="dropped" when probe is missing', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
    });
    const drop = fixture.diagnostics.find(
      (d) => d.path === 'arrangement.transitions' && d.action === 'dropped'
    );
    expect(drop).toBeDefined();
    expect(drop!.message).toMatch(/3 transition tag\(s\)/);
    expect(drop!.message).toMatch(/getTransitionSampleDetails/);
  });

  it('emits unique inst names for the same tag across multiple segments', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      getTransitionSampleDetails: probe,
    });
    const transitionInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionSample');
    expect(transitionInsts.length).toBe(3);
    // Three distinct names: one per (tag, segment) pair.
    const names = transitionInsts.map((i) => i.json.name).sort();
    expect(names).toEqual([
      'cymbalsCrashHit__verse1',
      'fxTonalReverse__intro',
      'fxTonalReverse__verse1',
    ]);
    // Three distinct playsample ids.
    const ids = new Set(transitionInsts.map((i) => i.json.id));
    expect(ids.size).toBe(3);
  });

  it('arrangement.<seg>.transitions key matches inst.json.name for every emitted inst (engine routing contract)', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      getTransitionSampleDetails: probe,
    });
    const env = fixture.songJson as EmittedEnvelope;
    const transitionInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionSample');
    // Recover (segment, name) by walking arrangement.transitions for each seg.
    const arrangementPairs: Array<{ seg: string; name: string }> = [];
    for (const [seg, arrAny] of Object.entries(env.arrangement)) {
      for (const name of Object.keys(arrAny.transitions)) {
        arrangementPairs.push({ seg, name });
      }
    }
    expect(arrangementPairs.length).toBe(transitionInsts.length);
    for (const inst of transitionInsts) {
      const expectedSeg = inst.json.name.split('__')[1];
      const pair = arrangementPairs.find((p) => p.name === inst.json.name);
      expect(pair, `inst.name ${inst.json.name} should appear in arrangement`).toBeDefined();
      expect(pair!.seg).toBe(expectedSeg);
    }
  });

  it('flags the activated transition in the per-segment instruments map (engine isInstrumentInSegment requires this)', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      getTransitionSampleDetails: probe,
    });
    const env = fixture.songJson as EmittedEnvelope;
    expect(env.arrangement.intro.instruments['fxTonalReverse__intro']).toBe(true);
    expect(env.arrangement.verse1.instruments['fxTonalReverse__verse1']).toBe(true);
    expect(env.arrangement.verse1.instruments['cymbalsCrashHit__verse1']).toBe(true);
    // Cross-segment flags should NOT be set (this is the routing-collision
    // contract — the engine's dispatch would otherwise try to fire the
    // intro inst on verse1).
    expect(env.arrangement.verse1.instruments['fxTonalReverse__intro']).toBeUndefined();
    expect(env.arrangement.intro.instruments['fxTonalReverse__verse1']).toBeUndefined();
  });

  it('emits the lowered-transitions diagnostic with by-tag + by-source counts', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      getTransitionSampleDetails: probe,
    });
    const ok = fixture.diagnostics.find(
      (d) => d.path === 'arrangement.transitions' && d.action === 'normalized'
    );
    expect(ok).toBeDefined();
    expect(ok!.message).toMatch(/Lowered 3 transitionSample inst\(s\) across 2 segment\(s\)/);
    expect(ok!.message).toMatch(/fxTonalReverse=2/);
    expect(ok!.message).toMatch(/cymbalsCrashHit=1/);
    expect(ok!.message).toMatch(/Catalog source:/);
  });

  it('transition playsample ids start at the documented base (40000) and increment per inst', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      getTransitionSampleDetails: probe,
    });
    const transitionInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionSample')
      .sort((a, b) => a.json.id - b.json.id);
    expect(transitionInsts[0]!.json.id).toBe(40000);
    expect(transitionInsts[1]!.json.id).toBe(40001);
    expect(transitionInsts[2]!.json.id).toBe(40002);
  });

  it('respects a custom transitionPlaysampleIdBase', () => {
    const fixture = toEngineFixture(makeSongWithRepeatedTransitionTag(), {
      brainHash: HASH, generatorParams: PARAMS,
      transitionCatalog: catalog,
      getTransitionSampleDetails: probe,
      transitionPlaysampleIdBase: 99000,
    });
    const transitionInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionSample')
      .sort((a, b) => a.json.id - b.json.id);
    expect(transitionInsts.map((i) => i.json.id)).toEqual([99000, 99001, 99002]);
  });
});

describe('toEngineFixture — edmSnareDrumRoll TransitionPattern wiring (docs/54n)', () => {
  const catalog = loadValidatedCatalog();
  const probe = () => ({ durationSeconds: 2.5, climaxSeconds: null });

  // Brain output: a bridge segment whose edmSnareDrumRoll entry carries the
  // generated grid + lengthInBars (see arrangement-polish/edm-snare-roll.ts).
  function makeSongWithSnareRoll(): Song {
    return {
      schemaVersion: '1.0.0',
      key: 'C', bpm: 128, genre: 'edm',
      songStructure: [
        { name: 'bridge1', bars: FOUR_BAR_CHORDS.map((chords) => ({ chords })) },
      ],
      arrangement: {
        bridge1: {
          instruments: { Drums: true },
          overrides: { Drums: { bars: [DRUM_BAR] } },
          fills: {}, mutes: {}, signalProcessors: {},
          transitions: {
            edmSnareDrumRoll: {
              type: 'edmSnareDrumRoll',
              placement: 'endOfSegment',
              pattern: {
                snareDrum1: 'x0x0x0x0 x0x0x0x0 xxxxxxxx xxxxxxxx',
                snareDrum2: 'x00x00x0 x00x00x0 x00x00x0 x00x00x0',
              },
              lengthInBars: 1,
            },
          },
        },
      },
      instrumentDefinitions: [],
      aiArtifacts: [],
    } as unknown as Song;
  }

  it('emits a transitionPattern inst with two snare samples', () => {
    const fixture = toEngineFixture(makeSongWithSnareRoll(), {
      brainHash: HASH, generatorParams: { ...PARAMS, genre: 'edm', bpm: 128 },
      transitionCatalog: catalog, getTransitionSampleDetails: probe,
    });
    const patternInsts = (fixture.instruments as EmittedInst[])
      .filter((i) => i.json.type === 'transitionPattern');
    expect(patternInsts.length).toBe(1);
    const inst = patternInsts[0]!.json as unknown as {
      name: string; lowLevelType: string; sampleOrVst: string;
      samples: Array<{ note: string; id: number }>;
    };
    expect(inst.name).toBe('edmSnareDrumRoll__bridge1');
    expect(inst.lowLevelType).toBe('snareDrumsElectronic');
    expect(inst.sampleOrVst).toBe('twoSamples');
    expect(inst.samples).toHaveLength(2);
    expect(inst.samples.map((s) => s.note)).toEqual(['C1', 'G1']);
  });

  it('routes the pattern block by id (block.id === inst.id) and carries the grid', () => {
    const fixture = toEngineFixture(makeSongWithSnareRoll(), {
      brainHash: HASH, generatorParams: { ...PARAMS, genre: 'edm', bpm: 128 },
      transitionCatalog: catalog, getTransitionSampleDetails: probe,
    });
    const inst = (fixture.instruments as EmittedInst[])
      .find((i) => i.json.type === 'transitionPattern')!.json;
    const env = fixture.songJson as EmittedEnvelope;
    const block = env.arrangement.bridge1!.transitions['edmSnareDrumRoll__bridge1'] as {
      id: number; sequenceStartPosition: number;
      config: { details: { pattern: Record<string, string>; lengthInBars: number } };
    };
    expect(block).toBeDefined();
    expect(block.id).toBe(inst.id);
    expect(block.config.details.lengthInBars).toBe(1);
    expect(block.config.details.pattern.snareDrum1).toBeDefined();
    // 1-bar roll @128bpm on a 4-bar segment: segDur=7.5s, segEnd_32=128,
    // start = 128 - 1*32 = 96.
    expect(block.sequenceStartPosition).toBe(96);
    // Engine isInstrumentInSegment requires the activation flag.
    expect(env.arrangement.bridge1!.instruments['edmSnareDrumRoll__bridge1']).toBe(true);
  });

  // Owner 2026-12-06: the snares are picked when the song is written and stored in it; an edit never changes them.
  const rollWith = (sounds: Record<string, string>): Song => {
    const song = makeSongWithSnareRoll();
    const t = song.arrangement['bridge1']!.transitions as Record<string, Record<string, unknown>>;
    t['edmSnareDrumRoll'] = { ...t['edmSnareDrumRoll'], ...sounds };
    return song;
  };
  const samplesOf = (song: Song, brainHash: string) => {
    const fixture = toEngineFixture(song, { brainHash, generatorParams: { ...PARAMS, genre: 'edm', bpm: 128 }, transitionCatalog: catalog, getTransitionSampleDetails: probe });
    const inst = (fixture.instruments as EmittedInst[]).find((i) => i.json.type === 'transitionPattern')!.json as unknown as { samples: Array<{ catalogId: string }> };
    return inst.samples.map((x) => x.catalogId);
  };
  const snares = catalog.entries.filter((e) => e.lowLevel === 'snareDrumsElectronic').map((e) => e.id);

  it('plays the stored snares, whatever the song hash', () => {
    const song = rollWith({ soundId: snares[3]!, soundId2: snares[7]! });
    expect(samplesOf(song, HASH)).toEqual([snares[3], snares[7]]);
    expect(samplesOf(song, 'f'.repeat(HASH.length))).toEqual([snares[3], snares[7]]);
  });

  it('a snare the user chose (soundId alone) plays on both channels', () => {
    expect(samplesOf(rollWith({ soundId: snares[5]! }), HASH)).toEqual([snares[5], snares[5]]);
  });

  it('a stored sound that is not an electronic snare is an error', () => {
    const riser = catalog.entries.find((e) => e.lowLevel === 'fxUplifter')!.id;
    expect(() => samplesOf(rollWith({ soundId: riser }), HASH)).toThrow(/not a snareDrumsElectronic/);
  });
});

describe('toEngineFixture — transition climax from the sound library', () => {
  const catalog = loadValidatedCatalog();
  // A tonal reverse in a 4-bar intro at 110 bpm (8.727 s): it starts so that
  // its climax (where it peaks) lands on the end of the segment.
  function introWithTonalReverse(): Song {
    return {
      schemaVersion: '1.0.0',
      key: 'C', bpm: 110, genre: 'brightPop',
      songStructure: [{ name: 'intro', bars: FOUR_BAR_CHORDS.map((chords) => ({ chords })) }],
      arrangement: {
        intro: {
          instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {},
          transitions: { fxTonalReverse: { type: 'fxTonalReverse', placement: 'beginningOfSegment' } },
        },
      },
      instrumentDefinitions: [],
      aiArtifacts: [],
    } as unknown as Song;
  }
  const blockOf = (climaxSeconds: number | null) => {
    const fixture = toEngineFixture(introWithTonalReverse(), {
      brainHash: HASH, generatorParams: { ...PARAMS, bpm: 110 },
      transitionCatalog: catalog, getTransitionSampleDetails: () => ({ durationSeconds: 9.25, climaxSeconds }),
    });
    const env = fixture.songJson as EmittedEnvelope;
    const [block] = Object.values(env.arrangement.intro!.transitions) as { sequenceStartPosition: number; sequenceStartPositionOffsetInSeconds: number }[];
    return block!;
  };
  const startSec = (b: { sequenceStartPosition: number; sequenceStartPositionOffsetInSeconds: number }) => (b.sequenceStartPosition / 8) * (60 / 110) + b.sequenceStartPositionOffsetInSeconds;

  it('starts the sample its climax before the end of the segment', () => {
    expect(startSec(blockOf(5.316))).toBeCloseTo(4 * 4 * (60 / 110) - 5.316, 3);
  });
  it('uses the whole sample when the library has no climax (legacy default)', () => {
    expect(startSec(blockOf(null))).toBeCloseTo(4 * 4 * (60 / 110) - 9.25, 3);
  });
});

describe('toEngineFixture — a transition inside a long section (atBar; owner 2026-12-06: "we have a 16-bar bridge we should have a transition in the middle")', () => {
  const catalog = loadValidatedCatalog();
  const BPM = 128;
  const bar32 = 32;
  // A 16-bar EDM bridge (a drop): its own crash at bar 1, and a run-up into bar 9 with a crash there.
  function longBridge(transitions: Record<string, unknown>): Song {
    return {
      schemaVersion: '1.0.0',
      key: 'C', bpm: BPM, genre: 'edm',
      songStructure: [{ name: 'bridge2', bars: Array.from({ length: 16 }, (_, i) => ({ chords: FOUR_BAR_CHORDS[i % 4]! })) }],
      arrangement: {
        bridge2: { instruments: { Drums: true }, overrides: { Drums: { bars: Array.from({ length: 16 }, () => DRUM_BAR) } }, fills: {}, mutes: {}, signalProcessors: {}, transitions },
      },
      instrumentDefinitions: [],
      aiArtifacts: [],
    } as unknown as Song;
  }
  const fixtureOf = (song: Song) => toEngineFixture(song, {
    brainHash: HASH, generatorParams: { ...PARAMS, genre: 'edm', bpm: BPM },
    transitionCatalog: catalog, getTransitionSampleDetails: () => ({ durationSeconds: 2, climaxSeconds: 1 }),
  });
  const blocks = (song: Song) => (fixtureOf(song).songJson as EmittedEnvelope).arrangement.bridge2!.transitions as Record<string, { sequenceStartPosition: number; sequenceStartPositionOffsetInSeconds?: number; attackDuration?: number }>;
  const secOf32 = (p: number) => (p / 8) * (60 / BPM);

  it('a hit at atBar starts on that bar (its climax there); a second one of a type keys as "<type>@<bar>"', () => {
    const b = blocks(longBridge({
      cymbalsCrashHit: { type: 'cymbalsCrashHit', placement: 'beginningOfSegment' },
      'cymbalsCrashHit@9': { type: 'cymbalsCrashHit', placement: 'beginningOfSegment', atBar: 9 },
    }));
    const at = (k: string) => secOf32(b[k]!.sequenceStartPosition) + (b[k]!.sequenceStartPositionOffsetInSeconds ?? 0);
    expect(at('cymbalsCrashHit__bridge2')).toBeCloseTo(-1, 3);
    expect(at('cymbalsCrashHit@9__bridge2')).toBeCloseTo(8 * 4 * (60 / BPM) - 1, 3);
  });

  it('a riser, a noise rise and a snare roll with atBar end where that bar starts', () => {
    const b = blocks(longBridge({
      fxUplifter: { type: 'fxUplifter', placement: 'endOfSegment', atBar: 9 },
      fxNoiseRise: { type: 'fxNoiseRise', placement: 'endOfSegment', atBar: 9 },
      edmSnareDrumRoll: { type: 'edmSnareDrumRoll', placement: 'endOfSegment', pattern: { snareDrum1: 'x0x0x0x0x0x0x0x0x0x0x0x0x0x0x0x0' }, lengthInBars: 1, atBar: 9 },
    }));
    const bar9 = 8 * 4 * (60 / BPM);
    expect(secOf32(b['fxUplifter__bridge2']!.sequenceStartPosition) + b['fxUplifter__bridge2']!.sequenceStartPositionOffsetInSeconds!).toBeCloseTo(bar9 - 1, 3);
    expect(secOf32(b['fxNoiseRise']!.sequenceStartPosition) + b['fxNoiseRise']!.attackDuration!).toBeCloseTo(bar9, 3);
    expect(b['edmSnareDrumRoll__bridge2']!.sequenceStartPosition).toBe(7 * bar32);
  });

  it('refuses an atBar outside the section and a second key without its type', () => {
    expect(() => fixtureOf(longBridge({ fxUplifter: { type: 'fxUplifter', placement: 'endOfSegment', atBar: 17 } }))).toThrow(/atBar/);
    expect(() => fixtureOf(longBridge({ 'cymbalsCrashHit@9': { placement: 'beginningOfSegment', atBar: 9 } }))).toThrow(/type/);
  });
});
