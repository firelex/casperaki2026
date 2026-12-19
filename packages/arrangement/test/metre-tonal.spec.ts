// Accompaniment in 3/4 and 6/8 (docs/superpowers/plans/2026-12-19-three-four-six-eight, task 5): the metre banks
// written by us (data/patterns/<bank>/metre-3-4 and metre-6-8, judged by the owner by ear in the pattern lab), each
// family's lane on the waltz and jig test songs, the genre tables, and the lab's listing and previews.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseChord } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, FOUR_FOUR, GenreSchema, type Segment } from '@casperaki/song-schema';

import { generatorContext, type GeneratorContext } from '../src/context.js';
import { generateBassPattern } from '../src/patterns/bass.js';
import { emitAuthoredPatterns } from '../src/patterns/chord-tones.js';
import { generateDrumPattern } from '../src/patterns/drums.js';
import { generateGuitarPattern } from '../src/patterns/guitar.js';
import { generatePatterns } from '../src/patterns/index.js';
import { generateKeysPattern } from '../src/patterns/keys.js';
import type { SelectionResult } from '../src/selection/types.js';
import { generateBrassPattern, generateOrchestralPattern, generateStringsPattern } from '../src/patterns/orchestral.js';
import { generatePadPattern } from '../src/patterns/pad.js';
import { loadLabPatterns, loadPatternProposals, previewParamsFor } from '../src/patterns/proposals.js';
import { generatePluckedSynthsPattern, generateSynthsPattern } from '../src/patterns/synths.js';
import {
  METRE_BANK_STYLES,
  METRE_BANKS,
  metreBankFile,
  metreBassBars,
  METRE_STYLES_BY_FAMILY,
  metreStylesFor,
  type MetreLaneFamily,
} from '../src/patterns/tonal-metre.js';
import type { FamilyPattern, InstrumentFamily } from '../src/patterns/types.js';

const METRES = ['3/4', '6/8'] as const;
const fixture = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../song-schema/test/fixtures/metre/${name}.json`, import.meta.url)), 'utf8')) as {
  genre: string;
  key: string;
  bpm: number;
  timeSignature: '3/4' | '6/8';
  songStructure: Segment[];
};
const SONGS = { '3/4': fixture('waltz-3-4'), '6/8': fixture('jig-6-8') };

function ctxOf(ts: '3/4' | '6/8', genre: string, seed: string, params: Record<string, unknown> = {}): GeneratorContext {
  const song = SONGS[ts];
  return generatorContext({ genre, key: song.key, bpm: song.bpm, seed, timeSignature: ts, params });
}

type Gen = (ctx: GeneratorContext, segment: Segment) => FamilyPattern | undefined;
const one = (f: (ctx: GeneratorContext, s: Segment, a: readonly InstrumentFamily[]) => FamilyPattern | undefined, family: InstrumentFamily): Gen => (ctx, s) => f(ctx, s, [family]);
const GENERATORS: Record<MetreLaneFamily, Gen> = {
  keys: one(generateKeysPattern, 'keys'),
  pad: one(generatePadPattern, 'pad'),
  guitar: one(generateGuitarPattern, 'guitar'),
  synths: (ctx, s) => generateSynthsPattern(ctx, s, ['synths'], 'leadSynthsAnalog'),
  pluckedSynths: one(generatePluckedSynthsPattern, 'pluckedSynths'),
  popStrings: one(generateStringsPattern, 'popStrings'),
  popBrass: one(generateBrassPattern, 'popBrass'),
  orchestral: one(generateOrchestralPattern, 'orchestral'),
  bass: (ctx, s) => generateBassPattern(ctx, s, ['bass'], undefined, new Set([0, 5, 7])),
};

type Ev = { type: string; chord?: string; note?: number };
const eventsOf = (p: FamilyPattern) => p.bars.flatMap((bar, b) => Object.entries(bar.notes as Record<string, Ev[]>).flatMap(([k, evs]) => evs.map((e) => ({ bar: b, beat: Number.parseFloat(k), e }))));

/** Every note starts inside its bar of the metre and sounds on the chord of its pulse (a bass note on one of its tones). */
function checkLane(ts: '3/4' | '6/8', family: MetreLaneFamily, segment: Segment, pattern: FamilyPattern, label: string): void {
  expect(pattern.bars, label).toHaveLength(segment.bars.length);
  const events = eventsOf(pattern);
  expect(events.length, label).toBeGreaterThan(0);
  for (const { bar, beat, e } of events) {
    expect(beat, `${label} bar ${bar}`).toBeGreaterThanOrEqual(0);
    expect(beat, `${label} bar ${bar}`).toBeLessThan(beatsPerBar(ts));
    const want = chordAtBeat(ts, segment.bars[bar]!.chords, beat);
    if (family === 'bass') {
      const c = parseChord(want);
      expect(c.intervals.map((i) => (c.root + i) % 12), `${label} bar ${bar} beat ${beat}`).toContain(e.note! % 12);
    } else {
      expect(e.chord, `${label} bar ${bar} beat ${beat}`).toBe(want);
    }
  }
}

describe('each family in 3/4 and 6/8 on the test songs', () => {
  for (const ts of METRES) {
    for (const family of Object.keys(GENERATORS) as MetreLaneFamily[]) {
      it(`${family} in ${ts}: notes inside the bar, on the chord of their pulse (every base genre)`, () => {
        for (const genre of GenreSchema.options) {
          if (family === 'orchestral' && genre === 'children') continue; // a children's Orchestral track answers the singer
          for (const seed of ['a', 'b', 'c']) {
            const ctx = ctxOf(ts, genre, `${seed}-${family}-${genre}`);
            for (const segment of SONGS[ts].songStructure) checkLane(ts, family, segment, GENERATORS[family](ctx, segment)!, `${genre} ${seed} ${segment.name}`);
          }
        }
      });
    }
  }

  it('a 3/4 waltz keys lane plays the 3/4 banks: nothing on a fourth beat, the pattern the same in both verses', () => {
    const ctx = ctxOf('3/4', 'ballad', 'w');
    const verse = SONGS['3/4'].songStructure[0]!;
    const a = generateKeysPattern(ctx, verse, ['keys'])!;
    expect(JSON.stringify(generateKeysPattern(ctx, { ...verse, name: 'verse2' }, ['keys']))).toBe(JSON.stringify(a));
    for (const { beat } of eventsOf(a)) expect(beat).toBeLessThan(3);
  });

  it('the 3/4 waltz bass plays beat 1 only: the root one bar, the fifth on the next downbeat', () => {
    const f = metreBankFile('3/4', 'bass/oompah');
    if (f.kind !== 'bassPatterns') throw new Error('bass expected');
    expect(f.patterns[0]).toEqual([[0, 0.9, 0], [3, 0.9, 7]]);
  });

  it('a 6/8 jig bass puts its notes on the dotted-quarter grid of eighths, and a held section holds the root a bar', () => {
    const jig = SONGS['6/8'];
    for (const seed of ['j1', 'j2', 'j3']) {
      const p = generateBassPattern(ctxOf('6/8', 'brightPop', seed), jig.songStructure[1]!, ['bass'], undefined, new Set([0, 7]))!;
      for (const { beat } of eventsOf(p)) expect(Number.isInteger(beat * 2), `${seed} ${beat}`).toBe(true);
    }
    const held = generateBassPattern(ctxOf('6/8', 'brightPop', 'h', { bassHeldSections: ['verse1'] }), jig.songStructure[0]!, ['bass'], undefined, new Set([7]))!;
    for (const bar of held.bars) expect(Object.keys(bar.notes)).toEqual(['0.0']);
  });

  it('a section given the 808 bass by hand is refused in a 3/4 song', () => {
    const s = SONGS['3/4'].songStructure[0]!;
    expect(() => generateBassPattern(ctxOf('3/4', 'urban', 'x', { bass808Sections: [s.name] }), s, ['bass'], undefined, new Set([0]))).toThrow(/808 bass follows four-beat kicks/);
  });
});

describe("the lane's sound rules in 3/4 and 6/8", () => {
  const laneSelection = (structure: readonly Segment[], lane: string, family: string, lowLevel: string, info: string | null) =>
    ({ instruments: [{ lane, family, lowLevel, entry: { info } }], segments: structure.map((s) => ({ segmentName: s.name, activeLanes: [lane] })) }) as unknown as SelectionResult;
  const allNotes = (out: ReturnType<typeof generatePatterns>, lane: string) => out.segments.flatMap((s) => eventsOf(s.lanes[lane]!));

  it('a slowly fading-in pad sound in a 6/8 brightPop song never gets pad/pulse (only held chords)', () => {
    const jig = SONGS['6/8'].songStructure;
    const pulse = metreBankFile('6/8', 'pad/pulse');
    if (pulse.kind !== 'chordTones') throw new Error('chord tones expected');
    let sawPulse = false;
    for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']) {
      const slow = allNotes(generatePatterns(ctxOf('6/8', 'brightPop', seed), jig, laneSelection(jig, 'Pad', 'pad', 'pad', 'slow attack 1.25 s')), 'Pad');
      for (const { e } of slow) expect((e as { duration: number }).duration, seed).toBeGreaterThanOrEqual(1.5);
      const quick = allNotes(generatePatterns(ctxOf('6/8', 'brightPop', seed), jig, laneSelection(jig, 'Pad', 'pad', 'pad', null)), 'Pad');
      if (quick.some(({ e }) => (e as { duration: number }).duration < 1.5)) sawPulse = true;
    }
    expect(sawPulse, 'the same seeds draw pad/pulse for a quick pad').toBe(true);
  });

  it('a slow sound with only short-note styles left throws (no fallback)', () => {
    const jig = SONGS['6/8'].songStructure;
    expect(() => generatePatterns(ctxOf('6/8', 'latin', 'x'), jig, laneSelection(jig, 'Brass', 'popBrass', 'popBrass', 'slow attack 2 s'))).toThrow(/no 6\/8 popBrass style of genre "latin" suits this lane: the sound fades in slowly/);
  });

  it("a recipe whose guitar only strums (Casperaki Pop) gets only strums in 3/4", () => {
    const waltz = SONGS['3/4'].songStructure;
    for (const seed of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6']) {
      const ctx = generatorContext({ genre: 'casperakiPop', key: 'C', bpm: 96, seed, timeSignature: '3/4' });
      expect(ctx.recipe?.guitarPatterns && 'strummed' in ctx.recipe.guitarPatterns).toBe(true);
      for (const segment of waltz) {
        for (const { e } of eventsOf(generateGuitarPattern(ctx, segment, ['guitar'])!)) expect(e.type, seed).toBe('virtualGuitarist');
      }
    }
  });

  it('a monophonic lead synth plays one note at a time in 3/4 and 6/8, through generatePatterns and on its own', () => {
    for (const ts of METRES) {
      const structure = SONGS[ts].songStructure;
      for (const seed of ['m1', 'm2', 'm3']) {
        const ctx = ctxOf(ts, 'edm', seed);
        const viaLanes = generatePatterns(ctx, structure, laneSelection(structure, 'Lead', 'synths', 'leadSynthsAnalog', null));
        structure.forEach((segment, i) => {
          for (const pattern of [viaLanes.segments[i]!.lanes['Lead']!, generateSynthsPattern(ctx, segment, ['synths'], 'leadSynthsAnalog')!]) {
            pattern.bars.forEach((bar, b) => {
              const notes = Object.entries(bar.notes as Record<string, { duration: number }[]>).flatMap(([k, evs]) => evs.map((e) => [Number.parseFloat(k), e.duration] as const)).sort((x, y) => x[0] - y[0]);
              expect(new Set(notes.map((n) => n[0])).size, `${ts} ${seed} bar ${b}`).toBe(notes.length);
              notes.forEach(([at, d], j) => { if (j + 1 < notes.length) expect(at + d, `${ts} ${seed} bar ${b}`).toBeLessThanOrEqual(notes[j + 1]![0] + 1e-9); });
            });
          }
        });
      }
    }
  });

  it('every pad row (the only slow-attack sounds in the catalogue) has a held style in both metres', () => {
    for (const genre of GenreSchema.options) for (const ts of METRES) expect(metreStylesFor('pad', genre, ts)).toContain('pad/held');
  });
});

describe('the metre banks', () => {
  it('every bank has at least 4 patterns in each metre, each carrying its metre, every note inside its bars', () => {
    for (const ts of METRES) {
      for (const bank of METRE_BANKS) {
        const files = (METRE_BANK_STYLES[bank][ts] as readonly string[]).map((n) => metreBankFile(ts, `${bank}/${n}`));
        expect(files.reduce((n, f) => n + f.patterns.length, 0), `${bank} ${ts}`).toBeGreaterThanOrEqual(4);
        for (const f of files) {
          expect(f.timeSignature).toBe(ts);
          if (f.kind === 'bassPatterns') {
            for (const p of f.patterns) for (const [at] of p) expect(at).toBeLessThan(metreBassBars(ts, p) * beatsPerBar(ts));
            continue;
          }
          for (const p of f.patterns) {
            expect(p.timeSignature, f.style).toBe(ts);
            const starts = 'notes' in p ? p.notes.map((n) => n[0]) : 'hits' in p ? p.hits.map((h) => h[0]) : p.strums.map((h) => h[0]);
            for (const at of starts) expect(at, f.style).toBeLessThan(p.bars * beatsPerBar(ts));
          }
        }
      }
    }
  });

  it('6/8 low notes and strums fall on the dotted quarters, and every 3/4 oom-pah-pah has something on beats 2 and 3', () => {
    for (const bank of ['keys', 'piano', 'strings', 'brass', 'synths', 'chord-tones'] as const) {
      const f = metreBankFile('6/8', `${bank}/root-fifth`);
      if (f.kind !== 'chordTones') throw new Error('chord tones expected');
      for (const p of f.patterns) {
        const lows = p.notes.filter((n) => n[1] <= -5).map((n) => n[0] % 3);
        expect(new Set(lows), bank).toEqual(new Set([0, 1.5]));
      }
      if ((METRE_BANK_STYLES[bank]['3/4'] as readonly string[]).includes('oompah')) {
        const w = metreBankFile('3/4', `${bank}/oompah`);
        if (w.kind !== 'chordTones') throw new Error('chord tones expected');
        for (const p of w.patterns) for (let b = 0; b < p.bars; b++) for (const beat of [1, 2]) expect(p.notes.some((n) => n[0] === b * 3 + beat), `${bank} bar ${b} beat ${beat}`).toBe(true);
      }
    }
  });

  it('every family names its styles for every base genre in both metres; a missing genre or 4/4 throws', () => {
    for (const family of Object.keys(METRE_STYLES_BY_FAMILY) as MetreLaneFamily[]) {
      expect(Object.keys(METRE_STYLES_BY_FAMILY[family]).sort()).toEqual([...GenreSchema.options].sort());
      for (const genre of GenreSchema.options) {
        for (const ts of METRES) {
          const styles = metreStylesFor(family, genre, ts);
          expect(styles.length).toBeGreaterThan(0);
          for (const s of styles) expect(() => metreBankFile(ts, s)).not.toThrow();
        }
      }
    }
    expect(() => metreStylesFor('keys', 'casperakiPop', '3/4')).toThrow(/no 3\/4 keys styles for genre "casperakiPop"/);
    expect(() => metreStylesFor('keys', 'ballad', FOUR_FOUR)).toThrow(/4\/4/);
  });
});

describe('a 4/4 pattern is never drawn in a metre song, nor a metre pattern in 4/4', () => {
  const seg = SONGS['3/4'].songStructure[0]!;
  it('a common-time style refuses to play in 3/4; a 3/4 style refuses 6/8', () => {
    const four = { kind: 'chordTones' as const, patterns: [{ bars: 1, notes: [[0, 0, 1]] as [number, number, number][] }] };
    expect(() => emitAuthoredPatterns(ctxOf('3/4', 'ballad', 'x').rng, seg, four, '3/4')).toThrow(/a 4\/4 pattern cannot play in a 3\/4 song/);
    const waltz = metreBankFile('3/4', 'keys/oompah');
    if (waltz.kind !== 'chordTones') throw new Error('chord tones expected');
    expect(() => emitAuthoredPatterns(ctxOf('6/8', 'ballad', 'x').rng, SONGS['6/8'].songStructure[0]!, waltz, '6/8')).toThrow(/a 3\/4 pattern cannot play in a 6\/8 song/);
  });
});

describe('the pattern lab lists the metre banks', () => {
  const lab = loadLabPatterns();
  it('every bank (and the drums) has entries in 3/4 and 6/8 with their metre, after the proposals', () => {
    const proposals = loadPatternProposals();
    expect(lab.slice(0, proposals.length).map((p) => p.id)).toEqual(proposals.map((p) => p.id));
    for (const ts of METRES) {
      const here = lab.filter((p) => p.timeSignature === ts);
      for (const bank of METRE_BANKS) expect(here.some((p) => p.id.startsWith(`metre-${ts.replace('/', '-')}-${bank}-`)), `${bank} ${ts}`).toBe(true);
      expect(here.filter((p) => p.family === 'drums').length).toBeGreaterThanOrEqual(4);
      for (const family of ['keys', 'pad', 'popStrings', 'popBrass', 'synths', 'pluckedSynths', 'guitar', 'bass'] as const) expect(here.some((p) => p.family === family), `${family} ${ts}`).toBe(true);
    }
    expect(new Set(lab.map((p) => p.id)).size).toBe(lab.length);
  });

  it('a 3/4 keys preview plays its pattern on the keys lane of a 3/4 song, and is refused in 6/8 and 4/4', () => {
    const p = lab.find((x) => x.id === 'metre-3-4-keys-oompah')!;
    const params = previewParamsFor(p, 0);
    const keysOnly = (structure: readonly Segment[]) =>
      ({ instruments: [{ lane: 'Keys', family: 'keys', lowLevel: 'piano', entry: { info: null } }], segments: structure.map((s) => ({ segmentName: s.name, activeLanes: ['Keys'] })) }) as unknown as SelectionResult;
    const waltz = SONGS['3/4'].songStructure;
    const out = generatePatterns(ctxOf('3/4', 'ballad', 'p', params), waltz, keysOnly(waltz));
    const want = metreBankFile('3/4', 'keys/oompah');
    if (want.kind !== 'chordTones') throw new Error('chord tones expected');
    const bar0 = out.segments[0]!.lanes['Keys']!.bars[0]!.notes as Record<string, { distanceFromMiddleC: number }[]>;
    expect(Object.entries(bar0).flatMap(([k, evs]) => evs.map((e) => [Number.parseFloat(k), e.distanceFromMiddleC])).sort()).toEqual(want.patterns[0]!.notes.map(([at, pitch]) => [at, pitch]).sort());
    const jig = SONGS['6/8'].songStructure;
    expect(() => generatePatterns(ctxOf('6/8', 'ballad', 'p', params), jig, keysOnly(jig))).toThrow(/a 3\/4 pattern cannot play in a 6\/8 song/);
    const four = generatorContext({ genre: 'ballad', key: 'C', bpm: 90, seed: 'p', params });
    const fourStructure = [{ name: 'verse1', bars: [{ chords: ['C', 'C', 'C', 'C'] }] }] as Segment[];
    expect(() => generatePatterns(four, fourStructure, keysOnly(fourStructure))).toThrow(/a 3\/4 pattern cannot play in a 4\/4 song/);
  });

  it('a 6/8 bass and a 6/8 drum preview play in a 6/8 song and are refused in 3/4 and 4/4', () => {
    const jig = SONGS['6/8'].songStructure[1]!;
    const bass = lab.find((x) => x.id === 'metre-6-8-bass-rolling')!;
    const bassParams = previewParamsFor(bass, 1);
    const line = generateBassPattern(ctxOf('6/8', 'brightPop', 'p', bassParams), jig, ['bass'], undefined, new Set([0, 7]))!;
    expect(eventsOf(line).map((e) => e.beat).slice(0, 6)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    expect(() => generateBassPattern(ctxOf('3/4', 'brightPop', 'p', bassParams), SONGS['3/4'].songStructure[0]!, ['bass'], undefined, new Set([0]))).toThrow(/previews a 6\/8 bass line; this song is in 3\/4/);
    const four = generatorContext({ genre: 'brightPop', key: 'C', bpm: 100, seed: 'p', params: bassParams });
    const fourSeg = { name: 'verse1', bars: [{ chords: ['C', 'C', 'C', 'C'] }] } as Segment;
    expect(() => generateBassPattern(four, fourSeg, ['bass'], undefined, new Set([0]))).toThrow(/previews a 6\/8 bass line; this song is in 4\/4/);

    const drums = lab.find((x) => x.id === 'metre-6-8-drums-steady')!;
    const drumParams = previewParamsFor(drums, 0);
    const kit = generateDrumPattern(ctxOf('6/8', 'brightPop', 'p', drumParams), jig, ['drums'])!;
    expect(kit.bars[0]!.notes['0.0']!.length).toBeGreaterThan(0);
    expect(() => generateDrumPattern(ctxOf('3/4', 'brightPop', 'p', drumParams), SONGS['3/4'].songStructure[0]!, ['drums'])).toThrow(/previews a 6\/8 drum pattern; this song is in 3\/4/);
    expect(() => generateDrumPattern({ ...four, params: { ...four.params, params: drumParams } }, fourSeg, ['drums'])).toThrow(/previews a 6\/8 drum pattern; this song is in 4\/4/);
  });
});
