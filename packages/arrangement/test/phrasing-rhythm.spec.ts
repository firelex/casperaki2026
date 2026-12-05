import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, sungSections } from '../src/index.js';
import { measureRhythm } from '../src/vocals/catchy/measure.js';
import { rhythmHabits } from '../src/vocals/catchy/phrasing-habits.js';
import { rhythmBankFor } from '../src/vocals/precedents.js';
import { SIXTEENTHS_ALLOWED } from '../src/vocals/recut.js';

const LINES = ['I left the porch light on for you', 'The city sleeps but I am wide awake', 'Your name is on my lips again', 'We danced until the morning came'];
const worded = (song: Song) => applyLyricsFirst(song, Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => LINES[i % 4]!)])));

/** The mean rhythm measures of the songs' sung verses and choruses. */
function measured(songs: readonly Song[]) {
  const rows: ReturnType<typeof measureRhythm>[] = [];
  for (const song of songs) {
    for (const s of sungSections(song)) {
      if (s.type !== 'verse' && s.type !== 'chorus') continue;
      const bars = song.arrangement[s.name]!.overrides['Vocal']?.bars;
      if (!bars) continue;
      const notes = bars.flatMap((b, k) => Object.entries(b.notes ?? {}).map(([at, n]) => ({ start: k * 4 + Number(at), duration: n![0]!.duration, midi: (n![0] as { note: number }).note }))).sort((a, b) => a.start - b.start);
      rows.push(measureRhythm(notes, bars.length));
    }
  }
  const mean = (k: keyof (typeof rows)[number]) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
  return { eighths: mean('eighths'), eighthRuns: mean('eighthRuns'), dotted: mean('dotted'), sixteenths: mean('sixteenths') };
}

describe('songs made with phrasing', () => {
  it('sixteenths are allowed (owner 2026-12-05; false puts the old rule back)', () => {
    expect(SIXTEENTHS_ALLOWED).toBe(true);
  });

  for (const genre of ['organicVibes', 'brightPop'] as const) {
    it(`${genre}: eighths, runs of eighths and dotted notes come within the rhythm bank's range at the song's tempo`, () => {
      const bpm = 112;
      const songs = Array.from({ length: 12 }, (_, i) => worded(orchestrate(freshGenerateParams({ genre, key: 'E', bpm, seed: `rh${i}` }))));
      const ours = measured(songs);
      const want = rhythmHabits(rhythmBankFor(genre, 'chorus'), bpm).measures;
      for (const k of ['eighths', 'eighthRuns', 'dotted'] as const) {
        const { mean, sd } = want[k]!;
        expect(Math.abs(ours[k] - mean), `${k}: ours ${ours[k].toFixed(2)}, precedents ${mean.toFixed(2)} ± ${sd.toFixed(2)}`).toBeLessThanOrEqual(sd);
      }
      expect(ours.sixteenths).toBeGreaterThan(0);
    });
  }

  it('a song at a tempo with too few precedents near it gets no density habits', () => {
    const habits = rhythmHabits('rhythmic-ballad', 200);
    expect(habits.measures.notesPerBar).toBeUndefined();
    expect(habits.measures.sixteenths).toBeUndefined();
    expect(habits.measures.eighths).toBeDefined();
  });
});
