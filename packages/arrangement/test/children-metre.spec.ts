// Children's songs in 3/4 and 6/8 (task 20 of docs/superpowers/plans/2026-12-19-three-four-six-eight): the children's
// genre draws its metre per fresh song (half 4/4, 3 in 10 3/4, 2 in 10 6/8), every kind sings and plays in it with its
// own intent (the wind-down kind's soft shaker and heartbeat kick, moving keys and sparse answers, owner 2026-12-19),
// the verses follow one stored tune, most lyric lines end on a strong beat, and New melody and Write melody work on
// every sung section type. A seed whose draw lands on 4/4 makes the song it made before the metres were listed.
import { describe, expect, it } from 'vitest';
import { beatsPerBar, beatsPerPulse, beatStrength, CHILDREN_KINDS, lyricLines, splitBeat, timeSignatureOf, type Song, type TimeSignature } from '@casperaki/song-schema';

import { applyLyricsFirst, childrenTunes, childrenTuneSyllables, freshGenerateParams, generatorParams, lyricsFirstParts, newMelody, newRhythm, orchestrate, sungSections, TrackEditError, tuneChanges, writeMelody } from '../src/index.js';
import { drawTimeSignature, freshParamsWithMetres } from '../src/context.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import { actionGapsOkOn, childrenMelodyOkIn } from '../src/vocals/catchy/children-rules.js';
import { isDerivedTune, steppedLine } from '../src/vocals/catchy/children-metre-shapes.js';
import { tuneLinesIn } from '../src/vocals/catchy/children-words.js';
import { metreGrid } from '../src/vocals/catchy/measure.js';

const SONGS = 300;
const METRES = ['3/4', '6/8'] as const;
const KEYS = ['C', 'G', 'D', 'A', 'F', 'Bb', 'Eb', 'E'];
const EPS = 1e-6;
const KICK = 36, SNARE = 38, CLAP = 39, HAT = 42, SHAKER = 70;

// 300 fresh children's songs over seeds, every one generated (the songs below are these).
const drawn: { seed: string; ts: TimeSignature; song: Song }[] = [];
for (let i = 0; i < SONGS; i++) {
  const seed = `chm-${i}`;
  // keys and tempos spread (a kind moves a tempo outside its range into it)
  const song = orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % KEYS.length]!, bpm: 60 + ((i * 7) % 67), seed }));
  drawn.push({ seed, ts: timeSignatureOf(song), song });
}
const songsOf = (kind: string, ts: TimeSignature) => drawn.filter((d) => d.song.genre === kind && d.ts === ts).map((d) => d.song);
const label = (song: Song) => `${String(song.generator?.seed)} ${song.genre} ${timeSignatureOf(song)}`;

type Ev = { note?: unknown; duration?: number };
/** Every event of a track in the song, at its beat from the song's start, in the song's bars. */
function events(song: Song, track: string): { at: number; e: Ev }[] {
  const per = beatsPerBar(timeSignatureOf(song));
  const out: { at: number; e: Ev }[] = [];
  let start = 0;
  for (const s of song.songStructure) {
    const bars = (song.arrangement[s.name]!.overrides[track] as { bars?: { notes?: Record<string, Ev[]> }[] } | undefined)?.bars ?? [];
    bars.forEach((bar, b) => {
      for (const [key, evs] of Object.entries(bar.notes ?? {})) for (const e of evs ?? []) out.push({ at: start + b * per + Number.parseFloat(key), e });
    });
    start += s.bars.length * per;
  }
  return out.sort((x, y) => x.at - y.at);
}
const drumMidis = (song: Song) => new Set(events(song, 'Drums').map(({ e }) => e.note as number));
const fillCount = (song: Song) => song.songStructure.reduce((n, s) => n + Object.keys(song.arrangement[s.name]!.fills ?? {}).length, 0);

/** The lead's lyric lines' last notes, as the metre cuts them. */
function lineEnds(song: Song): { strong: number; all: number } {
  const ts = timeSignatureOf(song);
  let strong = 0;
  let all = 0;
  for (const seg of song.songStructure) {
    const bars = song.arrangement[seg.name]?.overrides?.['Vocal']?.bars;
    if (!bars) continue;
    for (const line of lyricLines(bars, ts)) {
      all++;
      if (beatStrength(ts, splitBeat(ts, line.at(-1)!.start).beat) !== 'weak') strong++;
    }
  }
  return { strong, all };
}

/** Words for every lyrics-first part: each line as many syllables as its tune's line has notes. */
function wordsOn(song: Song): Record<string, string[]> {
  const WORDS = ['clap', 'your', 'hands', 'and', 'stamp', 'feet', 'jump', 'up', 'high', 'spin', 'round', 'now'];
  const tunes = childrenTuneSyllables(song);
  return Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p, k) => [p.part, tunes[p.type]!.map((n, i) => Array.from({ length: n }, (_, j) => WORDS[(k + i + j) % WORDS.length]!).join(' '))]));
}

describe("children's songs in 3/4 and 6/8", () => {
  it(`${SONGS} fresh children's songs draw all three metres near their chances (half 4/4, 3 in 10 3/4, 2 in 10 6/8) and generate without error`, () => {
    const counts: Record<string, number> = {};
    for (const d of drawn) counts[d.ts] = (counts[d.ts] ?? 0) + 1;
    expect(Object.keys(counts).sort()).toEqual(['3/4', '4/4', '6/8']);
    // within about 3 standard deviations of 150, 90 and 60
    expect(counts['4/4']).toBeGreaterThanOrEqual(125);
    expect(counts['4/4']).toBeLessThanOrEqual(175);
    expect(counts['3/4']).toBeGreaterThanOrEqual(66);
    expect(counts['3/4']).toBeLessThanOrEqual(114);
    expect(counts['6/8']).toBeGreaterThanOrEqual(40);
    expect(counts['6/8']).toBeLessThanOrEqual(80);
    // and every kind in every metre
    for (const kind of CHILDREN_KINDS) for (const ts of METRES) expect(songsOf(kind, ts).length, `${kind} ${ts}`).toBeGreaterThanOrEqual(8);
  });

  it('every kind lists the same metres, and the bare children genre lists them too', () => {
    for (const kind of CHILDREN_KINDS) for (const seed of ['m-1', 'm-2']) expect(['4/4', '3/4', '6/8']).toContain(drawTimeSignature(kind, seed));
    expect(() => drawTimeSignature('children', 'm-1')).not.toThrow();
  });

  it('a seed whose metre draw lands on 4/4 makes the song it made before the metres were listed (the snapshot seeds among them)', () => {
    for (const kind of CHILDREN_KINDS) for (const seed of ['snap-1', 'snap-2', 'snap-3']) expect(drawTimeSignature(kind, seed), `${kind} ${seed}`).toBe('4/4');
    let common = 0;
    for (let i = 0; i < 60; i++) {
      const chosen = { genre: 'children', key: 'C', bpm: 100, seed: `chm-4-${i}` };
      const now = freshGenerateParams(chosen);
      if (now.timeSignature !== undefined) continue;
      common++;
      // the same params as with no metres listed (freshParamsWithMetres without a list: common time, nothing drawn)
      expect(now, chosen.seed).toEqual(freshParamsWithMetres({ ...chosen, genre: now.genre, bpm: now.bpm }, undefined));
    }
    expect(common).toBeGreaterThan(20);
  });

  it('a 6/8 song sings the 6/8 children profile; its verses follow one stored 6/8 tune, before words and after', () => {
    let verses = 0;
    for (const kind of CHILDREN_KINDS) {
      for (const song of songsOf(kind, '6/8').slice(0, 4)) {
        const tune = childrenTunes(song).verse;
        if (!tune) continue;
        expect(generatorParams(song).timeSignature).toBe('6/8');
        // before words: every verse sings the tune itself
        const chosen = chosenMelodiesOf(generatorParams(song).params);
        expect(chosen['verse']!.notes, label(song)).toEqual(tune.notes);
        // after words (a syllable more or fewer on some lines): every verse within 2 splits or merges a line of the tune
        const words = wordsOn(song);
        const worded = applyLyricsFirst(song, words);
        const lines = tuneLinesIn('6/8', tune.notes, tune.bars);
        expect(childrenTunes(worded).verse, label(song)).toEqual(tune);
        const after = chosenMelodiesOf(generatorParams(worded).params);
        for (const part of Object.keys(words).filter((p) => p.startsWith('verse'))) {
          verses++;
          const own = tuneLinesIn('6/8', after[part]!.notes, after[part]!.bars);
          expect(own.length, `${label(song)} ${part}`).toBe(lines.length);
          own.forEach((l, i) => expect(tuneChanges(lines[i]!, l), `${label(song)} ${part} line ${i + 1}`).toBeLessThanOrEqual(2));
        }
      }
    }
    expect(verses).toBeGreaterThan(4);
  });

  it('every sung section keeps the toddler melody rules (the step share the metre\'s transcriptions measure), and an action song its gaps, on the metre lines', () => {
    for (const kind of CHILDREN_KINDS) {
      for (const ts of METRES) {
        for (const song of songsOf(kind, ts)) {
          const chosen = chosenMelodiesOf(generatorParams(song).params);
          for (const [part, m] of Object.entries(chosen)) {
            expect(childrenMelodyOkIn(ts, m.notes), `${label(song)} ${part}`).toEqual({ ok: true });
            const tuneType = Object.keys(childrenTunes(song)).includes('verse') ? 'verse' : 'chorus';
            if (kind === 'childrenAction' && part === tuneType) expect(actionGapsOkOn(metreGrid(ts, ts === '3/4' ? 4 : 2), m.notes, m.bars), `${label(song)} ${part}`).toEqual({ ok: true });
          }
        }
      }
    }
  });

  it("a fresh song sings the owner's tunes (the tunes made from their lines are extra material): in every kind and metre at least 90% of its melodies", () => {
    for (const kind of CHILDREN_KINDS) {
      for (const ts of METRES) {
        const ids = songsOf(kind, ts).flatMap((song) => Object.values(chosenMelodiesOf(generatorParams(song).params)).map((m) => m.shape.id));
        const owners = ids.filter((id) => !isDerivedTune(id)).length;
        expect(owners / ids.length, `${kind} ${ts}: ${owners} of ${ids.length}`).toBeGreaterThanOrEqual(0.9);
      }
    }
  });

  it('a stepped line keeps its rises and falls a step each, and ends on the original\'s last note', () => {
    // degrees 0, 4, 3 in C (C, G, F): a leap up then a step down become a step up then a step down, landing on F
    const line = [60, 67, 65].map((midi) => ({ midi, duration: 1 }));
    expect(steppedLine(line).map((n) => n.midi)).toEqual([65, 67, 65]);
    // a repeated note stays; the cadence is the original's (E, E, C, D: degrees 2, 2, 0, 1 → 1, 1, 0, 1, moved to end on D)
    expect(steppedLine([64, 64, 60, 62].map((midi) => ({ midi, duration: 1 }))).map((n) => n.midi)).toEqual([62, 62, 60, 62]);
  });

  it('at least 70% of the lyric lines end on a strong or medium beat, in every kind and metre', () => {
    for (const kind of CHILDREN_KINDS) {
      for (const ts of METRES) {
        const ends = songsOf(kind, ts).map(lineEnds).reduce((a, x) => ({ strong: a.strong + x.strong, all: a.all + x.all }), { strong: 0, all: 0 });
        expect(ends.all, `${kind} ${ts}`).toBeGreaterThan(0);
        expect(ends.strong / ends.all, `${kind} ${ts}: ${ends.strong} of ${ends.all}`).toBeGreaterThanOrEqual(0.7);
      }
    }
  });

  it('New melody (before and after words) and Write melody work on every sung section type, in every kind and metre', () => {
    let edits = 0;
    for (const kind of CHILDREN_KINDS) {
      for (const ts of METRES) {
        for (const song of songsOf(kind, ts).slice(0, 5)) {
          const types = [...new Set(sungSections(song).map((s) => s.type))];
          expect(types.length, label(song)).toBeGreaterThan(0);
          const worded = applyLyricsFirst(song, wordsOn(song));
          for (const type of types) {
            for (const from of [song, worded]) {
              const next = newMelody(from, type);
              expect(timeSignatureOf(next.song)).toBe(ts);
              edits++;
            }
          }
          const written = writeMelody(song);
          const rewritten = writeMelody(written);
          expect(timeSignatureOf(rewritten)).toBe(ts);
          edits += 2;
        }
      }
    }
    expect(edits).toBeGreaterThan(80);
  }, 600_000);

  it('New rhythm works on every sung section type of worded songs in every kind and metre (an action song keeps its gaps); a refusal is the typed 409', () => {
    let tried = 0;
    let refused = 0;
    const worked = new Set<string>();
    for (const kind of CHILDREN_KINDS) {
      for (const ts of METRES) {
        for (const song of songsOf(kind, ts).slice(0, 5)) {
          const worded = applyLyricsFirst(song, wordsOn(song));
          const tuneType = Object.keys(childrenTunes(song)).includes('verse') ? 'verse' : 'chorus';
          for (const type of [...new Set(sungSections(song).map((s) => s.type))]) {
            tried++;
            let next: Song;
            try {
              next = newRhythm(worded, type);
            } catch (err) {
              expect(err, `${label(song)} ${type}`).toBeInstanceOf(TrackEditError);
              expect((err as TrackEditError).status).toBe(409);
              refused++;
              continue;
            }
            worked.add(`${kind} ${ts} ${type}`);
            expect(timeSignatureOf(next)).toBe(ts);
            const chosen = chosenMelodiesOf(generatorParams(next).params);
            for (const [part, m] of Object.entries(chosen)) {
              if (!part.startsWith(type)) continue;
              expect(childrenMelodyOkIn(ts, m.notes), `${label(song)} ${part}`).toEqual({ ok: true });
              if (kind === 'childrenAction' && type === tuneType) expect(actionGapsOkOn(metreGrid(ts, ts === '3/4' ? 4 : 2), m.notes, m.bars), `${label(song)} ${part}`).toEqual({ ok: true });
            }
          }
        }
        for (const type of ['verse', 'chorus']) if (songsOf(kind, ts).slice(0, 5).some((song) => sungSections(song).some((s) => s.type === type))) expect(worked.has(`${kind} ${ts} ${type}`), `${kind} ${ts} ${type}`).toBe(true);
      }
    }
    // measured: a few in a hundred (no rhythm of the metre data keeps the strong beats or the steps on the tune's pitches)
    expect(refused / tried, `${refused} of ${tried} refused`).toBeLessThanOrEqual(0.1);
  }, 600_000);

  it('action songs: drums play only kick, snare, clap, shaker and closed hat, no fills', () => {
    for (const ts of METRES) {
      for (const song of songsOf('childrenAction', ts)) {
        const midis = drumMidis(song);
        expect(midis.size, label(song)).toBeGreaterThan(0);
        expect([...midis].filter((m) => ![KICK, SNARE, CLAP, SHAKER, HAT].includes(m)), label(song)).toEqual([]);
        expect(fillCount(song), label(song)).toBe(0);
      }
    }
  });

  it('listening songs: drums play only shaker and clap, no fills', () => {
    for (const ts of METRES) {
      for (const song of songsOf('childrenListening', ts)) {
        const midis = drumMidis(song);
        expect(midis.has(SHAKER), label(song)).toBe(true);
        expect([...midis].filter((m) => ![CLAP, SHAKER].includes(m)), label(song)).toEqual([]);
        expect(fillCount(song), label(song)).toBe(0);
      }
    }
  });

  it('wind-down songs: a soft shaker and a heartbeat kick only, no snare, clap or fills (owner 2026-12-19)', () => {
    for (const ts of METRES) {
      for (const song of songsOf('childrenWindDown', ts)) {
        const midis = drumMidis(song);
        expect(midis.has(SHAKER), label(song)).toBe(true);
        expect([...midis].filter((m) => ![KICK, SHAKER].includes(m)), label(song)).toEqual([]);
        expect(fillCount(song), label(song)).toBe(0);
      }
    }
  });

  it('wind-down songs: the keys move: a note start on every beat of every bar they play (on every pulse beside the finger-picked guitar), never a chord held through the bar', () => {
    let bars = 0;
    for (const ts of METRES) {
      const per = beatsPerBar(ts);
      for (const song of songsOf('childrenWindDown', ts)) {
        for (const s of song.songStructure) {
          const keys = (song.arrangement[s.name]!.overrides.Keys as { bars?: { notes?: Record<string, Ev[]> }[] } | undefined)?.bars ?? [];
          // Where the guitar picks the same rolling eighths, the clash rules (arrangement-polish/clashes.ts) calm the keys
          // to one note a pulse; the guitar moves for them (children-lively.spec.ts).
          const need = song.arrangement[s.name]!.instruments.Guitar === true ? per / beatsPerPulse(ts) : per;
          for (const [b, bar] of keys.entries()) {
            const starts = Object.entries(bar.notes ?? {}).filter(([, evs]) => (evs ?? []).length > 0);
            if (starts.length === 0) continue;
            bars++;
            const where = `${label(song)} ${s.name} bar ${b + 1}`;
            expect(starts.length, where).toBeGreaterThanOrEqual(need);
            for (const [, evs] of starts) if (evs!.length >= 2) expect(Math.max(...evs!.map((e) => e.duration ?? 0)), where).toBeLessThan(per - EPS);
          }
        }
      }
    }
    expect(bars).toBeGreaterThan(50);
  });

  it('wind-down songs answer sparsely: clearly fewer answers per sung bar than action songs, in each metre', () => {
    const perSungBar = (song: Song) => {
      const sungBars = song.songStructure
        .filter((s) => ((song.arrangement[s.name]!.overrides.Vocal as { bars?: { notes?: Record<string, unknown[]> }[] } | undefined)?.bars ?? []).some((b) => Object.keys(b.notes ?? {}).length > 0))
        .reduce((n, s) => n + s.bars.length, 0);
      return events(song, 'Orchestral').length / sungBars;
    };
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    for (const ts of METRES) {
      const action = median(songsOf('childrenAction', ts).map(perSungBar));
      const windDown = median(songsOf('childrenWindDown', ts).map(perSungBar));
      expect(action, ts).toBeGreaterThan(0);
      expect(windDown, `${ts}: wind-down ${windDown.toFixed(2)} vs action ${action.toFixed(2)} answers per sung bar`).toBeLessThanOrEqual(0.25 * action); // measured 0.18 (3/4) and 0.11 (6/8) of action's
    }
  });
});
