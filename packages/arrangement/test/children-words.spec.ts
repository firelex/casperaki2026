// Same tune, new words (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form"): every verse of a children's
// song sings the verse tune with its own words; where a line has a syllable more or less than the tune has notes there,
// a note splits or two merge, at most two per line relative to the first verse; more is an error naming the line. The
// refrain (chorus) keeps its words. Every sung section keeps the toddler melody rules after the words go in.
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS } from '@casperaki/song-schema';

import { applyLyricsFirst, checkFreeLyrics, freshGenerateParams, generatorParams, orchestrate, sungSections } from '../src/index.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import { childrenMelodyOk } from '../src/vocals/catchy/children-rules.js';
import { childrenTunes, childrenTuneSyllables, fitWordsToTune, tuneChanges, tuneLines, TuneFitError, type TuneNote } from '../src/vocals/catchy/children-words.js';

/** A 4-bar tune of two lines: 4 notes, then 3. */
const TUNE: { notes: TuneNote[]; bars: number } = {
  bars: 4,
  notes: [
    { start: 0, duration: 1, midi: 60 },
    { start: 1, duration: 1, midi: 62 },
    { start: 2, duration: 2, midi: 64 },
    { start: 4, duration: 2, midi: 62 },
    { start: 8, duration: 2, midi: 60 },
    { start: 10, duration: 2, midi: 62 },
    { start: 12, duration: 2, midi: 60 },
  ],
};
/** One-syllable words only, so a line of n words has n syllables. */
const WORDS = ['clap', 'your', 'hands', 'the', 'duck', 'says', 'quack', 'big', 'red', 'ball', 'jump', 'up', 'high', 'and', 'spin', 'round'];
const line = (n: number, from = 0) => Array.from({ length: n }, (_, i) => WORDS[(from + i) % WORDS.length]!).join(' ');

describe('fitting words to the tune', () => {
  it('keeps the tune note for note when every line has as many syllables as the tune has notes', () => {
    expect(fitWordsToTune(TUNE, [line(4), line(3)], 'verse2')).toEqual(TUNE.notes);
  });

  it('splits one note for one syllable more, and merges two notes for one syllable fewer', () => {
    const more = fitWordsToTune(TUNE, [line(5), line(3)], 'verse2');
    expect(more).toHaveLength(8);
    expect(tuneLines(more, 4).map((l) => l.length)).toEqual([5, 3]);
    expect(tuneChanges(TUNE.notes, more)).toBe(1);
    const fewer = fitWordsToTune(TUNE, [line(4), line(2)], 'verse2');
    expect(tuneLines(fewer, 4).map((l) => l.length)).toEqual([4, 2]);
    expect(tuneChanges(TUNE.notes, fewer)).toBe(1);
  });

  it('refuses a line three syllables off the tune, naming the part and the line', () => {
    let err: unknown;
    try {
      fitWordsToTune(TUNE, [line(4), line(6)], 'verse2');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TuneFitError);
    expect((err as TuneFitError).part).toBe('verse2');
    expect((err as TuneFitError).line).toBe(1);
    expect((err as TuneFitError).message).toContain('has 6 syllables, but the tune has 3 notes there');
  });

  it('counts real splits and merges, and refuses a note that only got longer', () => {
    expect(tuneChanges(TUNE.notes, TUNE.notes)).toBe(0);
    const longer = TUNE.notes.map((n, i) => (i === 6 ? { ...n, duration: 3 } : n));
    expect(() => tuneChanges(TUNE.notes, longer)).toThrow(/lengthened/u);
  });
});

describe('the lyric check of a children song', () => {
  it("asks each line for the tune's syllables, one either way, in place of the usual 4 to 11", () => {
    const parts = { verse1: ['clap clap', 'stamp your feet', 'stamp stamp', 'what a treat'] };
    expect(checkFreeLyrics(parts, { verse1: 4 }, 'Clap', [], undefined, undefined, { verse1: [2, 3, 3, 3] })).toEqual([]);
    const off = checkFreeLyrics({ verse1: ['clap clap', 'stamp your little feet', 'stamp stamp', 'what a treat'] }, { verse1: 4 }, 'Clap', [], undefined, undefined, { verse1: [2, 3, 3, 3] });
    expect(off).toEqual([{ type: 'verse1', line: 1, message: expect.stringContaining('the tune has 3 notes on this line') }]);
  });
});

type Song = ReturnType<typeof orchestrate>;
const KEYS = ['C', 'G', 'F', 'D'];
/** Fresh songs of the kind: some with verses, some with choruses only. */
function songsOf(kind: string): Song[] {
  const withVerses: Song[] = [];
  const chorusOnly: Song[] = [];
  for (let i = 0; withVerses.length < 3 || chorusOnly.length < 1; i++) {
    if (i > 400) throw new Error(`children words: not enough ${kind} songs in 400 seeds`);
    const song = orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % 4]!, bpm: 100, seed: `cw-${kind}-${i}` }));
    if (song.genre !== kind) continue;
    const verses = song.songStructure.filter((s) => /^verse/u.test(s.name)).length;
    if (verses >= 2 && withVerses.length < 3) withVerses.push(song);
    else if (verses === 0 && chorusOnly.length < 1) chorusOnly.push(song);
  }
  return [...withVerses, ...chorusOnly];
}

const typeOf = (name: string) => name.replace(/[0-9]+$/u, '');
const leadNotes = (song: Song, name: string) =>
  (song.arrangement[name]?.overrides['Vocal']?.bars ?? [])
    .flatMap((b, i) => Object.entries(b.notes ?? {}).map(([at, n]) => ({ start: i * 4 + Number(at), midi: (n![0] as { note: number }).note })))
    .sort((a, c) => a.start - c.start);

/** Words for every part of the song: from the second verse on, a syllable off the tune in the first line (one more where
 *  a note is long enough to split, else one fewer) and one fewer in the last, the chorus exactly on its tune. */
function wordsFor(song: Song): Record<string, string[]> {
  const counts = childrenTuneSyllables(song);
  const out: Record<string, string[]> = {};
  const verses = song.songStructure.filter((s) => typeOf(s.name) === 'verse' && song.arrangement[s.name]?.overrides['Vocal']);
  const tune = childrenTunes(song).verse;
  const splittable = tune ? tuneLines(tune.melody.notes, tune.melody.bars)[0]!.some((n) => n.duration >= 1) : false;
  verses.forEach((s, v) => {
    out[s.name] = counts.verse!.map((n, i) => line(v > 0 && i === 0 ? (splittable ? n + 1 : n - 1) : v > 0 && i === counts.verse!.length - 1 && n > 2 ? n - 1 : n, v * 3 + i));
  });
  if (counts.chorus) out.chorus = counts.chorus.map((n, i) => line(n, i + 5));
  return out;
}

describe("a children's song's words", () => {
  for (const kind of CHILDREN_KINDS) {
    it(`${kind}: verses keep the first verse's notes (at most 2 splits or merges a line), the chorus its words, every section the melody rules`, () => {
      for (const song of songsOf(kind)) {
        const words = wordsFor(song);
        const written = applyLyricsFirst(song, words);
        const chosen = chosenMelodiesOf(generatorParams(written).params);
        const tunes = childrenTunes(written);
        const verses = Object.keys(words).filter((p) => typeOf(p) === 'verse');
        if (verses.length > 0) {
          const first = tunes.verse!;
          expect(first.part).toBe(verses[0]);
          const firstLines = tuneLines(first.melody.notes, first.melody.bars);
          for (const part of verses.slice(1)) {
            const own = tuneLines(chosen[part]!.notes, chosen[part]!.bars);
            expect(own.map((l) => l.length)).toEqual(words[part]!.map((l) => l.split(' ').length));
            own.forEach((l, i) => expect(tuneChanges(firstLines[i]!, l)).toBeLessThanOrEqual(2));
            expect(own.some((l, i) => tuneChanges(firstLines[i]!, l) > 0)).toBe(true);
          }
        }
        // Every verse sings its own words, line by line.
        for (const part of verses) expect(sungSections(written).find((s) => s.name === part)!.words.slice(0, words[part]!.length).map((w) => w.toLowerCase())).toEqual(words[part]);
        // The refrain keeps its words: every chorus sings the same lines.
        const choruses = sungSections(written).filter((s) => typeOf(s.name) === 'chorus');
        for (const c of choruses) expect(c.words).toEqual(choruses[0]!.words);
        for (const s of written.songStructure.filter((x) => written.arrangement[x.name]?.overrides['Vocal'])) {
          const check = childrenMelodyOk(leadNotes(written, s.name));
          expect(check.ok, `${s.name}: ${check.why}`).toBe(true);
        }
      }
    });
  }
});
