// Schlager feel (owner 2026-12-08: "Schlager needs to be uber catchy and we are not right now. It sounds like regular
// pop."): fresh Schlager songs take pickups, sing quarters where the bank does, hold a stressed word inside a line, keep
// the bank's bar rhythms and put chord notes on beats 1 and 3. src/vocals/catchy/schlager-feel.ts

import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, orchestrate } from '../src/index.js';
import { freshParamsOfGenre } from '../src/context.js';
import { loadPrecedentBank, type Precedent } from '../src/vocals/precedents.js';
import { recutRhythm, SIXTEENTHS_ALLOWED, SIXTEENTHS_PARAM, type RecutPhrasing } from '../src/vocals/recut.js';
import { hasSchlagerFeel, overusedCell, SCHLAGER_FEEL_PARAM, schlagerCost, schlagerFeelFor, schlagerHabits } from '../src/vocals/catchy/schlager-feel.js';
import { pronounce, wordsOf } from '../src/vocals/written-lyrics.js';

/** A rhythm precedent from [beat, duration] notes over `bars` bars. */
const rhythm = (notes: readonly (readonly [number, number])[], bars: number): Precedent => ({
  id: 'test',
  properties: { start: 0, end: bars, useOriginal: false, useRemix: true, source: { kind: 'casperaki' } },
  melody: Object.fromEntries(notes.map(([b, d]) => [Number.isInteger(b) ? `${b}.0` : String(b), [{ note: 'c4', midi: 48, duration: d }]])),
  chords: Object.fromEntries(Array.from({ length: bars * 4 }, (_, b) => [`${b}.0`, { chord: 'C' }])),
});

const syllables = (line: string) => wordsOf(line).reduce((a, w) => a + pronounce(w)!.phones.length, 0);
const phrasing = (lines: number): RecutPhrasing => ({ runs: Array.from({ length: lines }, () => true), sixteenths: false });
const schlager = (lines: number, o: { pickups?: boolean; midHolds?: boolean; cellNotes?: readonly string[] } = {}): RecutPhrasing => ({
  ...phrasing(lines),
  schlager: { pickups: Array.from({ length: lines }, () => o.pickups ?? false), midHolds: Array.from({ length: lines }, () => o.midHolds ?? false), cellNotes: new Set(o.cellNotes ?? []) },
});

describe('the Schlager feel: which songs', () => {
  it('fresh Schlager songs carry the mark and sing no sixteenths (the bank has almost none); other genres are as before', () => {
    const schl = freshParamsOfGenre({ genre: 'schlager', key: 'C', bpm: 120, seed: 's' });
    expect(schl.params?.[SCHLAGER_FEEL_PARAM]).toBe(true);
    expect(schl.params?.[SIXTEENTHS_PARAM]).toBe(false);
    for (const genre of ['brightPop', 'edm', 'latin', 'ballad']) {
      const p = freshParamsOfGenre({ genre, key: 'C', bpm: 120, seed: 's' });
      expect(p.params?.[SCHLAGER_FEEL_PARAM], genre).toBeUndefined();
      expect(p.params?.[SIXTEENTHS_PARAM], genre).toBe(SIXTEENTHS_ALLOWED);
    }
    expect(schlagerFeelFor('schlager')).toBe(true);
    expect(schlagerFeelFor('brightPop')).toBe(false);
  });

  it('a Schlager song made before the mark keeps its old melodies', () => {
    const fresh = freshParamsOfGenre({ genre: 'schlager', key: 'C', bpm: 120, seed: 's' });
    const { [SCHLAGER_FEEL_PARAM]: _, ...older } = fresh.params!;
    expect(hasSchlagerFeel({ params: { ...fresh, params: older }, recipeGenre: 'schlager' })).toBe(false);
    expect(hasSchlagerFeel({ params: fresh, recipeGenre: 'schlager' })).toBe(true);
  });
});

describe('the Schlager bank, measured', () => {
  it('sings almost no sixteenths, starts most lines with a pickup, holds notes inside lines, and puts chord notes on beats 1 and 3', () => {
    const bank = loadPrecedentBank('schlager');
    const lengths = bank.flatMap((p) => Object.values(p.melody).map(([n]) => n!.duration));
    expect(lengths.filter((d) => d <= 0.25).length / lengths.length).toBeLessThan(0.01);
    const h = schlagerHabits();
    expect(h.pickups).toBeGreaterThan(0.7);
    expect(h.midHolds).toBeGreaterThan(0.35);
    expect(h.midHolds).toBeLessThan(0.6);
    expect(h.strongChordTone.mean).toBeGreaterThan(0.7);
    expect(h.step.mean).toBeGreaterThan(0.38);
    expect(h.third.mean).toBeLessThan(0.2);
    // The bank's signature bar (quarter, eighth, dotted quarter, quarter) is one of its cells.
    for (const n of ['0:4', '4:2', '6:6', '12:4']) expect(h.cellNotes.has(n), n).toBe(true);
  });

  it('finds the bar rhythm our Schlager melodies wear out (22% of their bars, about 1% of the bank\'s)', () => {
    expect(overusedCell()?.cell).toBe('0:1 1:0.5 1.5:1 2.5:1.5');
  });
});

describe('the recut with the Schlager feel', () => {
  const lines = ['Walking down the boulevard', 'and I see you standing there'];

  it('a line takes the rhythm\'s pickup, a beat before its bar line, as its own', () => {
    const r = rhythm([[0, 1], [1, 0.5], [1.5, 1.5], [3, 1], [4, 2], [7, 0.5], [7.5, 0.5], [8, 1], [9, 0.5], [9.5, 1.5], [11, 1], [12, 2]], 4);
    const out = recutRhythm(r, lines, { bpm: 120, bars: 4, phrasing: schlager(2) });
    const second = out.notes[syllables(lines[0]!)]!;
    expect(second.start).toBeLessThan(8);
    expect(second.start).toBeGreaterThanOrEqual(7);
  });

  it('a line drawn to want a pickup gets one even where the rhythm has none; undrawn, it starts on its bar line', () => {
    const r = rhythm([[0, 1], [1, 0.5], [1.5, 1.5], [3, 1], [4, 2], [8, 1], [9, 0.5], [9.5, 1.5], [11, 1], [12, 2]], 4);
    const want = recutRhythm(r, lines, { bpm: 120, bars: 4, phrasing: schlager(2, { pickups: true }) });
    expect(want.notes[syllables(lines[0]!)]!.start).toBeLessThan(8);
    const not = recutRhythm(r, lines, { bpm: 120, bars: 4, phrasing: schlager(2) });
    expect(not.notes[syllables(lines[0]!)]!.start).toBeGreaterThanOrEqual(8);
  });

  it('a short vowel may last a beat at 120 bpm (500 ms), where other songs give it an eighth', () => {
    // "back" (a short vowel ending its word) falls on the rhythm's quarter.
    const line = 'Take it back and keep it now';
    const r = rhythm([[0, 1], [1, 0.5], [1.5, 0.5], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2]], 2);
    const back = 2;
    expect(recutRhythm(r, [line], { bpm: 120, bars: 2, phrasing: schlager(1) }).notes[back]!.duration).toBe(1);
    expect(recutRhythm(r, [line], { bpm: 120, bars: 2, phrasing: phrasing(1) }).notes[back]!.duration).toBeLessThan(1);
  });

  it('a stressed word\'s end may be held 1.5 beats inside a sub-phrase where drawn, never where not', () => {
    const line = 'I can see you in the night';
    const r = rhythm([[0, 0.5], [0.5, 0.5], [1, 1.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5], [4, 2]], 2);
    const see = 2;
    expect(recutRhythm(r, [line], { bpm: 120, bars: 2, phrasing: schlager(1, { midHolds: true }) }).notes[see]!.duration).toBe(1.5);
    expect(recutRhythm(r, [line], { bpm: 120, bars: 2, phrasing: schlager(1) }).notes[see]!.duration).toBeLessThan(1.5);
  });

  it('the bank\'s bar rhythms are nearly free: over the bank\'s rhythms, more notes fall on them', () => {
    const cells = schlagerHabits().cellNotes;
    const words = ['I was at the coffee shop', 'You were in the corner spot', 'Then you looked up and you smiled', 'I felt like a little child'];
    const onCells = (with_: boolean) => {
      let on = 0;
      let all = 0;
      for (const p of loadPrecedentBank('schlager').filter((x) => x.properties.end - x.properties.start === 8)) {
        const out = recutRhythm(p, words, { bpm: 120, bars: 8, phrasing: schlager(4, { cellNotes: with_ ? [...cells] : [] }) });
        for (const n of out.notes) {
          all++;
          if (cells.has(`${Math.round((((n.start % 4) + 4) % 4) * 4)}:${Math.round(n.duration * 4)}`)) on++;
        }
      }
      return on / all;
    };
    expect(onCells(true)).toBeGreaterThan(onCells(false));
  });

  it('with echo, a line 3 of other words keeps line 1\'s onsets more strictly', () => {
    const verse = loadPrecedentBank('hooks').find((p) => String(p.id) === '25-fast-edm-04')!;
    const words = ["You said don't make a fuss tonight", 'So I played it cool, acted like I forgot', "But your favorite cake's in the fridge", 'With a cheap little candle on top'];
    const [a, b, c] = words.map(syllables);
    const kept = (p: RecutPhrasing) => {
      const out = recutRhythm(verse, words, { bpm: 128, bars: 8, echo: true, phrasing: p });
      const on = (from: number, count: number, shift: number) => new Set(out.notes.slice(from, from + count).filter((x) => x.start - shift >= 0).map((x) => x.start - shift));
      const one = on(0, a!, 0);
      const three = on(a! + b!, c!, 16);
      return [...one].filter((v) => three.has(v)).length / new Set([...one, ...three]).size;
    };
    expect(kept(schlager(4))).toBeGreaterThanOrEqual(kept(phrasing(4)));
    expect(kept(schlager(4))).toBeGreaterThanOrEqual(0.6);
  });
});

describe('the Schlager pitch cost', () => {
  const chordAt = (beat: number) => (Math.floor(beat / 4) % 2 === 0 ? 'C' : 'G');
  it('costs a melody with fewer chord notes on beats 1 and 3, and one moving in thirds, more', () => {
    // On beats 1 and 3: C and E over C, G and D over G (chord notes), moving by steps.
    const on = [60, 62, 64, 65, 67, 65, 62, 64].map((midi, i) => ({ start: i, duration: 1, midi }));
    const fine = [60, 62, 64, 62, 67, 65, 62, 60].map((midi, i) => ({ start: i, duration: 1, midi }));
    const off = [62, 64, 65, 64, 69, 67, 64, 65].map((midi, i) => ({ start: i, duration: 1, midi }));
    const thirds = [60, 64, 67, 64, 67, 71, 67, 64].map((midi, i) => ({ start: i, duration: 1, midi }));
    expect(schlagerCost(off, 2, chordAt)).toBeGreaterThan(schlagerCost(fine, 2, chordAt));
    expect(schlagerCost(thirds, 2, chordAt)).toBeGreaterThan(schlagerCost(fine, 2, chordAt));
    expect(schlagerCost(on, 2, chordAt)).toBeGreaterThanOrEqual(0);
  });

  it('costs bars sung to the worn-out rhythm', () => {
    const bar = [[0, 1], [1, 0.5], [1.5, 1], [2.5, 1.5]] as const;
    const worn = [0, 1].flatMap((b) => bar.map(([s, d]) => ({ start: b * 4 + s, duration: d, midi: 64 })));
    const other = [0, 1].flatMap((b) => [[0, 1], [1, 0.5], [1.5, 1.5], [3, 1]].map(([s, d]) => ({ start: b * 4 + s!, duration: d!, midi: 64 })));
    const chordAtC = () => 'C';
    expect(schlagerCost(worn, 2, chordAtC)).toBeGreaterThan(schlagerCost(other, 2, chordAtC));
  });
});

describe('a fresh Schlager song with its words', () => {
  it('sings no sixteenths, and its lines start with pickups', () => {
    const base = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'D', bpm: 120, seed: 'schlager-feel-song' }));
    const chorus = ['If I could be boss for a day', "I'd tell everyone what to say", 'But I keep my mouth shut and smile', 'If I could be boss in some way'];
    const verse = ['I was at the coffee shop', 'You were in the corner spot', 'I was trying not to stare', 'You were looking pretty hot', 'Then you looked up and you smiled', 'I felt like a little child', 'I just turned and walked away', "But I'm feeling kinda wild"];
    const sungTypes = new Map<string, number>();
    for (const s of base.songStructure) {
      const sung = (base.arrangement[s.name]?.overrides?.['Vocal']?.bars ?? []).some((b) => Object.keys(b.notes ?? {}).length > 0);
      if (sung) sungTypes.set(s.name.replace(/\d+$/u, ''), s.bars.length);
    }
    const lyrics = Object.fromEntries([...sungTypes].map(([t, bars]) => [t, Array.from({ length: bars / 2 }, (_, k) => (t === 'chorus' ? chorus : verse)[k % (t === 'chorus' ? 4 : 8)]!)]));
    const song = applyLyricsFirst(base, lyrics);
    let lines = 0;
    let pickups = 0;
    for (const a of Object.values(song.arrangement)) {
      const bars = a.overrides?.['Vocal']?.bars ?? [];
      const notes = bars.flatMap((b, i) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => ({ start: i * 4 + Number.parseFloat(k), duration: (e as { duration: number }).duration }))));
      for (const n of notes) expect(n.duration).toBeGreaterThan(0.25);
      for (let line = 1; line * 2 < bars.length; line++) {
        const first = notes.filter((n) => n.start >= line * 8 - 1).sort((x, y) => x.start - y.start)[0];
        if (!first || first.start >= line * 8 + 8) continue;
        lines++;
        if (first.start < line * 8) pickups++;
      }
    }
    expect(lines).toBeGreaterThan(0);
    expect(pickups / lines).toBeGreaterThan(0.4);
  });
});
