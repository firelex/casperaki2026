// Arrangement polish and transitions in 3/4 and 6/8 (task 6 of docs/superpowers/plans/2026-12-19-three-four-six-eight):
// brass answers inside their bars, the sidechain pump on the metre's pulses, no tempo-matched fill, build-up or
// percussion-loop audio (it is 4/4) and no percussion-loop lane.
//
// Whole-song generation in 3/4 and 6/8 still throws in the vocals until they follow the metre (task 9), so the
// whole-song tests here stand the vocals in (no vocals), as metre-drum-edits.spec.ts does. Take the stand-in out when
// task 9 lands. The unit tests below give the brass a sung lead in the metre.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/vocals/index.js', async (orig) => {
  const real = await orig<typeof import('../src/vocals/index.js')>();
  return { ...real, writeVocals: (_ctx: unknown, structure: unknown) => ({ vocals: { segments: [] }, structure, melodies: {} }) };
});
import { createRng } from '@casperaki/music-theory';
import type { Song, TimeSignature } from '@casperaki/song-schema';

import { brassAnswerBars, brassAnswers, BRASS_ANSWERS_PARAM } from '../src/arrangement-polish/brass-answers.js';
import { breaths } from '../src/arrangement-polish/brass-writer/breaths.js';
import { brassStyleFor } from '../src/arrangement-polish/brass-writer/styles.js';
import { writeBrassSection } from '../src/arrangement-polish/brass-writer/write.js';
import { cycleBeats } from '../src/arrangement-polish/brass-writer/latin-accents.js';
import { pumpPoints } from '../src/arrangement-polish/sidechain-pump.js';
import { followBrassBar, followGuitarBar, followKeysBar, SLIDE, vocalShape } from '../src/arrangement-polish/follow-melody.js';
import { buildEdmSnareRollPattern } from '../src/arrangement-polish/edm-snare-roll.js';
import { secondsOf } from '../src/structure/genre-forms.js';
import { loadValidatedCatalog } from '../src/catalog/validated-catalog.js';
import { freshParamsOfGenre } from '../src/context.js';
import { orchestrate } from '../src/index.js';
import type { BarPattern } from '../src/patterns/types.js';
import type { VocalBar } from '../src/vocals/types.js';

const song = (genre: string, ts: TimeSignature, seed: string, bpm = 120, extra: Record<string, unknown> = {}): Song => {
  const fresh = freshParamsOfGenre({ genre, key: 'C', bpm, seed, timeSignature: ts === '4/4' ? undefined : ts, allowAnyMetre: true });
  return orchestrate({ ...fresh, params: { ...(fresh.params ?? {}), ...extra } });
};

/** Every note key of every bar of a lane, as [section, bar, beat]. */
const keysOf = (s: Song, lane: string) =>
  s.songStructure.flatMap((seg) => (s.arrangement[seg.name]!.overrides[lane]?.bars ?? []).flatMap((b, i) => Object.keys((b as { notes?: object }).notes ?? {}).map((k) => [seg.name, i, Number.parseFloat(k)] as const)));

/** A lead singing [start, end) spans (beats from the section's start) in a `ts` section of `bars` bars. */
function lead(ts: TimeSignature, bars: number, spans: readonly (readonly [number, number])[]): VocalBar[] {
  const per = ts === '4/4' ? 4 : 3;
  const out: VocalBar[] = Array.from({ length: bars }, () => ({ notes: {} }) as VocalBar);
  for (const [s, e] of spans) {
    const b = Math.floor(s / per);
    (out[b]!.notes as Record<string, unknown[]>)[(s - b * per).toFixed(1)] = [{ type: 'note', note: 60, duration: e - s }];
  }
  return out;
}

describe('brass in 3/4', () => {
  // With the vocals stood in nobody sings, so this checks the brass writer's unsung path only; the sung path is the
  // unit tests below.
  it('fresh 3/4 Schlager songs, unsung brass path: every brass note starts inside its bar (beat < 3)', () => {
    let withBrass = 0;
    for (let i = 0; i < 8; i++) {
      const s = song('schlager', '3/4', `w-brass-${i}`);
      expect(s.timeSignature).toBe('3/4');
      const brass = s.instrumentDefinitions.filter((d) => d.instrumentGroup === 'popBrass');
      if (brass.length > 0) withBrass++;
      for (const d of brass) {
        for (const [seg, bar, beat] of keysOf(s, d.name)) expect(beat, `${seg} bar ${bar}`).toBeLessThan(3);
        for (const seg of s.songStructure) expect(s.arrangement[seg.name]!.overrides[d.name]?.bars?.length ?? seg.bars.length).toBe(seg.bars.length);
      }
    }
    expect(withBrass).toBeGreaterThan(0);
  });

  it('3/4 Schlager with the older brass-answers mark: brass inside its bars', () => {
    const s = song('schlager', '3/4', 'w-answers', 120, { brassWriter: false, [BRASS_ANSWERS_PARAM]: true });
    for (const d of s.instrumentDefinitions.filter((x) => x.instrumentGroup === 'popBrass')) for (const [seg, bar, beat] of keysOf(s, d.name)) expect(beat, `${seg} bar ${bar}`).toBeLessThan(3);
  });

  it('brass answers to a 3/4 lead start in the breath, inside their bars, on the chord of their pulse', () => {
    // sung 0–2.5 and 6–8: one breath from beat 3 (bar 2's downbeat) to 6
    const sung = lead('3/4', 4, [[0, 2.5], [6, 8]]);
    // both breaths are a bar or more: both answers are the bigger kind
    expect(brassAnswers(sung, 4, '3/4')).toEqual([{ at: 3, room: 3, big: true }, { at: 8, room: 4, big: true }]);
    const pattern: BarPattern[] = Array.from({ length: 4 }, () => ({ notes: { '0.0': [{ type: 'noteRelative', distanceFromMiddleC: 0, chord: 'C', duration: 1 }], '1.0': [{ type: 'noteRelative', distanceFromMiddleC: 0, chord: 'C', duration: 1 }] } }) as unknown as BarPattern);
    const chords = [['C', 'C', 'C'], ['F', 'F', 'G'], ['C', 'C', 'C'], ['G', 'G', 'Am']];
    const out = brassAnswerBars(pattern, sung, chords, '3/4');
    const hits = out.flatMap((b, i) => Object.entries(b.notes).map(([k, evs]) => [i, k, (evs as { chord: string }[])[0]!.chord]));
    expect(hits).toEqual([[1, '0.0', 'F'], [1, '1.0', 'F'], [2, '2.0', 'C'], [3, '0.0', 'G']]);
  });

  it('the brass writer in a sung 3/4 section: breaths fall in the metre, every note inside its bar', () => {
    const sung = lead('3/4', 8, [[0, 4.5], [6, 10.5], [12, 16.5], [18, 23]]);
    expect(breaths(sung, 8, '3/4').map((b) => b.at)).toEqual([5, 11, 17, 23]);
    const chords = Array.from({ length: 8 }, () => ['C', 'F', 'G']);
    for (const genre of ['schlager', 'latin', 'organicVibes']) {
      const style = brassStyleFor(genre);
      for (const variant of style.variants) {
        const drums = Array.from({ length: 8 }, () => ({ notes: { '0.0': [{ type: 'note', note: 36 }], '1.0': [{ type: 'note', note: 38 }], '2.0': [{ type: 'note', note: 38 }] } }) as unknown as BarPattern);
        const out = writeBrassSection({
          style, variant, bars: 8, chords, timeSignature: '3/4', lead: sung, sectionType: 'verse', solo: false,
          ...(genre === 'latin' ? { accents: [1, 2, 4, 5] } : {}), drums, nextIsChorus: true, rng: createRng(`${genre}-${variant.name}`), songRng: createRng('song'),
        });
        for (const bars of [out.stabs, out.long]) {
          expect(bars).toHaveLength(8);
          for (const b of bars) for (const k of Object.keys(b.notes)) expect(Number.parseFloat(k), `${genre} ${variant.name}`).toBeLessThan(3);
        }
        for (const p of out.placed) expect(p.at + p.duration, `${genre} ${variant.name}`).toBeLessThanOrEqual(24 + 1e-9);
      }
    }
  });

  it('the Latin cycle is two bars of the metre', () => {
    expect(cycleBeats('4/4')).toBe(8);
    expect(cycleBeats('3/4')).toBe(6);
    expect(cycleBeats('6/8')).toBe(6);
  });
});

/** The catalog rows that are tempo-matched audio: fills, build-ups and percussion loops. */
const LOOP_FAMILIES = new Set(['percussionBreaks', 'percussionLoops']);

/** A bar of a lead singing `notes` ([beat, length]) in the bar. */
const sungBar = (notes: readonly (readonly [number, number])[]): VocalBar =>
  ({ notes: Object.fromEntries(notes.map(([at, d]) => [at.toFixed(1), [{ type: 'vocalNote', note: 60, duration: d, fullWord: 'la' }]])) }) as VocalBar;
const strum = (event: string, duration: number) => ({ type: 'virtualGuitarist', event, duration, chordPosition: '1', chord: 'C' });

describe('guitar, keys and brass follow a 3/4 and a 6/8 lead', () => {
  // the lead: a note ringing over from the bar before, then notes in the bar, a rest at its end
  const leads = {
    '3/4': [sungBar([[0, 1], [1, 0.5], [1.5, 2]]), sungBar([[0.5, 0.5], [1, 0.25], [1.25, 0.25]])],
    '6/8': [sungBar([[0, 1.5], [1.5, 2]]), sungBar([[0.5, 0.5], [1, 0.25], [1.25, 0.25]])],
  } as const;
  for (const ts of ['3/4', '6/8'] as const) {
    it(`${ts}: the shape reads three-beat bars; every followed note lies inside its bar; the slide sits on the last eighth`, () => {
      const shape = vocalShape(leads[ts], 1, ts);
      expect(shape.timeSignature).toBe(ts);
      // the bar before's last note (from 1.5, 2 beats long) rings into this bar's first half beat
      expect(shape.rest.has(0)).toBe(false);
      expect([...shape.busy]).toEqual([1]);
      expect([...shape.rest]).toEqual([2]);
      const guitar = { notes: { '0.0': [strum('chordLongStrumDown', 1)], '1.0': [strum('chordLongStrumDown', 0.5)], '1.5': [strum('chordShortStrumDown', 0.25)], '2.0': [strum('chordLongStrumUp', 0.5)], '2.5': [strum('chordShortStrumUp', 0.25)] } } as unknown as BarPattern;
      for (let i = 0; i < 4; i++) {
        const out = followGuitarBar(guitar, shape, createRng(`g${i}`), i * 4 + 3, true);
        for (const [k, evs] of Object.entries(out.notes)) {
          expect(Number.parseFloat(k)).toBeLessThan(3);
          for (const e of evs as { duration?: number }[]) expect(Number.parseFloat(k) + (e.duration ?? 0)).toBeLessThanOrEqual(3 + 1e-9);
        }
        expect(Object.entries(out.notes).filter(([, evs]) => (evs as { event?: string }[]).some((e) => e.event === SLIDE)).map(([k]) => k)).toEqual(['2.5']);
      }
      const chord = (duration: number) => ({ type: 'chord', chord: 'C', duration });
      const keys = { notes: { '0.0': [chord(1)], '1.0': [chord(1)], '1.75': [chord(1.25)] } } as unknown as BarPattern;
      for (const out of [followKeysBar(keys, shape), followBrassBar(keys, shape)]) {
        for (const [k, evs] of Object.entries(out.notes)) {
          expect(Number.parseFloat(k)).toBeLessThan(3);
          for (const e of evs as { duration?: number }[]) expect(Number.parseFloat(k) + (e.duration ?? 0)).toBeLessThanOrEqual(3 + 1e-9);
        }
      }
    });
  }
});

describe('transitions and loops in 6/8 and 3/4', () => {
  const catalog = loadValidatedCatalog();
  const familyOf = new Map(catalog.entries.map((e) => [e.id, e.family]));

  for (const [genre, ts] of [['brightPop', '6/8'], ['edm', '6/8'], ['latin', '3/4'], ['schlager', '6/8']] as const) {
    it(`${genre} in ${ts}: no transition plays a fill, build-up or percussion loop, no percussion-loop lane`, () => {
      for (let i = 0; i < 6; i++) {
        const s = song(genre, ts, `t-${genre}-${i}`, 120);
        for (const seg of s.songStructure) {
          for (const [tag, entry] of Object.entries(s.arrangement[seg.name]!.transitions ?? {})) {
            expect(tag, seg.name).not.toMatch(/^percussionBreaks/u);
            const id = (entry as { soundId?: string }).soundId;
            if (id) expect(LOOP_FAMILIES.has(familyOf.get(id) ?? ''), `${seg.name} ${tag} ${id}`).toBe(false);
          }
        }
        for (const d of s.instrumentDefinitions) {
          expect(d.instrumentGroup, d.name).not.toBe('percussion');
          expect(String(d.lowLevelType ?? ''), d.name).not.toMatch(/^percussionLoops/u);
        }
      }
    });
  }

  it('the same genres in 4/4 still play percussion fills or loops (the 4/4 path is unchanged)', () => {
    let seen = 0;
    for (let i = 0; i < 6; i++) {
      const s = song('brightPop', '4/4', `t-brightPop-${i}`, 120);
      for (const seg of s.songStructure) seen += Object.keys(s.arrangement[seg.name]!.transitions ?? {}).filter((t) => /^percussionBreaks/u.test(t)).length;
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('a snare roll in a metre song has 24 cells a bar', () => {
    for (const ts of ['3/4', '6/8'] as const) {
      for (let i = 0; i < 20; i++) {
        const roll = buildEdmSnareRollPattern(createRng(`roll-${i}`), 4, ts);
        for (const grid of Object.values(roll.pattern)) {
          const bars = grid.replace(/ /gu, '').split('|').filter((b) => b.length > 0);
          expect(bars).toHaveLength(4);
          for (const b of bars) expect(b).toHaveLength(24);
        }
      }
    }
  });
});

describe('the sidechain pump in 3/4', () => {
  it('pumpPoints: 3 ducks a bar in 3/4, 2 (on the dotted quarters) in 6/8, 4 in 4/4', () => {
    const starts = (ts: TimeSignature) => pumpPoints(2, 120, 12, ts).filter((p) => p.value === -12 * 0.15).map((p) => p.pointIn32ndNotes / 8);
    expect(starts('3/4')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(starts('6/8')).toEqual([0, 1.5, 3, 4.5]);
    expect(starts('4/4')).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('a 3/4 EDM song: the bass pumps 3 times a bar in every section whose drums play', () => {
    const s = song('edm', '3/4', 'pump-1', 126);
    let pumped = 0;
    for (const seg of s.songStructure) {
      const bass = (s.arrangement[seg.name]!.signalProcessors as Record<string, { volume?: { pointIn32ndNotes: number }[] }> | undefined)?.['Bass']?.volume;
      if (!bass) continue;
      pumped++;
      expect(bass.length, seg.name).toBe(seg.bars.length * 3 * 7);
      expect(Math.max(...bass.map((p) => p.pointIn32ndNotes)), seg.name).toBeLessThan(seg.bars.length * 3 * 8);
    }
    expect(pumped).toBeGreaterThan(0);
  });
});

describe('song length in the metre', () => {
  it('secondsOf counts the metre\'s beats', () => {
    expect(secondsOf(16, 120, '4/4')).toBe(32);
    expect(secondsOf(16, 120, '3/4')).toBe(24);
    expect(secondsOf(16, 120, '6/8')).toBe(24);
  });

  it('the form is drawn the same in every metre (section order and bar counts)', () => {
    const form = (ts: TimeSignature) => song('schlager', ts, 'same-form', 120).songStructure.map((x) => [x.name, x.bars.length]);
    expect(form('3/4')).toEqual(form('4/4'));
    expect(form('6/8')).toEqual(form('4/4'));
  });
});

describe('whole songs in 3/4 and 6/8', () => {
  const GENRES = ['ballad', 'brightPop', 'edm', 'latin', 'organicVibes', 'rock', 'schlager', 'urban', 'casperakiPop', 'casperakiPopBubblegum', 'casperakiPopCandidate', 'childrenAction', 'childrenListening', 'childrenWindDown'];
  for (const ts of ['3/4', '6/8'] as const) {
    it(`every genre in ${ts}: every note of every part starts inside its bar, and no percussion loop or fill audio`, () => {
      for (const genre of GENRES) {
        for (let i = 0; i < 2; i++) {
          const s = song(genre, ts, `all-${genre}-${i}`, 110);
          for (const seg of s.songStructure) {
            const arr = s.arrangement[seg.name]!;
            for (const [lane, o] of Object.entries(arr.overrides)) {
              expect(o.bars?.length ?? seg.bars.length, `${genre} ${seg.name} ${lane}`).toBe(seg.bars.length);
              (o.bars ?? []).forEach((b, bar) => {
                for (const k of Object.keys((b as { notes?: object }).notes ?? {})) expect(Number.parseFloat(k), `${genre} ${seg.name} ${lane} bar ${bar}`).toBeLessThan(3);
              });
            }
            for (const [tag, entry] of Object.entries(arr.transitions ?? {})) {
              expect(tag, `${genre} ${seg.name}`).not.toMatch(/^percussionBreaks/u);
              const roll = entry as { pattern?: Record<string, string>; lengthInBars?: number; stepsPerBar?: number };
              if (tag.split('@')[0] === 'edmSnareDrumRoll') {
                // a legacy or straight roll on the 32nd grid (24 cells a bar), a triplet build roll on the fine grid (144)
                if (roll.stepsPerBar !== undefined) expect(roll.stepsPerBar, `${genre} ${seg.name} ${tag}`).toBe(144);
                const cells = roll.stepsPerBar === undefined ? 24 : 144;
                for (const grid of Object.values(roll.pattern!)) expect(grid.replace(/[ |]/gu, '').length, `${genre} ${seg.name} ${tag}`).toBe(roll.lengthInBars! * cells);
              }
            }
          }
          expect(s.instrumentDefinitions.some((d) => d.instrumentGroup === 'percussion'), genre).toBe(false);
        }
      }
    });
  }

  it('Casperaki Techno, built on its 4/4 loops, makes no 3/4 song', () => {
    expect(() => song('casperakiTechno', '3/4', 'techno-1', 128)).toThrow(/built on its four-four drum and tonal loops and makes no 3\/4 songs/u);
  });
});
