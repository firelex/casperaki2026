// Melody, lyrics and recut in 3/4 and 6/8 (task 9 of docs/superpowers/plans/2026-12-19-three-four-six-eight): whole
// songs sing in the metre, every lead note inside its bar, most lines ending on a strong beat; Write melody and the
// lyrics-first lines on the 6/8 jig keep lines of two bars.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { beatsPerBar, beatStrength, FOUR_FOUR, lineBeats, lyricLines, parseSong, splitBeat, type Song, type TimeSignature } from '@casperaki/song-schema';

import { freshParamsOfGenre } from '../src/context.js';
import { generatorParams } from '../src/edits/track-edits.js';
import { applyLyricsFirst, lyricsFirstParts, sungSections, writeMelody } from '../src/edits/vocal-edits.js';
import { orchestrate } from '../src/orchestrate/index.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import { buildVocalScaffolding } from '../src/vocals/scaffolding.js';

const SEEDS = 30;
const LEAD = 'Vocal';

/** Every lead note of the song (bar index, bar beat key) and every lyric line's last note. */
function leadOf(song: Song, ts: TimeSignature): { keys: { bar: number; beat: number }[]; ends: number[] } {
  const keys: { bar: number; beat: number }[] = [];
  const ends: number[] = [];
  for (const seg of song.songStructure) {
    const bars = song.arrangement[seg.name]?.overrides?.[LEAD]?.bars;
    if (!bars) continue;
    bars.forEach((b, bar) => {
      for (const k of Object.keys(b.notes ?? {})) keys.push({ bar, beat: Number.parseFloat(k) });
    });
    for (const line of lyricLines(bars, ts)) ends.push(line.at(-1)!.start);
  }
  return { keys, ends };
}

describe.each([
  { genre: 'ballad', ts: '3/4' as const, bpm: 80 },
  { genre: 'brightPop', ts: '6/8' as const, bpm: 120 },
])('$genre in $ts', ({ genre, ts, bpm }) => {
  const songs = Array.from({ length: SEEDS }, (_, i) => orchestrate(freshParamsOfGenre({ genre, key: 'C', bpm, seed: `metre-vocals-${i}`, timeSignature: ts, allowAnyMetre: true })));

  it(`generates over ${SEEDS} seeds, every song in ${ts} with a sung lead`, () => {
    for (const song of songs) {
      expect(song.timeSignature).toBe(ts);
      expect(leadOf(song, ts).keys.length).toBeGreaterThan(0);
    }
  });

  it('every lead note starts inside its bar (a pickup only before the first bar)', () => {
    const per = beatsPerBar(ts);
    for (const song of songs) {
      for (const { bar, beat } of leadOf(song, ts).keys) {
        expect(beat).toBeLessThan(per);
        if (bar > 0) expect(beat).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('at least 70% of the lyric lines end on a strong or medium beat of the metre', () => {
    const ends = songs.flatMap((song) => leadOf(song, ts).ends);
    const strong = ends.filter((start) => beatStrength(ts, splitBeat(ts, start).beat) !== 'weak');
    expect(strong.length / ends.length).toBeGreaterThanOrEqual(0.7);
  });
});

describe.each([
  { name: 'jig', file: 'jig-6-8.json', genre: 'brightPop', ts: '6/8' as const, lineBars: 2 },
  { name: 'waltz', file: 'waltz-3-4.json', genre: 'ballad', ts: '3/4' as const, lineBars: 4 },
])('Write melody and the lyrics-first lines on the $ts $name', ({ name, file, genre, ts, lineBars }) => {
  const fixture = fileURLToPath(new URL(`../../song-schema/test/fixtures/metre/${file}`, import.meta.url));
  const song: Song = (() => {
    const raw = JSON.parse(readFileSync(fixture, 'utf8')) as Record<string, unknown>;
    return parseSong({ ...raw, generator: { name: 'casperaki-brain', seed: name, params: { genre, key: raw['key'], bpm: raw['bpm'], timeSignature: ts, params: {} } } });
  })();
  const span = lineBeats(ts);

  it(`a lyric line is ${lineBars} bars`, () => {
    expect(span / beatsPerBar(ts)).toBe(lineBars);
  });

  it(`Write melody sings every sung section in lines of ${lineBars} bars`, () => {
    const out = writeMelody(song);
    expect(out.timeSignature).toBe(ts);
    const sections = sungSections(out);
    expect(sections.length).toBeGreaterThan(0);
    for (const s of sections) {
      const bars = out.songStructure.find((x) => x.name === s.name)!.bars.length;
      expect(s.lines.length).toBe(bars / lineBars);
      s.lines.forEach((line, i) => {
        // line i: every note in its bars, a pickup of at most two beats before them
        for (const slot of line) {
          expect(slot.start).toBeGreaterThanOrEqual(i * span - 2 - 1e-6);
          expect(slot.start).toBeLessThan((i + 1) * span);
        }
      });
    }
  });

  it(`the lyrics-first lines are one per ${lineBars} bars of the chosen melody, and the sections sing as many`, () => {
    const params = generatorParams(writeMelody(song));
    const generated = orchestrate(params);
    const chosen = chosenMelodiesOf(generatorParams(generated).params);
    const parts = lyricsFirstParts(params);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      const melody = Object.entries(chosen).find(([part]) => part.replace(/\d+$/u, '') === p.type)?.[1];
      expect(melody).toBeDefined();
      expect(p.lines).toBe(melody!.bars / lineBars);
      const sung = sungSections(generated).filter((s) => s.type === p.type);
      expect(sung.length).toBeGreaterThan(0);
      for (const s of sung) {
        const bars = generated.songStructure.find((x) => x.name === s.name)!.bars.length;
        expect(s.lines.length).toBe(bars / lineBars);
        if (bars === melody!.bars) expect(s.lines.length).toBe(p.lines);
      }
    }
  });

  it('Write lyrics (lyrics first) sings the words given, one line per lyric line of the metre', () => {
    const melodied = writeMelody(song);
    const parts = lyricsFirstParts(generatorParams(melodied));
    const words = ['sing it out tonight', 'under city lights', 'hold me till the end', 'here we go again'];
    const lyrics = Object.fromEntries(parts.map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => words[i % words.length]!)]));
    const out = applyLyricsFirst(melodied, lyrics);
    expect(out.timeSignature).toBe(ts);
    const sung = sungSections(out);
    expect(sung.length).toBeGreaterThan(0);
    for (const s of sung) {
      const bars = out.songStructure.find((x) => x.name === s.name)!.bars.length;
      expect(s.lines.length).toBe(bars / lineBars);
      for (const w of s.words) expect(words.map((x) => x.replace(/\s/gu, '').toLowerCase())).toContain(w.replace(/[\s-]/gu, '').toLowerCase());
    }
  });
});

describe('the vocal scaffolding in bars of the metre', () => {
  // A note held to the end of a three-beat bar, then one on the next downbeat: the second carries the melody on.
  const result = {
    segments: [
      {
        segmentName: 'verse1',
        bars: [
          { notes: { '2.0': [{ type: 'vocalNote', note: 60, duration: 1 }] } },
          { notes: { '0.0': [{ type: 'vocalNote', note: 62, duration: 0.5 }] } },
        ],
      },
    ],
  } as unknown as Parameters<typeof buildVocalScaffolding>[0];
  const second = (ts: TimeSignature) => buildVocalScaffolding(result, ts)[0]!.lines[0]![1]!;

  it('counts a bar as three beats in 3/4 and 6/8 and four in 4/4', () => {
    expect(second('3/4').noteIsContinuationOfMelody).toBe(true);
    expect(second('6/8').noteIsContinuationOfMelody).toBe(true);
    expect(second(FOUR_FOUR).noteIsContinuationOfMelody).toBe(false);
  });
});

describe('EDM melodies in 3/4 and 6/8 (allowAnyMetre): a chorus a verse can lie under, placed where it can be sung', () => {
  // Seeds of the task 21 sweep that failed: a chorus over the highest a verse can lie under (chosen without weighing the
  // register, then a verse that weighs it had no lift), and charts whose best placement put the tune over EDM's top
  // note, so no chorus could be sung.
  const CASES = [
    { ts: '3/4' as const, key: 'A', bpm: 142, seed: 'metre-sweep-edm-3/4-47' },
    { ts: '3/4' as const, key: 'G', bpm: 119, seed: 'metre-sweep-edm-3/4-28' },
    { ts: '6/8' as const, key: 'Eb', bpm: 145, seed: 'metre-sweep-edm-6/8-12' },
    { ts: '6/8' as const, key: 'F', bpm: 137, seed: 'metre-sweep-edm-6/8-42' },
  ];
  it.each(CASES)('edm $ts in $key at $bpm ($seed) sings every section, its notes inside their bars', ({ ts, key, bpm, seed }) => {
    const song = orchestrate(freshParamsOfGenre({ genre: 'edm', key, bpm, seed, timeSignature: ts, allowAnyMetre: true }));
    const { keys } = leadOf(song, ts);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(k.beat).toBeLessThan(beatsPerBar(ts));
  });
});
