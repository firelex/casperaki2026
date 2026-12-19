// Songs made in a melody style (docs/superpowers/specs/2026-12-05-melody-styles-design.md).
import type { Song } from '@casperaki/song-schema';
import { genreTempoRange, type SongGenre } from '@casperaki/song-schema/genres';
import { MELODY_STYLE_PARAM, MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricLines, lyricsFirstParts, newMelody, newRhythm, orchestrate, sungSections } from '../src/index.js';
import { generatorContext } from '../src/context.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import { melodyStyleOf } from '../src/vocals/catchy/params.js';
import { loadHabits } from '../src/vocals/catchy/habits.js';
import { loadStyleHooks } from '../src/vocals/catchy/hooks.js';
import { lineForm, measureMelody, precedentNotes, type Measure, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { loadMelodyStyles } from '../src/vocals/catchy/styles.js';
import { bankSections } from '../src/vocals/catchy/profile-rules.js';
import { loadProfile } from '../src/vocals/catchy/melody-profile.js';

const GENRES: readonly SongGenre[] = ['casperakiPop', 'brightPop', 'edm', 'organicVibes', 'ballad', 'schlager', 'latin', 'rock', 'urban', 'casperakiPopBubblegum', 'casperakiPopCandidate', 'casperakiDanceExtended'];
const make = (genre: SongGenre, melodyStyle: MelodyStyle, seed: string, bpm = genreTempoRange(genre).defaultBpm) =>
  orchestrate(freshGenerateParams({ genre, key: 'C', bpm, seed, params: { [MELODY_STYLE_PARAM]: melodyStyle } }));
const chorus = (song: Song): { notes: MelodyNote[]; bars: number } => {
  const name = sungSections(song).find((s) => s.type === 'chorus')!.name;
  const bars = song.arrangement[name]!.overrides['Vocal']!.bars!;
  return { bars: bars.length, notes: bars.flatMap((b, i) => Object.entries(b.notes ?? {}).map(([at, n]) => ({ start: i * 4 + Number(at), duration: n![0]!.duration, midi: (n![0] as { note: number }).note }))) };
};
const shapeIds = (song: Song, type: string) => Object.entries(chosenMelodiesOf(generatorParams(song).params)).filter(([part]) => part.startsWith(type)).map(([, m]) => String(m.shape.id));

const WORDS = ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'];
const worded = (song: Song) =>
  applyLyricsFirst(song, Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => WORDS[i % 4]!)])));

describe('Schlager songs', () => {
  it('are in the Schlager style unless another is picked, and older ones are not', () => {
    const fresh = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'C', bpm: 124, seed: 'sch1' }));
    expect(melodyStyleOf(generatorContext(generatorParams(fresh)))).toBe('schlager');
    const picked = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'C', bpm: 124, seed: 'sch1', params: { [MELODY_STYLE_PARAM]: 'smoothFlow' } }));
    expect(melodyStyleOf(generatorContext(generatorParams(picked)))).toBe('smoothFlow');
    const p = freshGenerateParams({ genre: 'schlager', key: 'C', bpm: 124, seed: 'sch1' });
    delete (p.params as Record<string, unknown>)['phrasing'];
    expect(melodyStyleOf(generatorContext(generatorParams(orchestrate(p))))).toBeUndefined();
  });
});

/** What tells each style apart from Catchy hook. */
const TELLS: Readonly<Record<MelodyStyle, readonly Measure[]>> = {
  shortAndSweet: ['notesPerBar', 'pitchRepeat', 'lineRest'],
  oneLineLoop: ['pitchRepeat'],
  growingTune: ['pitchRepeat', 'rhythmRepeat', 'range'],
  smoothFlow: ['pitchRepeat', 'lineRest'],
  schlager: ['lineRest', 'notesPerBar'],
};

describe.each(MELODY_STYLES)('songs in %s', (style) => {
  it('sound like the style, not like Catchy hook', () => {
    const songs = Array.from({ length: 48 }, (_, i) => make(GENRES[i % GENRES.length]!, style, `tell${i}`));
    expect(new Set(songs.flatMap((s) => shapeIds(s, 'chorus'))).size, 'different choruses').toBeGreaterThan(15);
    const measured = songs.map(chorus).map(({ notes, bars }) => measureMelody(notes, bars));
    for (const m of TELLS[style]) {
      const average = measured.reduce((a, x) => a + x[m], 0) / measured.length;
      const own = loadMelodyStyles()[style].sections.chorus.measures[m].mean;
      const luke = loadHabits().luke.sections.chorus.measures[m].mean;
      expect(Math.abs(average - own), `${m} is ${average}: the style ${own}, Dr. Luke ${luke}`).toBeLessThan(Math.abs(average - luke));
    }
  });

  // Lyrics keep the melody since 2026-12-11 (owner): a line whose words come back is sung on the notes they had, whatever
  // the tune's own form.
  it('sing line 3 of the chorus on the notes of line 1 where its words come back', () => {
    const lines = ['we are alive tonight', 'hold on to me', 'we are alive tonight', 'running to the sea'];
    const same = Array.from({ length: 12 }, (_, i) => {
      const song = make(GENRES[i % GENRES.length]!, style, `words${i}`);
      const parts = Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p) => [p.part, Array.from({ length: p.lines }, (_l, k) => (p.type === 'chorus' ? lines : WORDS)[k % 4]!)]));
      const w = applyLyricsFirst(song, parts);
      const name = sungSections(w).find((s) => s.type === 'chorus')!.name;
      const bars = w.arrangement[name]!.overrides['Vocal']!.bars!;
      const notes = bars.flatMap((b, j) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => ({ at: j * 4 + Number(k), midi: (e as { note: number }).note }))));
      const sung = lyricLines(bars, '4/4').map((line) => line.map((x) => notes.find((n) => Math.abs(n.at - (x.barIndex * 4 + x.beat)) < 1e-6)?.midi));
      return JSON.stringify(sung[0]) === JSON.stringify(sung[2]);
    }).filter(Boolean).length;
    expect(same).toBeGreaterThanOrEqual(11);
  });

  it('can be made in every genre, at its slowest or its fastest', () => {
    for (const [i, genre] of GENRES.entries()) {
      const bpm = genreTempoRange(genre)[(i + MELODY_STYLES.indexOf(style)) % 2 ? 'min' : 'max']; // half the pairs: the others for the next style
      expect(() => worded(make(genre, style, `tempo-${genre}`, bpm)), `${genre} ${bpm}`).not.toThrow();
    }
  });

  it('stay in it when the words, the melody or the rhythm change', () => {
    const song = worded(make('organicVibes', style, 'edit'));
    for (const edited of [song, newMelody(song, 'chorus').song, newRhythm(song, 'chorus')]) {
      expect(generatorParams(edited).params?.[MELODY_STYLE_PARAM]).toBe(style);
      for (const id of shapeIds(edited, 'chorus')) expect(id).toMatch(new RegExp(`^style-${style}-`, 'u'));
    }
  });
});
