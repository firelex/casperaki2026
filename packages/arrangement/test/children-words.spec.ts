// Same tune, new words (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form"): every verse of a children's
// song sings the verse tune with its own words; where a line has a syllable more or less than the tune has notes there,
// a note splits or two merge, at most two per line relative to the first verse; more is an error naming the line. The
// refrain (chorus) keeps its words. Every sung section keeps the toddler melody rules after the words go in.
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS } from '@casperaki/song-schema';

import { applyLyricsFirst, checkFreeLyrics, freshGenerateParams, generatorContext, generatorParams, newRhythm, orchestrate, sungSections } from '../src/index.js';
import { STRONG_BEATS_SLACK } from '../src/edits/vocal-edits.js';
import { chordsOf, chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import { profileOf } from '../src/vocals/catchy/melody-profile.js';
import { pitchMeasures } from '../src/vocals/catchy/profile-rules.js';
import { childrenMelodyOk } from '../src/vocals/catchy/children-rules.js';
import { childrenTunes, childrenTuneSyllables, fitWordsToTune, tuneChanges, tuneLineBounds, tuneLines, TuneFitError, type TuneNote } from '../src/vocals/catchy/children-words.js';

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
    const b = (target: number, min = target - 1, max = target + 1) => ({ target, min, max });
    expect(checkFreeLyrics(parts, { verse1: 4 }, 'Clap', [], undefined, undefined, { verse1: [b(2), b(3), b(3), b(3)] })).toEqual([]);
    const off = checkFreeLyrics({ verse1: ['clap clap', 'stamp your little feet', 'stamp stamp', 'what a treat'] }, { verse1: 4 }, 'Clap', [], undefined, undefined, { verse1: [b(2), b(3), b(3), b(3)] });
    expect(off).toEqual([{ type: 'verse1', line: 1, message: expect.stringContaining('a tune with 3 notes on this line, one per syllable: give it 3 (2 to 4 at most) syllables') }]);
    // a line of eighths only takes no more syllables than it has notes: the normal repair asks for that
    const tight = checkFreeLyrics({ verse1: ['clap clap now', 'stamp your feet', 'stamp stamp', 'what a treat'] }, { verse1: 4 }, 'Clap', [], undefined, undefined, { verse1: [b(2, 1, 2), b(3), b(3), b(3)] });
    expect(tight).toEqual([{ type: 'verse1', line: 0, message: expect.stringContaining('give it 2 (1 to 2 at most) syllables') }]);
  });

  it("knows what each line of the tune can take: a line of eighths no more syllables, a long note one or two more", () => {
    const eighths = Array.from({ length: 8 }, (_, i) => ({ start: i * 0.5, duration: 0.5, midi: 60 + (i % 3) }));
    expect(tuneLineBounds([...eighths, ...TUNE.notes.slice(4)], 4)).toEqual([{ target: 8, min: 6, max: 8 }, { target: 3, min: 1, max: 5 }]);
  });
});

type Song = ReturnType<typeof orchestrate>;
const KEYS = ['C', 'G', 'F', 'D'];
/** Fresh songs of the kind (every one has verses: a tune sung alone is sung as verses). */
function songsOf(kind: string, n = 4, from = 'cw'): Song[] {
  const out: Song[] = [];
  for (let i = 0; out.length < n; i++) {
    if (i > 40 * n) throw new Error(`children words: not enough ${kind} songs in ${40 * n} seeds`);
    const song = orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % 4]!, bpm: 100, seed: `${from}-${kind}-${i}` }));
    if (song.genre === kind) out.push(song);
  }
  return out;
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
        // Every song has verses (a tune alone is sung as verses), each repeat with words of its own.
        expect(verses.length).toBeGreaterThan(0);
        if (verses.length > 1) expect(new Set(verses.map((v) => words[v]!.join('/'))).size).toBe(verses.length);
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

describe("a children's song's forms and New rhythm", () => {
  it('no fresh children song has a chorus without a verse', () => {
    for (const kind of CHILDREN_KINDS) {
      for (const song of songsOf(kind, 10, 'cf')) {
        const types = new Set(song.songStructure.map((s) => typeOf(s.name)));
        expect(types.has('verse'), `${String(song.generator?.seed)}: ${[...types].join(', ')}`).toBe(true);
      }
    }
  });

  it('New rhythm on the verses of 30 songs never fails, keeps later verses within 2 splits or merges a line of the first, and keeps the strong beats on their chords', () => {
    const mean = profileOf(generatorContext(freshGenerateParams({ genre: 'children', key: 'C', bpm: 100, seed: 'mean' })))!.pitch.strongChordTone.mean;
    const strongOf = (song: Song) => {
      const first = song.songStructure.find((s) => typeOf(s.name) === 'verse')!;
      const chosen = chosenMelodiesOf(generatorParams(song).params);
      return pitchMeasures((chosen[first.name] ?? chosen.verse)!.notes, chordsOf(first.bars)).strongChordTone;
    };
    for (const kind of CHILDREN_KINDS) {
      // songs whose verse lines New rhythm can cut (at most 11 syllables a line: recut.ts)
      const songs: Song[] = [];
      for (let i = 0; songs.length < 10; i++) {
        if (i > 400) throw new Error(`no 10 ${kind} songs with verse lines of at most 11 notes in 400 seeds`);
        const song = orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % 4]!, bpm: 100, seed: `nr-${kind}-${i}` }));
        if (song.genre === kind && Math.max(...childrenTuneSyllables(song).verse!) <= 10) songs.push(song);
      }
      for (const song of songs) {
        const written = applyLyricsFirst(song, wordsFor(song));
        const next = newRhythm(written, 'verse');
        const chosen = chosenMelodiesOf(generatorParams(next).params);
        const first = childrenTunes(next).verse!;
        const firstLines = tuneLines(first.melody.notes, first.melody.bars);
        for (const [part, m] of Object.entries(chosen).filter(([p]) => typeOf(p) === 'verse' && p !== first.part)) {
          tuneLines(m.notes, m.bars).forEach((l, i) => expect(tuneChanges(firstLines[i]!, l), `${String(song.generator?.seed)} ${part}`).toBeLessThanOrEqual(2));
        }
        for (const s of next.songStructure.filter((x) => next.arrangement[x.name]?.overrides['Vocal'])) {
          const check = childrenMelodyOk(leadNotes(next, s.name));
          expect(check.ok, `${String(song.generator?.seed)} ${s.name}: ${check.why}`).toBe(true);
        }
        // (a tune with no note on a strong beat is judged against the real songs' mean alone; one after it, not at all)
        const before = strongOf(written);
        const after = strongOf(next);
        if (after !== undefined) expect(after, `${String(song.generator?.seed)}: strong beats on chords ${before} before`).toBeGreaterThanOrEqual(Math.min(before ?? mean, mean) - STRONG_BEATS_SLACK - 1e-9);
      }
    }
  }, 600_000);

  it('New rhythm refuses a verse line of more than 11 syllables, saying so', () => {
    let song: Song | undefined;
    for (let i = 0; !song; i++) {
      if (i > 400) throw new Error('no children song with a verse line of more than 11 notes in 400 seeds');
      const s = orchestrate(freshGenerateParams({ genre: 'children', key: 'C', bpm: 100, seed: `nl-${i}` }));
      if (Math.max(...childrenTuneSyllables(s).verse!) > 11) song = s;
    }
    const written = applyLyricsFirst(song, wordsFor(song));
    expect(() => newRhythm(written, 'verse')).toThrow(/at most 11 syllables a line/u);
  });
});
