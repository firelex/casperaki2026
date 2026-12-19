// The engine fixture of a 3/4 or 6/8 song (task 11 of docs/superpowers/plans/2026-12-19-three-four-six-eight): the
// envelope names the metre (only for 3/4 and 6/8, so 4/4 fixtures stay as they were), bars last 3 beats in every
// length the adapter works out, drum grids have 24 (legacy) or 144 (fine) steps a bar, and transition positions count
// 8 units a beat (24 a 3-beat bar).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { freshGenerateParams, loadValidatedCatalog, orchestrate } from '@casperaki/arrangement';
import type { Song, TimeSignature } from '@casperaki/song-schema';

import { collectStrumPoolEntries } from '../src/guitars.js';
import { sectionDrumStepsPerBar, toEngineFixture } from '../src/index.js';
import { computeSignalProcessor } from '../src/signal-processors.js';
import { buildNoiseRiseBlock, computeSnareRollTiming, computeTransitionTiming } from '../src/transitions.js';

const metreSong = (name: string): Song =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../song-schema/test/fixtures/metre/${name}.json`, import.meta.url)), 'utf8')) as Song;

const HASH = 'abcd1234'.repeat(8);
const OPTS = { brainHash: HASH, generatorParams: { genre: 'ballad', key: 'C', bpm: 96, seed: 'metre' } };

type Env = {
  timeSignature?: string;
  structure: Array<{ segment: string; bars: Array<{ chords: string[] }> }>;
  arrangement: Record<string, {
    overrides: Record<string, { pattern?: Record<string, string>; stepsPerBar?: number }>;
    signalProcessors: Record<string, { lowPassFilter?: Array<{ pointIn32ndNotes: number; pointInSeconds: number }>; volume?: Array<{ pointIn32ndNotes: number; pointInSeconds: number }> }>;
    transitions: Record<string, Record<string, unknown>>;
    fills: Record<string, { patterns?: Record<string, Record<string, string>> }>;
  }>;
};
const envOf = (s: Song, extra: Record<string, unknown> = {}) => toEngineFixture(s, { ...OPTS, ...extra }).songJson as Env;

/** The positions of 'x' in a step grid. */
const hits = (grid: string) => [...grid].flatMap((c, i) => (c === 'x' ? [i] : []));

describe('the envelope names the metre', () => {
  it('the waltz fixture\'s engine JSON has timeSignature "3/4", the jig "6/8"; a 4/4 song has no timeSignature key', () => {
    expect(envOf(metreSong('waltz-3-4')).timeSignature).toBe('3/4');
    expect(envOf(metreSong('jig-6-8')).timeSignature).toBe('6/8');
    expect('timeSignature' in envOf(metreSong('ballad-4-4'))).toBe(false);
  });

  it('carries one chord a pulse: 3 a bar in the waltz, 2 in the jig', () => {
    for (const seg of envOf(metreSong('waltz-3-4')).structure) for (const bar of seg.bars) expect(bar.chords).toHaveLength(3);
    for (const seg of envOf(metreSong('jig-6-8')).structure) for (const bar of seg.bars) expect(bar.chords).toHaveLength(2);
  });
});

describe('drum patterns of 24 or 144 steps a bar', () => {
  it('the waltz drums: 24 steps a bar (8 a beat), kick on step 0, snare on 8 and 16 of every bar', () => {
    const drums = envOf(metreSong('waltz-3-4')).arrangement.verse1!.overrides.Drums!;
    expect(drums.stepsPerBar).toBe(24);
    const kick = drums.pattern!.bassDrum1!;
    expect(kick).toHaveLength(4 * 24);
    expect(hits(kick)).toEqual([0, 24, 48, 72]);
    expect(hits(drums.pattern!.snareDrum1!)).toEqual([8, 16, 32, 40, 56, 64, 80, 88]);
  });

  it('the jig drums: the backbeat at beat 1.5 is step 12 of 24', () => {
    const drums = envOf(metreSong('jig-6-8')).arrangement.verse1!.overrides.Drums!;
    expect(drums.stepsPerBar).toBe(24);
    expect(hits(drums.pattern!.snareDrum1!).slice(0, 2)).toEqual([12, 36]);
  });

  it('a triplet hit puts a 3/4 section on the fine grid: 144 steps a bar, beat 1/3 is step 16', () => {
    const s = metreSong('waltz-3-4');
    const bars = s.arrangement.verse1!.overrides.Drums!.bars as Array<{ notes: Record<string, unknown[]> }>;
    bars[0]!.notes['0.333333333'] = [{ type: 'note', note: 51 }];
    expect(sectionDrumStepsPerBar('3/4', bars as never)).toBe(144);
    const drums = envOf(s).arrangement.verse1!.overrides.Drums!;
    expect(drums.stepsPerBar).toBe(144);
    expect(drums.pattern!.bassDrum1).toHaveLength(4 * 144);
    expect(hits(drums.pattern!.bassDrum1!)).toEqual([0, 144, 288, 432]);
    expect(hits(drums.pattern!.ride!)).toEqual([16]);
  });

  it('a 4/4 section keeps the legacy 32 (no stepsPerBar written) and 192', () => {
    const one = (beat: string) => [{ notes: { [beat]: [{ type: 'note', note: 36 }] } }] as never;
    expect(sectionDrumStepsPerBar('4/4', one('0.0'))).toBe(32);
    expect(sectionDrumStepsPerBar('4/4', one('0.333333333'))).toBe(192);
    // The jig's drums read as a 4/4 song (no timeSignature): 32 steps a bar, the backbeat at 1.5 on step 12.
    const { timeSignature: _ts, ...common } = metreSong('jig-6-8') as Song & { timeSignature?: string };
    const four = envOf(common as Song).arrangement.verse1!.overrides.Drums!;
    expect(four.stepsPerBar).toBeUndefined();
    expect(four.pattern!.bassDrum1).toHaveLength(4 * 32);
    expect(hits(four.pattern!.snareDrum1!).slice(0, 2)).toEqual([12, 44]);
  });

  it('a generated 3/4 and 6/8 song: every drum pattern, fill and build roll is on 24 or 144 steps a bar', () => {
    const catalog = loadValidatedCatalog();
    const probe = () => ({ durationSeconds: 2.5, climaxSeconds: null });
    let fills = 0;
    for (const [genre, ts] of [['casperakiPop', '3/4'], ['ballad', '3/4'], ['schlager', '6/8'], ['edm', '6/8']] as const) {
      for (const seed of ['m-1', 'm-2']) {
        const song = orchestrate(freshGenerateParams({ genre, key: 'C', bpm: 120, seed, timeSignature: ts, allowAnyMetre: true }));
        const env = envOf(song, { transitionCatalog: catalog, getTransitionSampleDetails: probe });
        expect(env.timeSignature).toBe(ts);
        for (const seg of song.songStructure) {
          const ar = env.arrangement[seg.name]!;
          const drums = ar.overrides.Drums;
          if (drums?.pattern) {
            expect([24, 144]).toContain(drums.stepsPerBar);
            for (const grid of Object.values(drums.pattern)) expect(grid).toHaveLength(seg.bars.length * drums.stepsPerBar!);
          }
          for (const pattern of Object.values(ar.fills.Drums?.patterns ?? {})) {
            for (const grid of Object.values(pattern)) {
              fills++;
              expect(grid.replace(/ /g, '').length % 24, `${genre} ${seg.name} fill`).toBe(0);
              expect(grid.replace(/ /g, '').length).toBeLessThanOrEqual(seg.bars.length * 24);
            }
          }
          for (const block of Object.values(ar.transitions)) {
            const details = (block as { config?: { details?: { pattern: Record<string, string>; lengthInBars: number; stepsPerBar?: number } } }).config?.details;
            if (!details) continue;
            const spb = details.stepsPerBar ?? 24;
            expect([24, 144]).toContain(spb);
            for (const grid of Object.values(details.pattern)) expect(grid.replace(/ /g, '')).toHaveLength(details.lengthInBars * spb);
          }
        }
      }
    }
    expect(fills).toBeGreaterThan(0);
  });
});

describe('a 3-beat bar in every length the adapter works out', () => {
  it('the waltz verse (4 bars at 96 bpm) is 4 × 3 × 60/96 = 7.5 s and 96 units in its automation', () => {
    const s = metreSong('waltz-3-4');
    (s.arrangement.verse1 as { signalProcessors: Record<string, unknown> }).signalProcessors = {
      Drums: { type: 'fadeIn' },
      Bass: { type: 'lowPassFilter300' },
    };
    const sp = envOf(s).arrangement.verse1!.signalProcessors;
    expect(sp.Drums!.volume!.at(-1)).toMatchObject({ pointIn32ndNotes: 96, pointInSeconds: 4 * 3 * 60 / 96 });
    expect(sp.Bass!.lowPassFilter![1]).toMatchObject({ pointIn32ndNotes: 96, pointInSeconds: 7.5 });
    expect(sp.Bass!.lowPassFilter![2]!.pointIn32ndNotes).toBe(97);
    expect(sp.Bass!.lowPassFilter![2]!.pointInSeconds).toBeCloseTo(7.5 + 60 / 96 / 8, 12);
  });

  it('a 6/8 section of 2 bars at 120 bpm: 2 × 3 × 0.5 = 3 s, 48 units', () => {
    const b = computeSignalProcessor({ tag: 'lowPassFilterSweepUp', segmentLengthInBars: 2, tempo: 120, timeSignature: '6/8' })!;
    expect(b.lowPassFilter!.at(-1)).toMatchObject({ pointIn32ndNotes: 48, pointInSeconds: 3 });
  });

  it('the noise rise counts 24 units a bar and its 3-bar decay is 3 bars of 3 beats', () => {
    for (const segmentName of ['verse1', 'preChorus1', 'bridge1', 'chorus2', 'intro', 'break1', 'verse2']) {
      const b = buildNoiseRiseBlock({ segmentName, segmentBars: 4, tempo: 96, placement: 'endOfSegment', timeSignature: '3/4' });
      expect(b.sequenceStartPosition % 12).toBe(0);
      expect(b.sequenceStartPosition).toBeLessThanOrEqual(3 * 24);
      expect(b.attackDuration).toBeCloseTo(((4 - b.sequenceStartPosition / 24) * 3 * 60) / 96, 12);
      expect(b.decayDuration).toBeCloseTo(5.625, 12);
    }
  });

  it('a snare roll right-aligns on 24 units a bar: 1 bar at the end of the 7.5 s waltz verse starts at 96 - 24', () => {
    expect(computeSnareRollTiming({ segmentDurationSeconds: 7.5, tempo: 96, lengthInBars: 1, timeSignature: '3/4' }).sequenceStartPosition).toBe(72);
    const s = metreSong('waltz-3-4');
    (s.arrangement.verse1 as { transitions: Record<string, unknown> }).transitions = {
      edmSnareDrumRoll: { type: 'edmSnareDrumRoll', placement: 'endOfSegment', lengthInBars: 1, stepsPerBar: 144, pattern: { snareDrum1: 'x'.repeat(144) } },
    };
    const env = envOf(s, { transitionCatalog: loadValidatedCatalog(), getTransitionSampleDetails: () => ({ durationSeconds: 2.5, climaxSeconds: null }) });
    const block = env.arrangement.verse1!.transitions['edmSnareDrumRoll__verse1'] as { sequenceStartPosition: number; config: { details: { stepsPerBar: number } } };
    expect(block.sequenceStartPosition).toBe(72);
    expect(block.config.details.stepsPerBar).toBe(144);
  });

  it('a hit at bar 3 of a waltz section starts 2 bars of 24 units in', () => {
    const s = metreSong('waltz-3-4');
    (s.arrangement.verse1 as { transitions: Record<string, unknown> }).transitions = {
      cymbalsCrashHit: { type: 'cymbalsCrashHit', placement: 'beginningOfSegment', atBar: 3 },
    };
    const env = envOf(s, { transitionCatalog: loadValidatedCatalog(), getTransitionSampleDetails: () => ({ durationSeconds: 2.5, climaxSeconds: null }) });
    expect((env.arrangement.verse1!.transitions['cymbalsCrashHit__verse1'] as { sequenceStartPosition: number }).sequenceStartPosition).toBe(48);
  });

  it('the noise rise through toEngineFixture in 3/4: a 4-bar section starts on a whole bar (a multiple of 24 units)', () => {
    const s = metreSong('waltz-3-4');
    for (const seg of s.songStructure) {
      (s.arrangement[seg.name] as { transitions: Record<string, unknown> }).transitions = {
        fxNoiseRise: { type: 'fxNoiseRise', placement: 'endOfSegment' },
      };
    }
    const env = envOf(s);
    for (const seg of s.songStructure) {
      expect(seg.bars).toHaveLength(4);
      const b = env.arrangement[seg.name]!.transitions['fxNoiseRise'] as { sequenceStartPosition: number; attackDuration: number; decayDuration: number };
      expect(b.sequenceStartPosition % 24, seg.name).toBe(0);
      expect(b.sequenceStartPosition).toBeLessThanOrEqual(3 * 24);
      expect(b.attackDuration).toBeCloseTo(((4 - b.sequenceStartPosition / 24) * 3 * 60) / 96, 12);
      expect(b.decayDuration).toBeCloseTo((3 * 3 * 60) / 96, 12);
    }
  });

  it('6/8 transition timing through toEngineFixture: a crash at bar 3 is 48 units in, a 1-bar roll ending the 6 s jig verse starts at 72', () => {
    const s = metreSong('jig-6-8');
    expect(s.bpm).toBe(120);
    (s.arrangement.verse1 as { transitions: Record<string, unknown> }).transitions = {
      cymbalsCrashHit: { type: 'cymbalsCrashHit', placement: 'beginningOfSegment', atBar: 3 },
      edmSnareDrumRoll: { type: 'edmSnareDrumRoll', placement: 'endOfSegment', lengthInBars: 1, pattern: { snareDrum1: 'x'.repeat(24) } },
    };
    const env = envOf(s, { transitionCatalog: loadValidatedCatalog(), getTransitionSampleDetails: () => ({ durationSeconds: 2.5, climaxSeconds: null }) });
    const t = env.arrangement.verse1!.transitions;
    expect((t['cymbalsCrashHit__verse1'] as { sequenceStartPosition: number }).sequenceStartPosition).toBe(48);
    const roll = t['edmSnareDrumRoll__verse1'] as { sequenceStartPosition: number; config: { details: { stepsPerBar?: number; pattern: Record<string, string> } } };
    expect(roll.sequenceStartPosition).toBe(72);
    expect(roll.config.details.stepsPerBar).toBeUndefined();
    expect(roll.config.details.pattern.snareDrum1!.replace(/ /g, '')).toHaveLength(24);
  });

  it('a drum hit outside its 3-beat bar is an error naming the section, bar and beat; in 4/4 it is left out as before', () => {
    const s = metreSong('waltz-3-4');
    const drums = (s.arrangement.verse1 as { overrides: Record<string, { bars: Array<{ notes: Record<string, unknown[]> }> }> }).overrides.Drums!;
    drums.bars[1]!.notes['3.0'] = [{ type: 'note', note: 36 }];
    expect(() => envOf(s)).toThrow('drum hit outside its bar: section verse1, bar 2, beat 3 is not inside a 3/4 bar of 3 beats');
    // the waltz's drums as a 4/4 song (no timeSignature, four chords a bar): a hit at beat 4 is outside the bar and dropped
    const four = metreSong('waltz-3-4');
    delete (four as { timeSignature?: string }).timeSignature;
    for (const sec of four.songStructure) for (const bar of sec.bars) bar.chords = [...bar.chords, bar.chords.at(-1)!];
    const before = envOf(four).arrangement.verse1!.overrides.Drums!.pattern;
    expect(Object.keys(before ?? {}).length).toBeGreaterThan(0);
    const fourDrums = (four.arrangement.verse1 as { overrides: Record<string, { bars: Array<{ notes: Record<string, unknown[]> }> }> }).overrides.Drums!;
    fourDrums.bars[1]!.notes['4.0'] = [{ type: 'note', note: 36 }];
    expect(envOf(four).arrangement.verse1!.overrides.Drums!.pattern).toEqual(before);
  });

  it('tempo-matched percussion fills and build-ups are 4/4 audio: placing one in a 3/4 or 6/8 song throws', () => {
    for (const tag of ['percussionBreaksFills', 'percussionBreaksBuildups']) {
      for (const timeSignature of ['3/4', '6/8'] as TimeSignature[]) {
        expect(() =>
          computeTransitionTiming({ tag, segmentDurationSeconds: 7.5, sampleDurationSeconds: 2, sampleClimaxSeconds: null, tempo: 96, placement: undefined, timeSignature }),
        ).toThrow(`${tag} is a 4/4 recording; a ${timeSignature} song has none`);
      }
    }
  });
});

describe('the strum chord follows the chord of its pulse', () => {
  function song(ts: TimeSignature, bars: string[][], strumBeats: string[]): Song {
    return {
      schemaVersion: '1',
      key: 'C',
      bpm: 120,
      timeSignature: ts,
      songStructure: [{ name: 'chorus1', bars: bars.map((chords) => ({ chords })) }],
      arrangement: {
        chorus1: {
          instruments: { Guitar: true },
          overrides: { Guitar: { bars: [{ notes: Object.fromEntries(strumBeats.map((b) => [b, [{ type: 'virtualGuitarist', event: 'chordShortStrumDown' }]])) }] } },
        },
      },
      instrumentDefinitions: [],
      aiArtifacts: [],
    } as unknown as Song;
  }
  const chordsOf = (s: Song) => collectStrumPoolEntries(s).map((e) => e.chord).sort();

  it('6/8 chord changes at beat 1.5: a strum at 1.4 takes the first chord, one at 1.5 the second', () => {
    expect(chordsOf(song('6/8', [['C', 'G']], ['1.4']))).toEqual(['C']);
    expect(chordsOf(song('6/8', [['C', 'G']], ['1.5']))).toEqual(['G']);
  });

  it('3/4: one chord a beat, and beat 3 is the next bar', () => {
    expect(chordsOf(song('3/4', [['C', 'F', 'G']], ['0.0', '1.0', '2.0']))).toEqual(['C', 'F', 'G']);
    // bar 1's strum at 3.0 is bar 2 beat 0 (A); bar 2's falls past the section, the engine's out-of-section key "C".
    expect(chordsOf(song('3/4', [['D', 'D', 'D'], ['A', 'A', 'A']], ['3.0']))).toEqual(['A', 'C']);
  });
});
