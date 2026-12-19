// Melody, lyrics and recut in 3/4 and 6/8 (task 9 of docs/superpowers/plans/2026-12-19-three-four-six-eight): whole
// songs sing in the metre, every lead note inside its bar, most lines ending on a strong beat; Write melody and the
// lyrics-first lines on the 6/8 jig keep lines of two bars.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { beatsPerBar, beatStrength, lineBeats, lyricLines, parseSong, splitBeat, type Song, type TimeSignature } from '@casperaki/song-schema';

import { freshParamsOfGenre } from '../src/context.js';
import { generatorParams } from '../src/edits/track-edits.js';
import { lyricsFirstParts, sungSections, writeMelody } from '../src/edits/vocal-edits.js';
import { orchestrate } from '../src/orchestrate/index.js';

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

describe('Write melody and the lyrics-first lines on the 6/8 jig', () => {
  const jigFile = fileURLToPath(new URL('../../song-schema/test/fixtures/metre/jig-6-8.json', import.meta.url));
  const jig: Song = (() => {
    const song = JSON.parse(readFileSync(jigFile, 'utf8')) as Record<string, unknown>;
    return parseSong({ ...song, generator: { name: 'casperaki-brain', seed: 'jig', params: { genre: 'brightPop', key: song['key'], bpm: song['bpm'], timeSignature: '6/8', params: {} } } });
  })();
  const span = lineBeats('6/8');

  it('Write melody sings every sung section in lines of two 6/8 bars', () => {
    const out = writeMelody(jig);
    expect(out.timeSignature).toBe('6/8');
    const sections = sungSections(out);
    expect(sections.length).toBeGreaterThan(0);
    for (const s of sections) {
      const bars = out.songStructure.find((x) => x.name === s.name)!.bars.length;
      expect(s.lines.length).toBeLessThanOrEqual(Math.ceil((bars * beatsPerBar('6/8')) / span));
      s.lines.forEach((line) => {
        const at = Math.floor((line.at(-1)!.start + 1e-6) / span);
        // every note of the line in its two bars, a pickup of at most two beats before them
        for (const slot of line) expect(slot.start).toBeGreaterThanOrEqual(at * span - 2 - 1e-6);
        expect(line.at(-1)!.start).toBeLessThan((at + 1) * span);
      });
    }
  });

  it('the lyrics-first lines are one per two bars', () => {
    const params = generatorParams(writeMelody(jig));
    const generated = orchestrate(params);
    const parts = lyricsFirstParts(params);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      // the part's lines, one per two bars, are the lyric lines its sections sing (sungSections, in the 6/8 metre)
      const sung = sungSections(generated).filter((s) => s.type === p.type);
      expect(sung.length).toBeGreaterThan(0);
      for (const s of sung) {
        const bars = generated.songStructure.find((x) => x.name === s.name)!.bars.length;
        expect(p.lines * 2).toBeLessThanOrEqual(bars);
        expect(s.lines.length).toBeLessThanOrEqual(Math.ceil((bars * beatsPerBar('6/8')) / span));
      }
    }
  });
});
