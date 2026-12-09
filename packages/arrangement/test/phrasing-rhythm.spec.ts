import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, sungSections } from '../src/index.js';
import { measureRhythm } from '../src/vocals/catchy/measure.js';
import { rhythmHabits } from '../src/vocals/catchy/phrasing-habits.js';
import { rhythmBankFor } from '../src/vocals/precedents.js';
import { PROFILE_PARAM } from '../src/vocals/catchy/melody-profile.js';
import { SIXTEENTHS_ALLOWED, SIXTEENTHS_PARAM } from '../src/vocals/recut.js';

// Songs made before the melody profiles (2026-12-09 every genre has one): the older phrasing these tests measure.
const beforeProfiles = (p: ReturnType<typeof freshGenerateParams>) => ({ ...p, params: { ...p.params, [PROFILE_PARAM]: false, [SIXTEENTHS_PARAM]: SIXTEENTHS_ALLOWED } });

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
      const songs = Array.from({ length: 12 }, (_, i) => worded(orchestrate(beforeProfiles(freshGenerateParams({ genre, key: 'E', bpm, seed: `rh${i}` })))));
      const ours = measured(songs);
      const want = rhythmHabits(rhythmBankFor(genre, 'chorus'), bpm).measures;
      for (const k of ['eighths', 'eighthRuns', 'dotted'] as const) {
        const { mean, sd } = want[k]!;
        expect(Math.abs(ours[k] - mean), `${k}: ours ${ours[k].toFixed(2)}, precedents ${mean.toFixed(2)} ± ${sd.toFixed(2)}`).toBeLessThanOrEqual(sd);
      }
      expect(ours.sixteenths).toBeGreaterThan(0);
    });
  }

  it('a sixteenth carries only a syllable that ends on its vowel, whatever it starts with (and unstressed, as before) (owner 2026-12-05: "only allowing vowels on sixteenth notes", "the note has to end on a vowel. It can start with a consonant")', () => {
    const heavy: string[] = [];
    let sixteenths = 0;
    for (const genre of ['brightPop', 'edm'] as const) {
      for (let i = 0; i < 4; i++) {
        const song = worded(orchestrate(freshGenerateParams({ genre, key: 'E', bpm: 124, seed: `light${i}` })));
        for (const s of sungSections(song)) {
          for (const b of song.arrangement[s.name]!.overrides['Vocal']?.bars ?? []) {
            for (const n of Object.values(b.notes ?? {}).flat() as { duration: number; fullWord?: string; vocaloidPhonemes?: string[] }[]) {
              if (n.duration !== 0.25 || !n.vocaloidPhonemes) continue;
              sixteenths++;
              const ph = n.vocaloidPhonemes;
              const v = ph.findIndex((p) => /\d$/u.test(p));
              if (v !== ph.length - 1) heavy.push(`${n.fullWord} (${ph.join(' ')})`);
            }
          }
        }
      }
    }
    expect(sixteenths).toBeGreaterThan(0); // sixteenths stay (owner 2026-12-05: "Keep allowing sixteenths")
    expect(heavy).toEqual([]);
  });

  it('a song at a tempo with too few precedents near it gets no density habits', () => {
    const habits = rhythmHabits('rhythmic-ballad', 200);
    expect(habits.measures.notesPerBar).toBeUndefined();
    expect(habits.measures.sixteenths).toBeUndefined();
    expect(habits.measures.eighths).toBeDefined();
  });
});
